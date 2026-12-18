import { addScheduledApproaches } from './scheduledApproach'
import { reconcilePassages } from '../domain/reconcilePassages'
import { transitMode } from './bindings'
import { id, finite, object, text, Rejected, type Candidate } from './acquisition'
import { DeclaredGps, positionDeadline } from './devGps'
import { positionBudget, positionFutureToleranceMs, positionTimeBase, fresh, windowOf, instant, project, diagnosticPath, type XY } from './motion'
import { permitted } from './forecasts'
import { active, buildDateFromSeconds, dateKey, invalidTrips, serviceDayBase } from './schedule'
import type { CatalogRuntime } from '../services/api/catalogRuntime'
import type { LineStop, RealtimePassage, VehiclePosition, VehicleBatch } from '../domain/types'

import type { ReportVehicleCheck, VehicleTrace } from '../domain/vehicleDiagnostic'
import { trackerHttp as http } from './trackerHttp'
import { onlineLine, watchedCall, type TrackedStop } from './lineTracking'
const sessions = new WeakMap<object, { runtime: CatalogRuntime; history: DeclaredGps }>()
let suspended = false

function coordinates(value: unknown): XY[] {
  if (!object(value) || !object(value.path) || value.cancelled != null) return []
  if (Array.isArray(value.path.p)) {
    const points: XY[] = []
    for (const p of value.path.p) {
      if (!Array.isArray(p) || !finite(p[0]) || !finite(p[1]) ||
          Math.abs(p[0]) > 90 || Math.abs(p[1]) > 180) return []
      points.push([p[1], p[0]])
    }
    return points
  }
  return diagnosticPath({ paths: value })
}

// Accept yesterday's service only with an exact active GTFS occurrence at
// the selected platform. Do not equate the service date to the current date.
export function serviceMatches(runtime: CatalogRuntime, passage: RealtimePassage, raw: Record<string,unknown>, call: Record<string,unknown>, now: number) {
  if (!text(raw.serviceDate)) return false
  const base = serviceDayBase(raw.serviceDate,now)
  if (!base) return false
  const day = dateKey(+base)
  const mode = transitMode(runtime.lineById.get(passage.lineId)?.routeType)
  if (!mode || !object(raw.vehicle) || raw.vehicle.type !== mode ||
      raw.direction !== (passage.directionId === '0' ? 'OUTBOUND' : 'INBOUND')) return false
  const t = runtime.theoreticalTimetables
  if (!t?.events || !passage.directionId || !passage.physicalStopId ||
      !text(raw.journeyRef) || !text(call.aimedTime) ||
      (passage.plannedAt && instant(call.aimedTime)!==instant(passage.plannedAt))) return false
  const journey = raw.journeyRef
  const key = [passage.lineId,passage.directionId,passage.physicalStopId].join('|')
  const rows = (t.events[key] ?? []).filter(([service,trip,sequence,dep]) =>
    (journey===trip || journey===passage.sourceJourney?.networkRef+':ServiceJourney:'+trip) &&
    sequence===call.stopOrder && dep!==null && (day===dateKey(now) || dep>=86400) &&
    !invalidTrips(t).has(trip) && active(t,service,day) &&
    +buildDateFromSeconds(base,dep)===instant(call.aimedTime))
  return rows.length===1
}

