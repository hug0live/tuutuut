import { object, Rejected, type Json } from './acquisition'
import { epochNs } from './motion'

// Une citation autonome est remplacée intégralement. Elle ne constitue jamais
// une base de deltas ni une preuve de suivi du véhicule.
export function readBoard(raw: unknown, ref: string, area: string, networkId: number): Json {
  const event: unknown = typeof raw === 'string' ? JSON.parse(raw) : null
  if (!object(event) || event.type !== 'update' || !object(event.stopDepartures)) throw new Rejected('EVENT')
  const envelope = event.stopDepartures,
    alerts = event.stopAlerts
  if (
    alerts !== undefined &&
    (!object(alerts) || alerts.ref !== ref || !Array.isArray(alerts.items) || alerts.items.length)
  )
    throw new Rejected('ALERT')
  const data = envelope.departures
  if (
    envelope.ref !== ref ||
    envelope.direction !== 'departures' ||
    !object(data) ||
    data.stopPointRef !== ref ||
    !Array.isArray(data.departures) ||
    !data.departures.every((r) => object(r) && r.stopRef === ref)
  )
    throw new Rejected('PLATFORM')
  for (const part of [event, envelope, data])
    if (
      'delta' in part ||
      'partial' in part ||
      'remove' in part ||
      'upsert' in part ||
      'seq' in part ||
      'sequence' in part ||
      ('full' in part && part.full !== true)
    )
      throw new Rejected('PARTIAL')
  const station = data.stop
  if (
    !object(station) ||
    station.networkId !== networkId ||
    station.ref !== area ||
    station.mode !== 'TRAMWAY' ||
    !Array.isArray(station.stopPoints) ||
    station.stopPoints.filter((p) => object(p) && p.ref === ref).length !== 1 ||
    !station.stopPoints.some((p) => object(p) && p.ref === ref && p.mode === 'TRAMWAY')
  )
    throw new Rejected('STATION')
  const sent = epochNs(event.at),
    published = epochNs(data.at)
  if (sent === null || published === null || sent < published) throw new Rejected('TIME')
  return data
}
