import type { VehicleDiagnostic } from '../domain/vehicleDiagnostic'
import type { BoardDiagnostic, BoardIssue } from '../domain/boardDiagnostic'
import { departureHistory } from '../domain/reconcilePassages'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import { usePolling } from './usePolling'
import type { BoardReception, LineStop, RealtimePassage, VehiclePosition, WatchSelection } from '../domain/types'
import type { Coverage } from '../engine/schedule'

type Item = WatchSelection['lines'][number]
type ClockSample = { wallMs: number; monotonicMs: number }
const readClock = (): ClockSample => ({ wallMs: Date.now(), monotonicMs: performance.now() })
function clockInterval(start: ClockSample, end: ClockSample) {
  const wallElapsedMs = end.wallMs - start.wallMs
  const monotonicElapsedMs = end.monotonicMs - start.monotonicMs
  return { wallElapsedMs, monotonicElapsedMs, deltaMs: wallElapsedMs - monotonicElapsedMs }
}
type ClockResume = ReturnType<typeof clockInterval> & { hiddenAt: string; resumedAt: string }

export type LoadedLine = Item & {
  lineStops: LineStop[]
  vehicles: VehiclePosition[]
  updatedAt: string | null
  reception?: BoardReception
  diagnostic?: BoardDiagnostic
  diagnosticBoards?: BoardDiagnostic[]
  vehicleDiagnostic?: VehicleDiagnostic
  clockResume?: ClockResume
  passages: RealtimePassage[]
  error: string | null
}

type Subscriber = {
  selection: WatchSelection
  item: Item
  publish: (result: LoadedLine) => void
}

export const boardReceptionErrors = {
  ERROR: 'Erreur de réception Bus Tracker',
  PARTIAL: 'Réception partielle Bus Tracker',
  INVALID: 'Données reçues non exploitables',
  UNAVAILABLE: 'Tableau Bus Tracker non disponible pour cet arrêt',
} satisfies Record<Exclude<BoardReception['status'], 'OK'>, string>

function reason(error: unknown) {
  return error instanceof Error ? error.message : 'Données indisponibles'
}