// Narrow the GTFS variants using the actual course's remaining stop sequence.
// A common prefix before the selected stop is not assumed to be the actual course.
function courseApproaches(runtime: CatalogRuntime, passage: RealtimePassage, raw: unknown, now: number, report: ReportVehicleCheck): LineStop[][] {
  const reject = (code: string, details?: Record<string, unknown>): LineStop[][] => { report(code, details); return [] }
  const src = passage.sourceJourney
  if (!src || !passage.directionId || !object(raw) || raw.id !== src.marker ||
      raw.networkId !== src.networkId || raw.lineId !== src.lineId ||
      (raw.networkRef !== undefined && raw.networkRef !== src.networkRef) ||
      !text(raw.journeyRef) || !text(raw.pathRef) || !text(raw.serviceDate) ||
      !serviceDayBase(raw.serviceDate,now) ||
      !['INBOUND','OUTBOUND'].includes(String(raw.direction)) ||
      raw.destination !== passage.destination || raw.cancelled || raw.alertConflict ||
      raw.partial || raw.delta || !Array.isArray(raw.calls) || !raw.calls.length) return reject("COURSE_IDENTITY_OR_STATUS")
  const prefix = src.networkRef + ':StopPoint:'
  if (!src.stopRef.startsWith(prefix)) return reject("COURSE_STOP_REFERENCE", { stopRef: src.stopRef })
  const target = src.stopRef.slice(prefix.length)
  const refs: string[] = []
  let previousOrder = -1, previousTime = -Infinity
  for (const c of raw.calls) {
    if (!object(c) || !text(c.stopRef) || !c.stopRef.startsWith(prefix) ||
        !finite(c.stopOrder) || !Number.isSafeInteger(c.stopOrder) || c.stopOrder <= previousOrder ||
        c.callStatus !== 'SCHEDULED' || c.cancelled || c.alertConflict) return reject("COURSE_CALL_INVALID", { call: object(c) ? c.stopRef : null })
    const time = instant(c.expectedTime ?? c.aimedTime)
    if (!Number.isFinite(time) || time < previousTime) return reject("COURSE_CALL_ORDER", { stopRef: c.stopRef })
    previousOrder = c.stopOrder
    previousTime = time
    refs.push(c.stopRef.slice(prefix.length))
  }
  if (refs.filter(r => r === target).length !== 1) return reject("COURSE_STOP_NOT_UNIQUE", { target, calls: refs })
  const call = raw.calls[refs.indexOf(target)]
  if (!object(call) || !permitted(call, 'departure')) return reject('COURSE_NO_PICKUP', { target })
  if (!serviceMatches(runtime,passage,raw,call,now)) return reject('COURSE_GTFS_MISMATCH', {
    target, journeyRef: raw.journeyRef, serviceDate: raw.serviceDate, direction: raw.direction,
    aimedTime: call.aimedTime, plannedAt: passage.plannedAt, stopOrder: call.stopOrder,
  })
  if (!(instant(call.expectedTime) > now)) return reject('COURSE_DEPARTED', { target, expectedAt: call.expectedTime })
  const variants = runtime.lineById.get(passage.lineId)?.patterns.filter(p =>
    p.headsign === raw.destination && p.stopIds.length >= refs.length) ?? []
  let patterns = variants.filter(p =>
    refs.every((ref, i) => p.stopIds[p.stopIds.length-refs.length+i] === ref))
  if (!patterns.length) {
    // A platform substitution downstream of the selected stop cannot change
    // the approach. Require the exact GTFS trip and orders through the target.
    const approach = refs.slice(0, refs.indexOf(target)+1)
    const calls = raw.calls
    const events = runtime.theoreticalTimetables?.events
    const confirmed = approach.every((ref,i) =>
      events?.[[passage.lineId,passage.directionId,ref].join('|')]?.some(([,trip,order]) =>
        (raw.journeyRef === trip || raw.journeyRef === src.networkRef+':ServiceJourney:'+trip) &&
        order === calls[i].stopOrder))
    if (confirmed) patterns = variants.filter(p =>
      approach.every((ref,i) => p.stopIds[p.stopIds.length-refs.length+i] === ref))
  }
  if (!patterns.length || patterns.some(p => p.directionId !== passage.directionId)) return reject("COURSE_PATTERN_MISMATCH", { calls: refs, directionId: passage.directionId })
  const unique = new Map<string, LineStop[]>()
  for (const pattern of patterns) {
    const index = pattern.stopIds.length - refs.length + refs.indexOf(target)
    const ids = pattern.stopIds.slice(0, index+1)
    if (!ids.length || new Set(ids).size !== ids.length ||
        ids.some(id => !runtime.stopById.has(id))) continue
    const stops = ids.map((stopId, i) => ({
      stopId, stopName: runtime.stopById.get(stopId)!.name,
      sequence: i+1, distanceFromStart: i,
    }))
    unique.set(JSON.stringify(ids), stops)
  }
  if (unique.size > 1) {
    // Remaining calls alone cannot distinguish a short working from a full
    // trip. Use the already verified GTFS journey only if its complete
    // approach is one of the candidates supported by Bus Tracker.
    const prefix = src.networkRef + ':ServiceJourney:'
    const tripId = raw.journeyRef.startsWith(prefix) ? raw.journeyRef.slice(prefix.length) : raw.journeyRef
    const scheduled = { ...passage, tripId, stopSequence: Number(call.stopOrder) }
    delete scheduled.approachStops
    addScheduledApproaches(runtime, [scheduled])
    const ids = (scheduled as RealtimePassage).approachStops?.map(s => s.stopId)
    const exact = ids && unique.get(JSON.stringify(ids))
    if (exact) return [exact]
  }
  if (!unique.size) return reject("COURSE_APPROACH_MISSING", { target })
  return [...unique.values()]
}

