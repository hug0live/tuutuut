import { transitMode } from './bindings'
import { id, object, Requests, text } from './acquisition'
import { departures } from './forecasts'
import { fresh, windowOf } from './motion'
import type { CatalogRuntime } from '../services/api/catalogRuntime'
import type { BoardReception, PassageBatch, RealtimePassage } from '../domain/types'

const api = import.meta.env.PROD ? '/api/bus-tracker' : 'https://bus-tracker.fr/api'
const http = new Requests(api)
const budget = 60000
const boardCacheMs = 8000
const batch = (rows: RealtimePassage[], status: BoardReception['status'], receivedAt: string | null = null): PassageBatch =>
  Object.assign(rows, { reception: {status,receivedAt} })

// Exact references only: never match a line number, a stop name or a nearby platform.
export async function httpPassages(
  runtime: CatalogRuntime,
  networkId: number,
  route: string,
  stopId: string,
  direction: string,
  selectedRoutes: string[],
  signal?: AbortSignal,
): Promise<PassageBatch> {
  const members = runtime.logicalStopMemberIdsById.get(stopId) ?? [stopId]
  const line = runtime.lineById.get(route)
  if (!line || !members.length || signal?.aborted) return batch([], 'UNAVAILABLE')
  // A logical search result can combine distinct physical stations.
  // Use only known parent references, not the logical group's display ID.
  const legacyParent = stopId.startsWith('stop-group:parent:') ? stopId.slice('stop-group:parent:'.length) : undefined
  const scope = String(networkId)
  const network = await http.get('networks/' + networkId + '?withDetails=true', scope, 60000, signal)
  if (!object(network) || network.id !== networkId || !text(network.ref) ||
      network.countryCode !== 'FR' || network.timezone !== 'Europe/Paris' || !Array.isArray(network.lines))
    return batch([], 'INVALID')
  const networkRef = network.ref
  if (new Map([[91,'TCL'],[4,'TBM'],[101,'T2C']]).get(networkId) !== networkRef)
    return batch([], 'INVALID')
  const networkLines: unknown[] = network.lines
  function matchLine(local: string): number | undefined {
    const matches = networkLines.filter(row =>
      object(row) && row.archivedAt === null && Array.isArray(row.references) &&
      row.references.includes(networkRef + ':Line:' + local))
    const row = matches[0]
    return matches.length === 1 && object(row) && id(row.id) ? row.id : undefined
  }
  const lineId = matchLine(route)
  if (!lineId) return batch([], 'UNAVAILABLE')
  const mode = transitMode(line.routeType)
  if (!mode || networkLines.filter(r=>object(r) && r.id===lineId).length !== 1 ||
      !networkLines.some(r=>object(r) && r.id===lineId && r.type===mode)) return batch([], 'INVALID')
  const ids = [...new Set([...selectedRoutes, route].map(matchLine).filter((x): x is number => x !== undefined))].sort((a,b) => a-b)
  if (ids.length > 50) return batch([], 'UNAVAILABLE')
  const relevant = members.filter(point => line.patterns.some(p =>
    p.directionId === direction && p.stopIds.includes(point)))
  if (!relevant.length) return batch([], 'UNAVAILABLE')
  const query = new URLSearchParams({ direction: 'departures' })
  for (const n of ids) query.append('lineId', String(n))
  // Known stations use one board. Inferred groups query only the physical
  // platforms that serve the selected line and direction.
  const targetMap = new Map<string,{ref:string;points:string[];area:boolean}>()
  for (const point of relevant) {
    const parent = runtime.physicalStopParentById
      ? runtime.physicalStopParentById.get(point) : legacyParent
    const ref = parent ? networkRef+':StopArea:'+parent : networkRef+':StopPoint:'+point
    const target = targetMap.get(ref) ?? {ref,points:[],area:!!parent}
    target.points.push(point)
    targetMap.set(ref,target)
  }
  const targets = [...targetMap.values()]
  const rows: RealtimePassage[] = []
  let receivedAt: string | null = null, good = 0, failed = 0, invalid = 0
  const finish = (): PassageBatch => batch(rows.sort((a,b) => Date.parse(a.expectedAt) - Date.parse(b.expectedAt)),
    good ? (failed || invalid ? 'PARTIAL' : 'OK') : invalid ? 'INVALID' : failed ? 'ERROR' : 'UNAVAILABLE', receivedAt)
  for (const {ref, points, area} of targets) {
    if (signal?.aborted) return batch([], 'UNAVAILABLE')
    const endpoint = 'stops/' + encodeURIComponent(ref)
    const [boardResult, alertResult] = await Promise.allSettled([
      http.get(endpoint + '/departures?' + query.toString(), scope, boardCacheMs, signal),
      http.get(endpoint + '/alerts', scope, boardCacheMs, signal),
    ])
    if (signal?.aborted) return batch([], 'UNAVAILABLE')
    if (boardResult.status === 'rejected') {
      failed++
      if (boardResult.reason instanceof Error && /^HTTP_(401|403)$/.test(boardResult.reason.message)) break
      continue
    }
    const data = boardResult.value
    const receipt = http.receivedAt(data)
    if (receipt && (!receivedAt || receipt > receivedAt)) receivedAt = receipt
    if (alertResult.status === 'rejected') { failed++; continue }
    const alerts = alertResult.value
    const now = Date.now()
    if (signal?.aborted || !object(data) || !object(data.stop) ||
        data.stop.networkId !== networkId || !Array.isArray(data.stop.stopPoints) ||
        !Array.isArray(data.departures) || !fresh(windowOf(data.at), now, budget) ||
        !object(alerts) || !Array.isArray(alerts.items) || alerts.items.length ||
        !fresh(windowOf(alerts.at), now, budget)) { invalid++; continue }
    if (area ? data.stop.ref !== ref : data.stopPointRef !== ref) { invalid++; continue }
    const station = data.stop
    const confirmed = points.filter(point => (station.stopPoints as unknown[]).filter(p =>
      object(p) && p.ref === networkRef + ':StopPoint:' + point).length === 1)
    if (confirmed.length !== points.length) invalid++
    if (!confirmed.length) continue
    good++
    for (const point of confirmed) {
    const pointRef = networkRef + ':StopPoint:' + point
    const patterns = line.patterns.filter(p => p.stopIds.includes(point))
    if (patterns.some(p => p.stopIds.filter(s => s === point).length !== 1)) continue
    const names = [...new Set(patterns.filter(p => p.directionId === direction).map(p => p.headsign))]
      .filter(name => text(name) && patterns.every(p => p.headsign !== name || p.directionId === direction))
    // This is a local view of the actual HTTP board, not a synthetic forecast.
    const board = { ...data, stopPointRef: pointRef,
      departures: data.departures.filter(r => object(r) && r.stopRef === pointRef) }
    for (const destination of names) {
      for (const f of departures(board, networkId, lineId, pointRef, now, budget, destination)) {
        if (f.source !== 'BT') continue
        rows.push({ lineId: route, stopId, directionId: direction, expectedAt: f.time,
          expiresAt: f.expires, publishedAt: f.at, destination,
          physicalStopId: point, ...(f.plannedTime ? { plannedAt: f.plannedTime } : {}),
          ...(f.origin !== undefined ? { origin: f.origin } : {}),
          ...(f.marker ? { sourceJourney: { marker: f.marker, networkId, lineId, networkRef, stopRef: pointRef } } : {}),
          status: 'SCHEDULED', sourceType: 'BOARD',
          minutesAway: Math.round((Date.parse(f.time) - now) / 60000) })
      }
    }
  }
  }
  return finish()
}