// Un abonnement par ligne. La mutualisation du transport et les délais sont
// gérés en dessous de l'abonnement, par Requests.
export function LineSubscription({ selection, item, publish }: Subscriber) {
  const { transportAdapter: adapter } = useAppStore()
  const subscription = useRef<AbortController | null>(null)
  const board = useRef<RealtimePassage[]>([])
  const last = useRef<LoadedLine | null>(null)
  function resetBoard() {
    subscription.current?.abort()
    subscription.current = null
    board.current = []
    last.current = null
  }
  const history = useRef(departureHistory())
  function commit(row: LoadedLine) {
    last.current = row
    publish({ ...row, passages: history.current([...board.current, ...row.passages], Date.now()) })
  }
  const gps = useRef({})
  const pending = useRef<AbortController | null>(null)
  const origin = useRef(readClock())
  const hiddenAt = useRef<ClockSample | null>(null)
  const clockResume = useRef<ClockResume | undefined>(undefined)
  const { line, direction } = item
  const stop = selection.stop.id
  function empty(error: string | null): LoadedLine {
    return {
      ...item, lineStops: [], vehicles: [], updatedAt: null, passages: [], error,
      ...(clockResume.current ? { clockResume: clockResume.current } : {}),
    }
  }
  useEffect(() => {
    function suspend() {
      if (navigator.onLine && document.visibilityState !== 'hidden') return
      resetBoard()
      gps.current = {}
      pending.current?.abort()
      publish(empty('Actualisation suspendue'))
    }
    function visibilityChanged() {
      if (document.visibilityState === 'hidden') {
        hiddenAt.current ??= readClock()
        suspend()
      } else if (hiddenAt.current) {
        const resumed = readClock()
        clockResume.current = {
          hiddenAt: new Date(hiddenAt.current.wallMs).toISOString(),
          resumedAt: new Date(resumed.wallMs).toISOString(),
          ...clockInterval(hiddenAt.current, resumed),
        }
        // The monotonic clock can pause during device sleep. The hidden
        // subscription was discarded, so start a fresh foreground interval.
        origin.current = resumed
        hiddenAt.current = null
      }
    }
    window.addEventListener('offline', suspend)
    document.addEventListener('visibilitychange', visibilityChanged)
    if (document.visibilityState === 'hidden') visibilityChanged()
    else suspend()
    return () => {
      history.current = departureHistory()
      resetBoard()
      gps.current = {}
      pending.current?.abort()
      window.removeEventListener('offline', suspend)
      document.removeEventListener('visibilitychange', visibilityChanged)
    }
  }, [publish, item])
  usePolling(async () => {
    if (!adapter) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    const result = empty(null)
    const clockElapsed = () => clockInterval(origin.current, readClock())
    const clockStable = () => Math.abs(clockElapsed().deltaMs) < 1000
    function diagnostic(issue: BoardIssue): BoardDiagnostic {
      return {
        checkedAt: new Date().toISOString(),
        selection: {
          stopId: stop, stopName: selection.stop.name, lineId: line.id, directionId: direction.id,
          directionName: direction.name, selectedDirectionName: selection.directionName,
        },
        accepted: 0,
        sources: [],
        issues: [issue],
      }
    }
    function checkClock() {
      const elapsed = clockElapsed()
      if (Math.abs(elapsed.deltaMs) < 1000) return
      result.diagnostic = diagnostic({
        code: 'CLIENT_CLOCK_CHANGED', expected: 'variation absolue inférieure à 1 000 ms',
        received: { referenceAt: new Date(origin.current.wallMs).toISOString(), ...elapsed },
      })
      throw new Error('Horloge à vérifier')
    }
    try {
      const lines = await adapter.getLinesByStop(stop)
      const matched = lines.filter((x) => x.id === line.id && x.shortName === line.shortName)
      const directions = matched[0]?.directions?.filter(
        (d) => d.id === direction.id && d.name === direction.name,
      )
      if (matched.length !== 1 || directions?.length !== 1 || selection.directionName !== direction.name) {
        result.diagnostic = diagnostic({
          code: 'FAVORITE_MISMATCH',
          expected: { line: { id: line.id, shortName: line.shortName }, direction, stop },
          received: lines.filter(x => x.id === line.id || x.shortName === line.shortName).map(x => ({
            id: x.id, shortName: x.shortName, directions: x.directions,
          })),
        })
        throw new Error('Arrêt ou direction à revalider')
      }
      result.lineStops = await adapter.getLineStops(line.id, direction.id, stop)
      if (signal.aborted) return
      const passages = await adapter.getRealtimePassages(stop, [
        {
          lineId: line.id,
          directionId: direction.id,
          anchorStopId: stop,
          vehicles: result.vehicles,
        },
      ], signal, selection.lines.map(i => i.line.id))
      if (signal.aborted) return
      result.passages = passages
      if (passages.reception) {
        result.reception = {...passages.reception, receivedAt:passages.reception.receivedAt ?? last.current?.reception?.receivedAt ?? null}
        result.updatedAt = result.reception.receivedAt
        if (result.reception.status !== 'OK') result.error = boardReceptionErrors[result.reception.status]
      }
      checkClock()
      if (!subscription.current && adapter.watchBoard) {
        const scope = new AbortController()
        subscription.current = scope
        void adapter
          .watchBoard(
            line.id,
            stop,
            direction.id,
            (rows) => {
              if (scope.signal.aborted) return
              board.current = clockStable() ? rows : []
              if (last.current) commit(last.current)
            },
            scope.signal,
          )
          .catch(() => {
            if (!scope.signal.aborted) resetBoard()
          })
      }
      if (result.passages.length && !last.current?.vehicles.length) commit({ ...result })
      try {
        const vehicles = await adapter.getRealtimeVehicles(line.id, direction.id, stop, signal, gps.current, result.passages)
        if (vehicles.lineStops) result.lineStops = vehicles.lineStops
        if (vehicles.courseRoutes?.length) {
          const routes = new Map(vehicles.courseRoutes.map(r=>[r.passage,r.stops]))
          const coverage = (result.passages as {coverage?: Coverage}).coverage
          result.passages = Object.assign(result.passages.map(p => {
            const stops = routes.get(p)
            return stops ? {...p,approachStops:stops,approachSource:'BT' as const} : p
          }), {coverage})
        }
        result.vehicles = vehicles
        if (vehicles.vehicleDiagnostic) result.vehicleDiagnostic = vehicles.vehicleDiagnostic
        if (!result.reception && result.vehicles.length) result.updatedAt = new Date().toISOString()
        else if (!result.reception && !result.passages.some(p => p.sourceType === 'BOARD')) result.error = 'Aucune donnée temps réel disponible'
      } catch (error) {
        result.vehicleDiagnostic = { checkedAt: new Date().toISOString(), traces: [{ source: 'SYSTEM',
          checks: [{ code: 'VEHICLE_POLL_ERROR', details: { reason: reason(error) } }] }] }
        result.error = [result.error, reason(error)].filter(Boolean).join(' · ')
      }
      if (signal.aborted) return
      const latestBoard = result.passages.filter(p => p.sourceType === 'BOARD' && p.publishedAt && (p.expiresAt ?? 0) > Date.now())
        .map(p => p.publishedAt!).sort().at(-1)
      if (!result.reception && !result.updatedAt && latestBoard) result.updatedAt = latestBoard
      const coverage = (result.passages as { coverage?: Coverage }).coverage
      if (coverage === 'EXPIRED')
        result.error = [result.error, 'Calendrier expiré'].filter(Boolean).join(' · ')
      if (coverage === 'FUTURE')
        result.error = [result.error, 'Calendrier à venir'].filter(Boolean).join(' · ')
      checkClock()
    } catch (error) {
      if (!signal.aborted) {
        gps.current = {}
        resetBoard()
        publish({
          ...empty(reason(error)),
          ...(result.vehicleDiagnostic ? { vehicleDiagnostic: result.vehicleDiagnostic } : {}),
          diagnostic: result.diagnostic ?? diagnostic({ code: 'SUBSCRIPTION_ERROR', received: reason(error) }),
          // Retain the report for the diagnostic, without publishing any rejected rows.
          ...(result.reception?.diagnostics ? {
            diagnosticBoards: result.reception.diagnostics,
          } : {}),
        })
      }
      return
    }
    if (!signal.aborted) commit(result)
  }, 10000)
  return null
}

