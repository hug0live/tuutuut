import { id, object, Requests, text } from './acquisition'
import { departures } from './forecasts'
import { fresh, windowOf } from './motion'
import type { CatalogRuntime } from '../services/api/catalogRuntime'
import type { RealtimePassage } from '../domain/types'

const api = import.meta.env.PROD ? '/api/bus-tracker' : 'https://bus-tracker.fr/api'
const http = new Requests(api)
const budget = 60000
const boardCacheMs = 8000

// Exact references only: never match a line number, a stop name or a nearby platform.
export async function httpPassages(
  runtime: CatalogRuntime,
  networkId: number,
  route: string,
  stopId: string,
  direction: string,
  selectedRoutes: string[],
  signal?: AbortSignal,
): Promise<RealtimePassage[]> {
  const members = runtime.logicalStopMemberIdsById.get(stopId) ?? [stopId]
  const line = runtime.lineById.get(route)
  if (!line || !members.length || signal?.aborted) return []
  const parent = stopId.startsWith('stop-group:parent:') ? stopId.slice('stop-group:parent:'.length) : undefined
  if (!parent && members.length !== 1) return []
  const scope = String(networkId)
  const network = await http.get('networks/' + networkId + '?withDetails=true', scope, 60000, signal)
  if (!object(network) || network.id !== networkId || !text(network.ref) ||
      network.countryCode !== 'FR' || network.timezone !== 'Europe/Paris' || !Array.isArray(network.lines))
    return []
  const networkRef = network.ref
  const networkLines: unknown[] = network.lines
  function matchLine(local: string): number | undefined {
    const matches = networkLines.filter(row =>
      object(row) && row.archivedAt === null && Array.isArray(row.references) &&
      row.references.includes(networkRef + ':Line:' + local))
    const row = matches[0]
    return matches.length === 1 && object(row) && id(row.id) ? row.id : undefined
  }
  const lineId = matchLine(route)
  if (!lineId) return []
  const ids = [...new Set([...selectedRoutes, route].map(matchLine).filter((x): x is number => x !== undefined))].sort((a,b) => a-b)
  if (ids.length > 50) return []
  const ref = parent ? networkRef + ':StopArea:' + parent : networkRef + ':StopPoint:' + members[0]
  const endpoint = 'stops/' + encodeURIComponent(ref)
  const query = new URLSearchParams({ direction: 'departures' })
  for (const n of ids) query.append('lineId', String(n))
  // The two selected stops share their full board across all selected lines.
  const [data, alerts] = await Promise.all([
    http.get(endpoint + '/departures?' + query.toString(), scope, boardCacheMs, signal),
    http.get(endpoint + '/alerts', scope, boardCacheMs, signal),
  ])
  const now = Date.now()
  if (signal?.aborted || !object(data) || !object(data.stop) ||
      data.stop.networkId !== networkId || !Array.isArray(data.stop.stopPoints) ||
      !Array.isArray(data.departures) || !fresh(windowOf(data.at), now, budget) ||
      !object(alerts) || !Array.isArray(alerts.items) || alerts.items.length ||
      !fresh(windowOf(alerts.at), now, budget)) return []
  if (parent ? data.stop.ref !== ref : data.stopPointRef !== ref) return []
  const station = data.stop
  const rows: RealtimePassage[] = []
  for (const point of members) {
    const pointRef = networkRef + ':StopPoint:' + point
    if ((station.stopPoints as unknown[]).filter(p => object(p) && p.ref === pointRef).length !== 1) continue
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
          ...(f.marker ? { sourceJourney: { marker: f.marker, networkId, lineId, networkRef, stopRef: pointRef } } : {}),
          status: 'SCHEDULED', sourceType: 'BOARD',
          minutesAway: Math.round((Date.parse(f.time) - now) / 60000) })
      }
    }
  }
  return rows.sort((a,b) => Date.parse(a.expectedAt) - Date.parse(b.expectedAt))
}