function commonApproach(paths: LineStop[][]): LineStop[] {
  const common: LineStop[] = []
  for (const stop of [...(paths[0] ?? [])].reverse()) {
    if (!paths.every(path => path[path.length-1-common.length]?.stopId === stop.stopId)) break
    common.push(stop)
  }
  return common.reverse().map((stop,i) => ({...stop,sequence:i+1,distanceFromStart:i}))
}

function positionIssue(pos: Record<string, unknown> | undefined, now: number, receivedAt: number) {
  if (!pos) return 'POSITION_MISSING'
  if (pos.type !== 'GPS' && pos.type !== 'COMPUTED') return 'POSITION_TYPE'
  if (pos.atStop !== false) return 'POSITION_AT_STOP'
  const window = windowOf(pos.recordedAt)
  if (!window) return 'POSITION_TIMESTAMP_INVALID'
  if (window[1] - now > positionFutureToleranceMs) return 'POSITION_FUTURE'
  if (!fresh(window, now, positionBudget(pos.type), receivedAt)) return 'POSITION_STALE'
  if (!finite(pos.latitude) || !finite(pos.longitude) || Math.abs(pos.latitude)>90 || Math.abs(pos.longitude)>180)
    return 'POSITION_COORDINATES'
}

function observation(runtime: CatalogRuntime, stops: LineStop[], passage: RealtimePassage, raw: unknown, pathValue: unknown, now: number, receivedAt: number, report: ReportVehicleCheck) {
  const reject = (code: string, details?: Record<string, unknown>): undefined => { report(code, details); return }
  const src = passage.sourceJourney
  if (!src || !passage.directionId || !object(raw) || raw.id !== src.marker || raw.networkId !== src.networkId ||
      raw.lineId !== src.lineId || (raw.networkRef !== undefined && raw.networkRef !== src.networkRef) ||
      !object(raw.vehicle) || !id(raw.vehicle.id) || raw.hasRealVehicle === false ||
      !text(raw.journeyRef) || !text(raw.pathRef) || !text(raw.serviceDate) ||
      !serviceDayBase(raw.serviceDate,now) ||
      !['INBOUND','OUTBOUND'].includes(String(raw.direction)) ||
      raw.destination !== passage.destination || raw.cancelled || raw.alertConflict ||
      raw.partial || raw.delta || !Array.isArray(raw.calls) || !raw.calls.length || !object(raw.position)) return reject("POSITION_DETAIL_INVALID")
  const p = raw.position
  const window = windowOf(p.recordedAt)
  const budget = positionBudget(p.type)
  const issue = positionIssue(p, now, receivedAt)
  if (issue || !window) return reject(issue ?? 'POSITION_TIMESTAMP_INVALID', { recordedAt: p.recordedAt, receivedAt, now, budget })
  if (!finite(p.longitude) || !finite(p.latitude)) return
  const calls = raw.calls
  const refs: string[] = []
  let previousOrder = -1, previousTime = -Infinity
  const prefix = src.networkRef + ':StopPoint:'
  for (const c of calls) {
    if (!object(c) || !text(c.stopRef) || !c.stopRef.startsWith(prefix) ||
        !finite(c.stopOrder) || !Number.isSafeInteger(c.stopOrder) || c.stopOrder <= previousOrder ||
        c.callStatus !== 'SCHEDULED' || c.cancelled || c.alertConflict) return reject("POSITION_CALL_INVALID")
    const time = instant(c.expectedTime ?? c.aimedTime)
    if (!Number.isFinite(time) || time < previousTime) return reject("POSITION_CALL_ORDER")
    previousOrder = c.stopOrder
    previousTime = time
    refs.push(c.stopRef.slice(prefix.length))
  }
  const target = stops.at(-1)?.stopId
  if (!target || src.stopRef !== prefix + target || refs.filter(r => r === target).length !== 1) return reject("POSITION_TARGET_MISMATCH", { target, expected: src.stopRef })
  const targetCall = calls[refs.indexOf(target)]
  if (!object(targetCall) || !permitted(targetCall, 'departure') || !serviceMatches(runtime,passage,raw,targetCall,now)) return reject("POSITION_TARGET_INELIGIBLE", { target })
  const expected = instant(targetCall.expectedTime)
  if (!(expected > now)) return reject("COURSE_DEPARTED", { expected, now })
  let nextId = refs[0]!
  let next = stops.findIndex(s => s.stopId === nextId)
  if (next < 0 || stops.filter(s=>s.stopId === nextId).length !== 1) return reject("GEOMETRY_NEXT_STOP_NOT_BRACKETED", { nextId, approach: stops.map(stop => stop.stopId) })
  let previous = stops[next-1]
  const path = coordinates(pathValue)
  const positionRadiusM = 25
  const pathDetails = { pathRef: raw.pathRef, pathPointCount: path.length }
  if (path.length < 2) return reject("GEOMETRY_PATH_INVALID", pathDetails)
  const pos: XY = [p.longitude,p.latitude]
  // Use one metric frame for every projection, so curvilinear distances are comparable.
  const scale = 111320 * Math.cos(pos[1]*Math.PI/180)
  const metric = (q: XY): XY => [(q[0]-pos[0])*scale,(q[1]-pos[1])*111132]
  const shape = path.map(metric)
  let ambiguousProjection = false
  function along(q: XY, radius: number) {
    ambiguousProjection = false
    const [x,y] = metric(q)
    const hits = project(shape,x,y,radius)
    if (!hits.length) return undefined
    // Adjacent segments in the same radius are one continuous projection
    // region, not competing hypotheses. Reject separated possible branches.
    const groups: (typeof hits)[] = []
    for (const hit of hits) {
      const group = groups.at(-1)
      const last = group?.at(-1)
      const join = last && hit.index===last.index+1 &&
        Math.hypot(shape[hit.index]![0]-x,shape[hit.index]![1]-y)<=radius
      if (group && join) group.push(hit)
      else groups.push([hit])
    }
    const minima = groups.map(group=>group.reduce((a,b)=>a.distance<=b.distance?a:b))
    if (minima.at(-1)!.s-minima[0]!.s>40) { ambiguousProjection = true; return undefined }
    return minima.reduce((a,b)=>a.distance<=b.distance?a:b).s
  }
  function stopDistance(stopId: string) {
    const stop = runtime.stopById.get(stopId)
    return finite(stop?.lon) && finite(stop?.lat) ? along([stop.lon,stop.lat],45) : undefined
  }
  const s = along(pos,positionRadiusM)
  if (s === undefined) {
    // The qualification projection only considers segments within the radius.
    // Measure against the full published geometry for the rejection report.
    const nearest = project(shape,0,0,Number.MAX_VALUE).reduce<ReturnType<typeof project>[number] | undefined>(
      (best, hit) => !best || hit.distance < best.distance ? hit : best, undefined)
    return reject(ambiguousProjection ? 'GEOMETRY_POSITION_AMBIGUOUS' : 'GEOMETRY_POSITION_OFF_PATH', {
      ...pathDetails,
      radiusM: positionRadiusM,
      distanceM: nearest?.distance ?? null,
      // Coordinates in the report are named to avoid latitude/longitude ambiguity.
      nearestSegment: nearest ? path.slice(nearest.index,nearest.index+2).map(([longitude,latitude]) => ({latitude,longitude})) : null,
      nearestSegmentIndex: nearest?.index ?? null,
      nearestSegmentProgress: nearest?.progress ?? null,
      previousStopRef: previous ? prefix + previous.stopId : null,
      nextStopRef: prefix + nextId,
      targetStopRef: src.stopRef,
    })
  }
  const end = stopDistance(target)
  let a = previous ? stopDistance(previous.stopId) : undefined
  let b = stopDistance(nextId)
  // The announced call and the position can be updated at different times.
  // Walk the proven approach in either direction, without passing the target.
  if (b === undefined || (previous && (a === undefined || a >= b)))
    return reject("GEOMETRY_SEGMENT", { previous: previous?.stopId, next: nextId, startM: a, endM: b })
  while (a !== undefined && s < a && next > 1) {
    next--
    nextId = stops[next]!.stopId
    previous = stops[next-1]!
    b = a
    a = stopDistance(previous.stopId)
    if (a === undefined || a >= b) return reject("GEOMETRY_PREVIOUS_SEGMENT", { previous: previous.stopId, next: nextId, startM: a, endM: b })
  }
  while (s > b && next < stops.length-1) {
    previous = stops[next]!
    nextId = stops[++next]!.stopId
    a = b
    b = stopDistance(nextId)
    if (b === undefined || a >= b) return reject("GEOMETRY_STOP_ORDER", { stop: nextId, positionM: b, previousM: a })
  }
  if (!previous || a === undefined)
    return reject("GEOMETRY_NEXT_STOP_NOT_BRACKETED", { nextId, approach: stops.map(stop => stop.stopId) })
  if (end === undefined) return reject('GEOMETRY_TARGET_OFF_PATH', { target })
  if (!(a < s && s < b && b <= end))
    return reject('GEOMETRY_OUTSIDE_APPROACH', { previous: previous.stopId, next: nextId, positionM: s, startM: a, endM: b, targetM: end })
  // Only the occupied segment and remaining approach need to lie on the
  // published shape. Already passed stops may have different platform geometry.
  let last = -Infinity
  for (const stop of stops.slice(next-1)) {
    const at = stopDistance(stop.stopId)
    if (at === undefined || at <= last) return reject("GEOMETRY_STOP_ORDER", { stop: stop.stopId, positionM: at, previousM: last })
    last = at
  }
  // A measured position is not a prediction of when the vehicle crosses the stop.
  // Recheck remaining calls and geometry on each poll; never extrapolate.
  const base = positionTimeBase(window[0], now, receivedAt)
  const expiresAt = Math.min(base+budget, positionDeadline(base,end-s), expected, passage.expiresAt ?? 0)
  if (!(expiresAt > now)) return reject("POSITION_DEADLINE", { expiresAt, now, expected, remainingM: end-s })
  const trip = raw.journeyRef
  const vehicle: VehiclePosition = { positionType: p.type === 'GPS' ? 'GPS' : 'COMPUTED', vehicleId: String(raw.vehicle.id), markerId: src.marker,
    lineId: passage.lineId, directionId: passage.directionId, timestamp: new Date(window[0]).toISOString(),
    expiresAt, stopIdPrevious: previous.stopId, stopIdNext: nextId, progressBetweenStops: (s-a)/(b-a),
    approachStops: stops }
  return { vehicle, episode: JSON.stringify([src.networkId,src.lineId,src.marker,trip,raw.serviceDate,raw.direction,raw.pathRef,target]),
    window, receivedAt, s, lat:p.latitude, lon:p.longitude, trip }
}

