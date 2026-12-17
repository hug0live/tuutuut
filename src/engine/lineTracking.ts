import { id, normalize, object, text, type Candidate } from './acquisition'
import { transitMode } from './bindings'
import { permitted } from './forecasts'
import { instant } from './motion'
import { networkRefs, trackerHttp } from './trackerHttp'
import type { RealtimePassage } from '../domain/types'
import type { CatalogRuntime } from '../services/api/catalogRuntime'

export type TrackedStop = { networkId: number; route: string; directionId: string; stopId: string }

// The list used by the map supplies candidate identities, never a position
// timestamp or evidence that the vehicle will call at the watched stop.
export async function onlineLine(runtime: CatalogRuntime, watch: TrackedStop, signal: AbortSignal) {
  const { networkId, route, directionId, stopId } = watch
  const networkRef = networkRefs.get(networkId)
  const line = runtime.lineById.get(route)
  const mode = transitMode(line?.routeType)
  if (!networkRef || !mode || !line || !['0', '1'].includes(directionId)) return
  const members = runtime.logicalStopMemberIdsById.get(stopId) ?? [stopId]
  const platforms = new Set(members.filter(point => line.patterns.some(pattern =>
    pattern.directionId === directionId && pattern.stopIds.includes(point))))
  if (!platforms.size) return

  const key = String(networkId)
  const network = await trackerHttp.get('networks/' + networkId + '?withDetails=true', key, 60000, signal)
  if (!object(network) || network.id !== networkId || network.ref !== networkRef ||
      network.countryCode !== 'FR' || network.timezone !== 'Europe/Paris' ||
      !Array.isArray(network.lines) || !Array.isArray(network.operators)) return
  const lines = network.lines.filter(object)
  const matches = lines.filter(row => row.archivedAt === null && Array.isArray(row.references) &&
    row.references.includes(networkRef + ':Line:' + route))
  const lineId = matches[0]?.id
  if (matches.length !== 1 || !id(lineId) || matches[0]?.type !== mode ||
      lines.filter(row => row.id === lineId).length !== 1) return
  const operators = new Set(network.operators.filter(object).map(row => row.id).filter(id))
  const list = await trackerHttp.get('lines/' + lineId + '/online-vehicles', key, 5000, signal)
  return { watch, networkRef, lineId, platforms, candidates: normalize(list, networkId, lineId, mode, operators).candidates }
}

type OnlineLine = NonNullable<Awaited<ReturnType<typeof onlineLine>>>

// A private input to route and GPS qualification. This does not publish an
// arrival or replace the independently qualified stop board.
export function watchedCall(line: OnlineLine, candidate: Candidate, detail: unknown, now: number): RealtimePassage | undefined {
  const { watch, networkRef, lineId, platforms } = line
  if (!object(detail) || detail.id !== candidate.marker || detail.networkId !== watch.networkId ||
      detail.lineId !== lineId || !object(detail.vehicle) ||
      detail.vehicle.id !== Number(candidate.vehicleId) ||
      detail.direction !== (watch.directionId === '0' ? 'OUTBOUND' : 'INBOUND') ||
      !text(detail.destination) || !Array.isArray(detail.calls)) return
  const prefix = networkRef + ':StopPoint:'
  const calls = detail.calls.filter(object).filter(call =>
    text(call.stopRef) && call.stopRef.startsWith(prefix) && platforms.has(call.stopRef.slice(prefix.length)))
  const call = calls[0]
  if (calls.length !== 1 || !call || !text(call.stopRef) || !text(call.expectedTime) ||
      !text(call.aimedTime) || !permitted(call, 'departure') || !(instant(call.expectedTime) > now)) return
  return {
    lineId: watch.route, stopId: watch.stopId, directionId: watch.directionId,
    expectedAt: call.expectedTime, plannedAt: call.aimedTime, physicalStopId: call.stopRef.slice(prefix.length),
    destination: detail.destination, expiresAt: instant(call.expectedTime),
    status: 'SCHEDULED', minutesAway: Math.round((instant(call.expectedTime) - now) / 60000),
    sourceJourney: { marker: candidate.marker, networkId: watch.networkId, lineId, networkRef, stopRef: call.stopRef },
  }
}
