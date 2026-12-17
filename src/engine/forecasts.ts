import { object, text, type Json } from './acquisition'
import { instant } from './motion'
import { boardValidity } from './boardTiming'
import { occurrence } from './bindings'
export type Mode = 'arrival' | 'departure'
export function permitted(call: Json, mode: Mode) {
  if (call.callStatus !== 'SCHEDULED' || call.cancelled || call.alertConflict) return false
  const flags = call.flags ?? []
  return (
    Array.isArray(flags) &&
    flags.every((flag) => flag === (mode === 'departure' ? 'NO_DROP_OFF' : 'NO_PICKUP'))
  )
}
export const eventTime = (call: Json, mode: Mode) =>
  mode === 'arrival' ? call.expectedArrivalTime : call.expectedTime
export type Forecast = {
  time: string
  plannedTime: string | null
  origin?: boolean
  marker: string | null
  stopRef: string
  source: 'BT' | 'PLANNED'
  expires: number
  at: string
  lineId: number
}
export function departures(
  board: Json,
  networkId: number,
  lineId: number,
  stopRef: string,
  now: number,
  budget: number,
  destination?: string,
  noteRejection?: (code: string) => void,
  receivedAt?: number,
): Forecast[] {
  const at = board.at
  const validity = boardValidity(at, now, budget, receivedAt)
  if (
    !text(at) ||
    validity.result !== 'OK' ||
    !text(stopRef) ||
    board.stopPointRef !== stopRef ||
    !Array.isArray(board.departures)
  ) {
    noteRejection?.('FORECAST_BOARD_INVALID')
    return []
  }
  const expires = validity.expiresAt!
  // Resolve contradictions before dropping withdrawals. Neither list order nor
  // a marker alone establishes which visit to a repeated stop is intended.
  const relevant = board.departures.filter((row): row is Json =>
    object(row) && row.lineId === lineId && row.lineNetworkId === networkId && row.stopRef === stopRef)
  const ambiguous = new Set(relevant.filter(r => !Number.isSafeInteger(r.stopOrder)).map(r => r.journeyId))
  const groups = new Map<string, { row: Json; signature: string; conflict: boolean }>()
  for (const row of relevant) {
    const key = text(row.journeyId)
      ? ['trip', row.journeyId, ambiguous.has(row.journeyId) ? null : row.stopOrder]
      : ['anonymous', row.destination, row.aimedTime ?? row.expectedTime]
    const id = JSON.stringify(key)
    const signature = JSON.stringify([row.destination, row.stopOrder, row.expectedTime, row.aimedTime,
      row.tracked === true, row.realtime === true, row.origin, permitted(row, 'departure')])
    const existing = groups.get(id)
    if (!existing) groups.set(id, { row, signature, conflict: false })
    else if (existing.signature !== signature) existing.conflict = true
  }
  return [...groups.values()].flatMap(({row, conflict}) => {
    if (conflict) {
      noteRejection?.('FORECAST_CONFLICT')
      return []
    }
    if (destination !== undefined && row.destination !== destination) {
      noteRejection?.('FORECAST_DESTINATION')
      return []
    }
    if (!permitted(row, 'departure')) {
      noteRejection?.('FORECAST_PICKUP_NOT_PERMITTED')
      return []
    }
    const plannedTime = text(row.aimedTime) && Number.isFinite(instant(row.aimedTime)) ? row.aimedTime : null
    const realtime =
      row.realtime === true && text(row.expectedTime) && Number.isFinite(instant(row.expectedTime))
    const time = realtime ? row.expectedTime : plannedTime
    if (!text(time) || !(instant(time) > now)) {
      noteRejection?.(text(time) ? 'FORECAST_ELAPSED' : 'FORECAST_TIME_MISSING')
      return []
    }
    return [
      {
        time,
        plannedTime,
        ...(typeof row.origin === 'boolean' ? { origin: row.origin } : {}),
        stopRef,
        lineId,
        source: realtime ? 'BT' : 'PLANNED',
        expires: Math.min(expires, instant(time)),
        at,
        marker: realtime && row.tracked === true && text(row.journeyId) ? row.journeyId : null,
      },
    ]
  })
}
export function compareCall(f: Forecast, detail: Json, order?: number) {
  const calls = Array.isArray(detail.calls) ? detail.calls.filter((c) => object(c) && text(c.stopRef)) : []
  const call = occurrence(calls, f.stopRef, order) as Json | undefined
  const callTime = call?.expectedTime
  const joined = !!(
    call &&
    f.marker &&
    f.marker === detail.id &&
    f.lineId === detail.lineId &&
    permitted(call, 'departure') &&
    text(detail.journeyRef) &&
    text(detail.serviceDate) &&
    instant(callTime) === instant(f.time)
  )
  return { joined, boardTime: f.time, callTime }
}