export function useLineData(selection: WatchSelection) {
  const [results, setResults] = useState<Map<Item, LoadedLine>>(() => new Map())
  const [time, tick] = useState(Date.now)
  const publish = useCallback(
    (row: LoadedLine) => {
      const item = selection.lines.find((i) => i.line === row.line && i.direction === row.direction)
      if (item) setResults((previous) => new Map(previous).set(item, row))
    },
    [selection],
  )
  const lines = selection.lines.flatMap((item) => results.get(item) ?? [])
  const passages = lines.flatMap((row) => row.passages)
  const nowMs = Math.max(time, Date.now())
  const deadline = Math.min(
    ...lines
      .flatMap((row) => [
        ...row.vehicles.map((v) => v.expiresAt ?? Infinity),
        ...row.passages.map((p) => Math.min(p.expiresAt ?? Infinity, Date.parse(p.expectedAt))),
      ])
      .filter((t) => t > nowMs),
  )
  useEffect(() => {
    const timer = window.setTimeout(() => tick(Date.now()), Math.min(1000, deadline - nowMs))
    return () => window.clearTimeout(timer)
  }, [deadline, nowMs])
  const error =
    lines.flatMap((row) => (row.error ? [row.line.shortName + ' · ' + row.error] : [])).join(' / ') || null
  return { publish, nowMs, state: { lines, passages, error, loading: !lines.length } }
}
