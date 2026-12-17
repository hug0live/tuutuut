import { transitMode } from './bindings'
import { trackerApi, id, object, Requests, text } from './acquisition'
import { departures } from './forecasts'
import { describeBoardTiming } from './boardTiming'
import type { BoardDiagnostic, BoardIssue } from '../domain/boardDiagnostic'
import type { CatalogRuntime } from '../services/api/catalogRuntime'
import type { BoardReception, PassageBatch, RealtimePassage } from '../domain/types'

const http = new Requests(trackerApi)
const budget = 60000
const boardCacheMs = 8000
const networkRefs = new Map([[91, 'TCL'], [4, 'TBM'], [101, 'T2C']])
const errorCode = (error: unknown) => error instanceof Error ? error.message : 'UNKNOWN'

function diagnosticValue(value: unknown): string | number | boolean | null {
  return typeof value === 'string' ? value.slice(0, 180)
    : typeof value === 'number' || typeof value === 'boolean' ? value : null
}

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
  const diagnostic: BoardDiagnostic = {
    checkedAt: new Date().toISOString(),
    selection: { networkId, lineId: route, stopId, directionId: direction, ...(runtime.archiveSha256 ? { catalogRevision: runtime.archiveSha256 } : {}) },
    accepted: 0,
    issues: [],
    sources: [],
  }
  const rows: RealtimePassage[] = []
  let receivedAt: string | null = null, good = 0, failed = 0, invalid = 0
  function report(code: string, context: Omit<BoardIssue, 'code'> = {}) {
    diagnostic.issues.push({ code, ...context })
  }
  function finish(status: BoardReception['status'], passages = rows): PassageBatch {
    diagnostic.checkedAt = new Date(Date.now()).toISOString()
    diagnostic.accepted = passages.length
    return Object.assign(passages, { reception: { status, receivedAt, diagnostics: [diagnostic] } })
  }
  function reject(code: string, status: BoardReception['status'], context?: Omit<BoardIssue, 'code'>) {
    report(code, context)
    return finish(status, [])
  }
  if (!line) return reject('CATALOG_LINE_MISSING', 'UNAVAILABLE', { expected: route })
  if (!members.length) return reject('CATALOG_STOP_WITHOUT_PLATFORMS', 'UNAVAILABLE', { expected: stopId })
  if (signal?.aborted) return reject('CANCELLED', 'UNAVAILABLE')
  // A logical search result can combine distinct physical stations.
  // Use only known parent references, not the logical group's display ID.
  const legacyParent = stopId.startsWith('stop-group:parent:') ? stopId.slice('stop-group:parent:'.length) : undefined
  const scope = String(networkId)
  let network: unknown
  try {
    network = await http.get('networks/' + networkId + '?withDetails=true', scope, 60000, signal)
  } catch (error) {
    return reject('NETWORK_REQUEST', 'ERROR', { reference: scope, received: errorCode(error) })
  }
  if (!object(network)) return reject('NETWORK_SCHEMA', 'INVALID')
  if (network.id !== networkId) return reject('NETWORK_ID', 'INVALID', { expected: networkId, received: diagnosticValue(network.id) })
  if (!text(network.ref)) return reject('NETWORK_REFERENCE_MISSING', 'INVALID')
  if (network.countryCode !== 'FR') return reject('NETWORK_COUNTRY', 'INVALID', { expected: 'FR', received: diagnosticValue(network.countryCode) })
  if (network.timezone !== 'Europe/Paris') return reject('NETWORK_TIMEZONE', 'INVALID', { expected: 'Europe/Paris', received: diagnosticValue(network.timezone) })
  if (!Array.isArray(network.lines)) return reject('NETWORK_LINES_SCHEMA', 'INVALID')
  const networkRef = network.ref
  if (networkRefs.get(networkId) !== networkRef)
    return reject('NETWORK_REFERENCE', 'INVALID', { expected: networkRefs.get(networkId), received: networkRef })
  const networkLines: unknown[] = network.lines
  function lineMatches(local: string) {
    return networkLines.filter(row =>
      object(row) && row.archivedAt === null && Array.isArray(row.references) &&
      row.references.includes(networkRef + ':Line:' + local))
  }
  function matchLine(local: string): number | undefined {
    const matches = lineMatches(local)
    const row = matches[0]
    return matches.length === 1 && object(row) && id(row.id) ? row.id : undefined
  }
  const lineRef = networkRef + ':Line:' + route
  const lineId = matchLine(route)
  if (!lineId) {
    const matches = lineMatches(route)
    const received = networkLines.filter(row =>
      object(row) && Array.isArray(row.references) && row.references.includes(lineRef)).filter(object)
    return reject(matches.length === 0 ? 'LINE_REFERENCE_NOT_FOUND' : matches.length > 1 ? 'LINE_REFERENCE_AMBIGUOUS' : 'LINE_ID_INVALID',
      'UNAVAILABLE', { expected: lineRef, received: received.slice(0, 12).map(row => ({
        id: diagnosticValue(row.id), archivedAt: diagnosticValue(row.archivedAt), type: diagnosticValue(row.type),
      })) })
  }
  const mode = transitMode(line.routeType)
  if (!mode) return reject('CATALOG_MODE_UNKNOWN', 'INVALID', { reference: lineRef, received: line.routeType })
  const linked = networkLines.filter(row => object(row) && row.id === lineId).filter(object)
  if (linked.length !== 1) return reject('LINE_ID_AMBIGUOUS', 'INVALID', { expected: lineId, received: linked.length })
  if (linked[0]?.type !== mode) return reject('LINE_MODE', 'INVALID', { expected: mode, received: diagnosticValue(linked[0]?.type) })
  const ids = [...new Set([...selectedRoutes, route].map(matchLine).filter((x): x is number => x !== undefined))].sort((a,b) => a-b)
  if (ids.length > 50) return reject('TOO_MANY_LINES', 'UNAVAILABLE', { expected: 50, received: ids.length })
  const relevant = members.filter(point => line.patterns.some(p => p.directionId === direction && p.stopIds.includes(point)))
  diagnostic.sources.push({ lineRef, lineId, mode, routeType: line.routeType, lineIds: ids, catalogPlatforms: members, selectedPlatforms: relevant })
  if (!relevant.length)
    return reject('DIRECTION_WITHOUT_PLATFORM', 'UNAVAILABLE', { expected: direction, received: [...new Set(line.patterns.filter(p => p.stopIds.some(point => members.includes(point))).map(p => p.directionId))] })
  const query = new URLSearchParams({ direction: 'departures' })
  for (const n of ids) query.append('lineId', String(n))
  // Known stations use one board. Inferred groups query only the physical
  // platforms that serve the selected line and direction.
  const targetMap = new Map<string, {ref: string; points: string[]; area: boolean}>()
  for (const point of relevant) {
    const parent = runtime.physicalStopParentById
      ? runtime.physicalStopParentById.get(point) : legacyParent
    const ref = parent ? networkRef+':StopArea:'+parent : networkRef+':StopPoint:'+point
    const target = targetMap.get(ref) ?? {ref, points: [], area: !!parent}
    target.points.push(point)
    targetMap.set(ref, target)
  }
  for (const {ref, points, area} of targetMap.values()) {
    if (signal?.aborted) return reject('CANCELLED', 'UNAVAILABLE', { reference: ref })
    const endpoint = 'stops/' + encodeURIComponent(ref)
    const [boardResult, alertResult] = await Promise.allSettled([
      http.get(endpoint + '/departures?' + query.toString(), scope, boardCacheMs, signal),
      http.get(endpoint + '/alerts', scope, boardCacheMs, signal),
    ])
    if (signal?.aborted) return reject('CANCELLED', 'UNAVAILABLE', { reference: ref })
    if (boardResult.status === 'rejected') {
      report('BOARD_REQUEST', { reference: ref, received: errorCode(boardResult.reason) })
      failed++
      if (boardResult.reason instanceof Error && /^HTTP_(401|403)$/.test(boardResult.reason.message)) break
      continue
    }
    const data = boardResult.value
    const receipt = http.receivedAt(data)
    const received = Date.parse(receipt ?? '')
    if (receipt && (!receivedAt || receipt > receivedAt)) receivedAt = receipt
    const alerts = alertResult.status === 'fulfilled' ? alertResult.value : null
    const now = Date.now()
    const station = object(data) && object(data.stop) ? data.stop : null
    const expectedPlatforms = points.map(point => networkRef + ':StopPoint:' + point)
    const stopPoints = station?.stopPoints
    const receivedPlatforms = Array.isArray(stopPoints) ? stopPoints.map(p => object(p) ? diagnosticValue(p.ref) : null) : null
    const actualRef = area ? station?.ref : object(data) ? data.stopPointRef : null
    const boardTiming = describeBoardTiming(object(data) ? data.at : null, now, budget, http.timing(data))
    const alertTiming = describeBoardTiming(object(alerts) ? alerts.at : null, now, budget, http.timing(alerts))
    const items = object(alerts) && Array.isArray(alerts.items) ? alerts.items : null
    const observedRows = object(data) && Array.isArray(data.departures) ? data.departures.filter(object) : []
    diagnostic.sources.push({
      expectedReference: ref,
      receivedReference: diagnosticValue(actualRef),
      expectedPlatforms,
      receivedPlatforms,
      board: boardTiming,
      alerts: { ...alertTiming, count: items?.length ?? null, items: items?.slice(0, 12).map(item =>
        object(item) ? { id: diagnosticValue(item.id), ref: diagnosticValue(item.ref), type: diagnosticValue(item.type) } : diagnosticValue(item)) },
      receivedRows: observedRows.filter(row => row.lineId === lineId).slice(0, 16).map(row => ({
        stopRef: diagnosticValue(row.stopRef), destination: diagnosticValue(row.destination),
        expectedTime: diagnosticValue(row.expectedTime), aimedTime: diagnosticValue(row.aimedTime),
        realtime: row.realtime === true, tracked: row.tracked === true, status: diagnosticValue(row.callStatus),
      })),
    })
    if (alertResult.status === 'rejected') {
      report('ALERTS_REQUEST', { reference: ref, received: errorCode(alertResult.reason) })
      failed++
      continue
    }
    let refusal: BoardIssue | undefined
    if (!object(data)) refusal = { code: 'BOARD_SCHEMA' }
    else if (!station) refusal = { code: 'BOARD_STOP_SCHEMA' }
    else if (station.networkId !== networkId)
      refusal = { code: 'BOARD_NETWORK', expected: networkId, received: diagnosticValue(station.networkId) }
    else if (!Array.isArray(stopPoints)) refusal = { code: 'BOARD_PLATFORMS_SCHEMA' }
    else if (!Array.isArray(data.departures)) refusal = { code: 'BOARD_DEPARTURES_SCHEMA' }
    else if (boardTiming.result !== 'OK') refusal = { code: 'BOARD_' + boardTiming.result }
    else if (!object(alerts)) refusal = { code: 'ALERTS_SCHEMA' }
    else if (!items) refusal = { code: 'ALERTS_ITEMS_SCHEMA' }
    else if (items.length) refusal = { code: 'ALERTS_PRESENT', expected: 0, received: items.length }
    else if (alertTiming.result !== 'OK') refusal = { code: 'ALERTS_' + alertTiming.result }
    else if (actualRef !== ref) refusal = { code: 'STOP_REFERENCE', expected: ref, received: diagnosticValue(actualRef) }
    if (refusal) {
      diagnostic.issues.push({ ...refusal, reference: ref })
      invalid++
      continue
    }
    const confirmed = points.filter(point => {
      const expected = networkRef + ':StopPoint:' + point
      const occurrences = (stopPoints as unknown[]).filter(value => object(value) && value.ref === expected).length
      if (occurrences === 1) return true
      report(occurrences === 0 ? 'PLATFORM_MISSING' : 'PLATFORM_AMBIGUOUS', { reference: ref, expected, received: occurrences })
      return false
    })
    if (confirmed.length !== points.length) invalid++
    if (!confirmed.length) continue
    good++
    for (const point of confirmed) {
      const pointRef = networkRef + ':StopPoint:' + point
      const patterns = line.patterns.filter(p => p.stopIds.includes(point))
      if (patterns.some(p => p.stopIds.filter(s => s === point).length !== 1)) {
        report('PLATFORM_REPEATED_IN_PATTERN', { reference: pointRef })
        continue
      }
      const candidates = [...new Set(patterns.filter(p => p.directionId === direction).map(p => p.headsign))]
      const names = candidates.filter(name => text(name) && patterns.every(p => p.headsign !== name || p.directionId === direction))
      if (names.length !== candidates.length)
        report('DESTINATION_UNUSABLE', { reference: pointRef, expected: direction, received: candidates.filter(name => !names.includes(name)) })
      // This is a local view of the actual HTTP board, not a synthetic forecast.
      const board = { ...data as object, stopPointRef: pointRef,
        departures: observedRows.filter(r => r.stopRef === pointRef) }
      let accepted = 0
      const forecastIssues = new Map<string, number>()
      const noteForecast = (code: string) => forecastIssues.set(code, (forecastIssues.get(code) ?? 0) + 1)
      if (!board.departures.some(row => row.lineId === lineId && row.lineNetworkId === networkId))
        report('EXPECTED_LINE_NOT_IN_DEPARTURES', { reference: pointRef, expected: { lineId, networkId } })
      for (const destination of names) {
        for (const f of departures(board, networkId, lineId, pointRef, now, budget, destination, noteForecast, Number.isFinite(received) ? received : undefined)) {
          if (f.source !== 'BT') {
            noteForecast('FORECAST_PLANNED_ONLY')
            continue
          }
          accepted++
          rows.push({ lineId: route, stopId, directionId: direction, expectedAt: f.time,
            expiresAt: f.expires, publishedAt: f.at, destination,
            physicalStopId: point, ...(f.plannedTime ? { plannedAt: f.plannedTime } : {}),
            ...(f.origin !== undefined ? { origin: f.origin } : {}),
            ...(f.marker ? { sourceJourney: { marker: f.marker, networkId, lineId, networkRef, stopRef: pointRef } } : {}),
            status: 'SCHEDULED', sourceType: 'BOARD',
            minutesAway: Math.round((Date.parse(f.time) - now) / 60000) })
        }
      }
      if (!accepted) report('NO_QUALIFIED_FORECAST', {
        reference: pointRef, expected: names, received: Object.fromEntries(forecastIssues),
      })
    }
  }
  rows.sort((a,b) => Date.parse(a.expectedAt) - Date.parse(b.expectedAt))
  return finish(good ? (failed || invalid ? 'PARTIAL' : 'OK') : invalid ? 'INVALID' : failed ? 'ERROR' : 'UNAVAILABLE')
}
