import { object, text, type Json } from './acquisition'
import { instant, fresh } from './motion'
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
): Forecast[] {
  const at = board.at
  if (
    !text(at) ||
    !fresh([instant(at), instant(at)], now, budget) ||
    !text(stopRef) ||
    board.stopPointRef !== stopRef ||
    !Array.isArray(board.departures)
  )
    return []
  const expires = instant(at) + budget
  return board.departures.flatMap((row) => {
    if (
      !object(row) ||
      row.lineId !== lineId ||
      row.lineNetworkId !== networkId ||
      row.stopRef !== stopRef ||
      (destination !== undefined && row.destination !== destination) ||
      !permitted(row, 'departure')
    )
      return []
    const plannedTime = text(row.aimedTime) && Number.isFinite(instant(row.aimedTime)) ? row.aimedTime : null
    const realtime =
      row.realtime === true && text(row.expectedTime) && Number.isFinite(instant(row.expectedTime))
    const time = realtime ? row.expectedTime : plannedTime
    if (!text(time) || !(instant(time) > now)) return []
    return [
      {
        time,
        plannedTime,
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