export async function pollStopGps(runtime: CatalogRuntime, stops: LineStop[], passages: RealtimePassage[], scope: object, signal?: AbortSignal, watch?: TrackedStop): Promise<VehicleBatch> {
  const traces: VehicleTrace[] = []
  const diagnostic = () => ({ checkedAt: new Date(Date.now()).toISOString(), traces })
  if (signal?.aborted) return []
  if (suspended) {
    traces.push({source:'SYSTEM', checks:[{code:'VEHICLE_POLL_SUSPENDED'}]})
    return Object.assign([], { vehicleDiagnostic: diagnostic() })
  }
  const session = sessions.get(scope)
  const history = session?.runtime === runtime ? session.history : new DeclaredGps()
  sessions.set(scope,{runtime,history})
  const now = Date.now()
  const confirmed = new Set(reconcilePassages(passages, now).map(p => p.sourceJourney))
  const boardRows = passages.filter(p => p.sourceType === 'BOARD' && p.sourceJourney && (p.expiresAt ?? 0) > now)
  const boardByMarker = new Map<string, RealtimePassage | null>()
  for (const row of boardRows) {
    const source = row.sourceJourney!
    boardByMarker.set(source.marker, boardByMarker.has(source.marker) || !confirmed.has(source) ? null : row)
  }
  const queue = new Map<string, { board?: RealtimePassage; candidate?: Candidate; networkId: number }>()
  for (const [marker, board] of boardByMarker) {
    if (board) queue.set(marker, { board, networkId: board.sourceJourney!.networkId })
  }
  const points: NonNullable<ReturnType<typeof observation>>[] = []
  const routes: { passage: RealtimePassage; stops: LineStop[] }[] = []
  const mappedRoutes = new Map<string, LineStop[]>()
  const controller = new AbortController()
  const combined = signal ? AbortSignal.any([signal,controller.signal]) : controller.signal
  // A slow or unavailable list must not delay the board-linked detail reads.
  const discovery = watch ? onlineLine(runtime, watch, combined).catch(error => {
    traces.push({ source: 'SYSTEM', checks: [{ code: 'VEHICLE_LIST_ERROR', details: { reason: String(error) } }] })
    return undefined
  }) : undefined
  let online: Awaited<ReturnType<typeof onlineLine>>
  const work = [...queue]
  const byMarker = new Map<string, ReportVehicleCheck>()
  for (const [marker, board] of boardByMarker) {
    if (!board) traces.push({ source:'BOARD', marker, checks:[{ code:'VEHICLE_BOARD_CONFLICT' }] })
  }
  async function read() {
    while (work.length && !combined.aborted && !suspended) {
      const [marker, { board, candidate, networkId }] = work.shift()!
      const endpoint = 'vehicle-journeys/' + encodeURIComponent(marker)
      const key = String(networkId)
      const trace: VehicleTrace = { source: board ? 'BOARD' : 'LINE', marker, checks: [] }
      traces.push(trace)
      const report: ReportVehicleCheck = (code, details) => {
        if (trace.checks.length < 20) trace.checks.push({ code, ...(details ? { details } : {}) })
      }
      byMarker.set(marker, report)
      let stage = 'VEHICLE_DETAIL_ERROR'
      try {
        const d = await http.get(endpoint,key,5000,combined)
        const at = Date.now()
        const vehicle = object(d) && object(d.vehicle) ? d.vehicle : undefined
        if (id(vehicle?.id)) trace.vehicleId = String(vehicle.id)
        if (text(vehicle?.number)) trace.number = vehicle.number
        const pos = object(d) && object(d.position) ? d.position : undefined
        const row = board ?? (online && candidate ? watchedCall(online, candidate, d, at) : undefined)
        trace.observed = { at: new Date(at).toISOString(), recordedAt: pos?.recordedAt, positionType: pos?.type,
          atStop: pos?.atStop, journeyRef: object(d) ? d.journeyRef : undefined,
          ...(object(d) && text(d.pathRef) ? { pathRef: d.pathRef } : {}),
          ...(finite(pos?.latitude) && finite(pos?.longitude) ? { latitude: pos.latitude, longitude: pos.longitude } : {}),
          ...(row?.sourceJourney ? { stopRef:row.sourceJourney.stopRef } : {}) }
        if (!row) {
          report('VEHICLE_WATCHED_CALL_MISMATCH', { direction: object(d) ? d.direction : undefined,
            calls: object(d) && Array.isArray(d.calls) ? d.calls.filter(object).map(c => ({stopRef:c.stopRef, expectedAt:c.expectedTime})) : [] })
          continue
        }
        const receipt = Date.parse(http.receivedAt(d) ?? '')
        const receivedAt = Number.isFinite(receipt) ? Math.min(at, receipt) : at
        const candidates = courseApproaches(runtime,row,d,at,report)
        if (!candidates.length) continue
        trace.approaches = candidates.map(stops => stops.map(stop => stop.stopId))
        let actual = commonApproach(candidates)
        const window = windowOf(pos?.recordedAt)
        const issue = positionIssue(pos, at, receivedAt)
        if (issue) report(issue, { ageMs: window ? at-window[0] : null, receivedAt, budgetMs: positionBudget(pos?.type) })
        else {
          stage = 'GEOMETRY_PATH_ERROR'
          const path = await http.get(endpoint+'/paths',key,5000,combined)
          const now = Date.now()
          const checked = candidates.flatMap(stops => {
            const point = observation(runtime,stops,row,d,path,now,receivedAt,report)
            return point ? [{stops,point}] : []
          })
          if (checked.length) {
            actual = commonApproach(checked.map(c => c.stops))
            // A single common segment must be demonstrated even if several
            // upstream variants remain possible.
            const point = observation(runtime,actual,row,d,path,now,receivedAt,report)
            if (point) {
              points.push(point)
              report("POSITION_QUALIFIED", { previous:point.vehicle.stopIdPrevious, next:point.vehicle.stopIdNext, expiresAt:point.vehicle.expiresAt })
              if (!board) mappedRoutes.set(point.vehicle.vehicleId, actual)
            }
          }
        }
        if (board && actual.length > 1) routes.push({passage:board,stops:actual})
      } catch (error) {
        report(stage, { reason:String(error) })
        if (error instanceof Error && /^HTTP_(401|403)$/.test(error.message)) {
          suspended = true
          controller.abort()
          throw new Rejected('Suivi GPS suspendu par la source')
        }
        // One unavailable journey must not prevent other observed journeys.
      }
    }
  }
  try {
    await Promise.all([read(),read()])
    online = await discovery
    if (online) {
      for (const candidate of online.candidates) {
        if (!boardByMarker.has(candidate.marker))
          work.push([candidate.marker, { candidate, networkId: online.watch.networkId }])
      }
      await Promise.all([read(),read()])
    }
    if (combined.aborted || suspended) throw new Rejected('Suivi GPS indisponible')
    const now = Date.now()
    if (!traces.length) traces.push({ source:'SYSTEM', checks:[{ code:'VEHICLE_NO_CANDIDATE' }] })
    const vehicles = history.update(points,now,(vehicle,code,details) => {
      if (vehicle.markerId) byMarker.get(vehicle.markerId)?.(code, details)
    })
    const onlinePaths = vehicles.map(vehicle => mappedRoutes.get(vehicle.vehicleId))
    const onlineApproach = onlinePaths.length && onlinePaths.every(path => path !== undefined)
      ? commonApproach(onlinePaths.filter(path => path !== undefined)) : []
    return Object.assign(vehicles, {
      vehicleDiagnostic: diagnostic(),
      lineStops: onlineApproach.length > 1 ? onlineApproach : stops,
      courseRoutes: routes.filter(r => (r.passage.expiresAt ?? 0)>now && instant(r.passage.expectedAt)>now),
    })
  } catch (error) {
    controller.abort()
    sessions.delete(scope)
    throw error
  }
}
