import type { TransportAdapter } from '../tclClient'
import type { AdapterSourceInfo, BoardReception, PassageBatch } from '../../../domain/types'
import { createCatalogApi, normalizeCatalogText } from '../catalogRuntime'
import { QualifiedProvider } from '../../../engine/provider'
import { networkAccess, type Access } from '../../../engine/access'
import { schedule, withCoverage } from '../../../engine/schedule'

type TransportAdapterConfig = {
  catalogUrl: string
  catalogLabel: string
  networkId: number
  normalizeLineReference: (value: string) => string
  source: AdapterSourceInfo
  access?: Access
}

export function normalizeTclRealtimeLineReference(value: string): string {
  return normalizeIdentifier(value).replace(/^tclline/, '')
}

export function normalizeT2cRealtimeLineReference(value: string): string {
  return normalizeIdentifier(value).replace(/^[a-z0-9]*line/, '')
}

export function normalizeTbmRealtimeLineReference(value: string): string {
  return normalizeIdentifier(value).replace(/^tbmline/, '')
}

function normalizeText(value: string): string {
  return normalizeCatalogText(value)
}

function normalizeIdentifier(value: string): string {
  return normalizeText(value).replace(/[^a-z0-9]+/g, '')
}

export function createTransportAdapter(config: TransportAdapterConfig): TransportAdapter {
  let generation = 0
  const withdrawals = new Set<() => void>()
  const catalog = createCatalogApi(config.catalogUrl, config.catalogLabel, () => {
    generation++
    for (const withdraw of withdrawals) withdraw()
    withdrawals.clear()
  }, config.networkId)
  const access = config.access ?? networkAccess
  const gps = access?.declaredGps ? access.bindings.find((b) => b.networkId === config.networkId) : undefined
  function enabled(lineId: string) {
    return gps && gps.route === lineId && gps.from <= Date.now() && Date.now() < gps.until
  }
  const busTrackerProvider = new QualifiedProvider(config.networkId, access)
  const httpBoards = !config.access && (
    (import.meta.env.PROD && import.meta.env.VITE_BT_PROD_GPS === true) ||
    (import.meta.env.DEV && import.meta.env.VITE_BT_DEV_GPS === true && !import.meta.env.VITE_BT_DEV_BOARDS)
  )
  return {
    source: { ...config.source, realtime: httpBoards || (access?.declaredGps ? !!gps : !!access) },
    async watchBoard(route, stop, direction, notify, signal) {
      if (
        httpBoards || !import.meta.env.DEV ||
        !import.meta.env.VITE_BT_DEV_BOARDS ||
        (access && !access.declaredGps) ||
        signal.aborted
      )
        return
      const token = generation
      const { subscribeBoard } = await import('../../../engine/devBoards')
      const runtime = await catalog.loadCatalog()
      if (signal.aborted || token !== generation) return
      const stopWatching = subscribeBoard(runtime, config.networkId, route, stop, direction, notify)
      if (!stopWatching) return
      const withdraw = () => {
        stopWatching()
        if (!signal.aborted) notify([])
        withdrawals.delete(withdraw)
      }
      withdrawals.add(withdraw)
      signal.addEventListener('abort', withdraw, { once: true })
    },
    invalidate() {
      catalog.invalidate()
      busTrackerProvider.reset()
    },
    searchStops: catalog.searchCatalogStops,
    getLinesByStop: catalog.getCatalogLinesByStop,
    async getLineStops(lineId, directionId, anchorStopId) {
      if (httpBoards && directionId && anchorStopId) {
        const runtime = await catalog.loadCatalog()
        const { approach } = await import('../../../engine/devGps')
        return approach(runtime, lineId, directionId, anchorStopId)
      }
      if (enabled(lineId) && directionId && anchorStopId) {
        const runtime = await catalog.loadCatalog()
        if (runtime.archiveSha256 === gps?.revision) {
          const { approach } = await import('../../../engine/devGps')
          return approach(runtime, lineId, directionId, anchorStopId)
        }
      }
      return catalog.getCatalogLineStops(lineId, directionId, anchorStopId)
    },
    async getRealtimeVehicles(lineId, directionId, anchorStopId, signal, scope, passages = []) {
      const runtime = await catalog.loadCatalog()
      if (!runtime.lineById.has(lineId)) return []
      if (httpBoards && directionId && anchorStopId && scope && (import.meta.env.PROD || !enabled(lineId) || runtime.archiveSha256 !== gps?.revision)) {
        const token = generation
        const { approach } = await import('../../../engine/devGps')
        const { pollStopGps } = await import('../../../engine/httpGps')
        const rows = await pollStopGps(runtime, approach(runtime, lineId, directionId, anchorStopId), passages, scope, signal, {
          networkId: config.networkId, route: lineId, directionId, stopId: anchorStopId,
        })
        if (generation !== token || signal?.aborted) throw new Error('Contexte périmé')
        return rows
      }
      if (access?.declaredGps) {
        if (!gps || !enabled(lineId) || !directionId || !anchorStopId || !scope)
          throw new Error('Suivi direct non disponible')
        const token = generation
        const { approach, poll } = await import('../../../engine/devGps')
        const rows = await poll(
          runtime,
          { ...gps },
          directionId,
          approach(runtime, lineId, directionId, anchorStopId),
          scope,
          signal,
        )
        if (generation !== token || signal?.aborted) throw new Error('Contexte périmé')
        return rows
      }
      const stops = await catalog.getCatalogLineStops(lineId, directionId, anchorStopId)
      if (anchorStopId && !stops.length) return []
      return busTrackerProvider.getVehicles(lineId, directionId, stops, signal)
    },
    async getRealtimePassages(stopId, requests = [], signal, selectedRoutes = requests.map(r => r.lineId)) {
      const runtime = await catalog.loadCatalog().catch(() => null)
      if (!runtime) return withCoverage([], 'UNAVAILABLE')
      const now = Date.now()
      const planned = schedule(runtime, stopId, requests, now)
      const rows = await Promise.all(requests.map(async (req): Promise<PassageBatch> => {
        if (!req.directionId || req.mode === 'arrivals') return []
        try {
          if (httpBoards) {
            const { httpPassages } = await import('../../../engine/httpBoards')
            return await httpPassages(runtime, config.networkId, req.lineId, stopId, req.directionId, selectedRoutes, signal)
          }
          const board = access?.board?.(req.lineId, stopId, req.directionId, now)
          return busTrackerProvider.getPassages(req.lineId, stopId, now, board, req.directionId)
        } catch {
          // A failed board must not clear other platforms or the independent GTFS.
          return httpBoards ? Object.assign([], {reception: {status:'ERROR' as const, receivedAt:null}}) : []
        }
      }))
      if (signal?.aborted) return planned
      const receptions = rows.flatMap(r=>r.reception ? [r.reception] : [])
      const reception: BoardReception | undefined = receptions.length ? {
        status: receptions.every(r=>r.status===receptions[0]!.status) ? receptions[0]!.status : 'PARTIAL',
        receivedAt: receptions.flatMap(r=>r.receivedAt ? [r.receivedAt] : []).sort().at(-1) ?? null,
        diagnostics: receptions.flatMap(r=>r.diagnostics ?? []),
      } : undefined
      const passages: PassageBatch = rows.some(x=>x.length) ? withCoverage(
        rows.flat().sort((a,b)=>Date.parse(a.expectedAt)-Date.parse(b.expectedAt)).slice(0,16).concat(planned),
        'AVAILABLE',
      ) : planned
      return reception ? Object.assign(passages,{reception}) : passages
    },
  }
}
