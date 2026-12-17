import { addScheduledApproaches } from './scheduledApproach'
import { reconcilePassages } from '../domain/reconcilePassages'
import { transitMode } from './bindings'
import { id, finite, object, text, Rejected, type Candidate } from './acquisition'
import { DeclaredGps, confirmationBudget, positionDeadline } from './devGps'
import { positionBudget, positionTimeBase, fresh, windowOf, instant, project, diagnosticPath, type XY } from './motion'
import { permitted } from './forecasts'
import { active, buildDateFromSeconds, dateKey, invalidTrips, serviceDayBase } from './schedule'
import type { CatalogRuntime } from '../services/api/catalogRuntime'
import type { LineStop, RealtimePassage, VehiclePosition } from '../domain/types'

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
function courseApproaches(runtime: CatalogRuntime, passage: RealtimePassage, raw: unknown, now: number): LineStop[][] {
  const src = passage.sourceJourney
  if (!src || !passage.directionId || !object(raw) || raw.id !== src.marker ||
      raw.networkId !== src.networkId || raw.lineId !== src.lineId ||
      (raw.networkRef !== undefined && raw.networkRef !== src.networkRef) ||
      !text(raw.journeyRef) || !text(raw.pathRef) || !text(raw.serviceDate) ||
      !serviceDayBase(raw.serviceDate,now) ||
      !['INBOUND','OUTBOUND'].includes(String(raw.direction)) ||
      raw.destination !== passage.destination || raw.cancelled || raw.alertConflict ||
      raw.partial || raw.delta || !Array.isArray(raw.calls) || !raw.calls.length) return []
  const prefix = src.networkRef + ':StopPoint:'
  if (!src.stopRef.startsWith(prefix)) return []
  const target = src.stopRef.slice(prefix.length)
  const refs: string[] = []
  let previousOrder = -1, previousTime = -Infinity
  for (const c of raw.calls) {
    if (!object(c) || !text(c.stopRef) || !c.stopRef.startsWith(prefix) ||
        !finite(c.stopOrder) || !Number.isSafeInteger(c.stopOrder) || c.stopOrder <= previousOrder ||
        c.callStatus !== 'SCHEDULED' || c.cancelled || c.alertConflict) return []
    const time = instant(c.expectedTime ?? c.aimedTime)
    if (!Number.isFinite(time) || time < previousTime) return []
    previousOrder = c.stopOrder
    previousTime = time
    refs.push(c.stopRef.slice(prefix.length))
  }
  if (refs.filter(r => r === target).length !== 1) return []
  const call = raw.calls[refs.indexOf(target)]
  if (!object(call) || !permitted(call, 'departure') || !serviceMatches(runtime,passage,raw,call,now) ||
      !(instant(call.expectedTime) > now) ||
      (passage.plannedAt && instant(call.aimedTime) !== instant(passage.plannedAt))) return []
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
  if (!patterns.length || patterns.some(p => p.directionId !== passage.directionId)) return []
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

function observation(runtime: CatalogRuntime, stops: LineStop[], passage: RealtimePassage, raw: unknown, pathValue: unknown, now: number, receivedAt: number) {
  const src = passage.sourceJourney
  if (!src || !passage.directionId || !object(raw) || raw.id !== src.marker || raw.networkId !== src.networkId ||
      raw.lineId !== src.lineId || (raw.networkRef !== undefined && raw.networkRef !== src.networkRef) ||
      !object(raw.vehicle) || !id(raw.vehicle.id) || raw.hasRealVehicle === false ||
      !text(raw.journeyRef) || !text(raw.pathRef) || !text(raw.serviceDate) ||
      !serviceDayBase(raw.serviceDate,now) ||
      !['INBOUND','OUTBOUND'].includes(String(raw.direction)) ||
      raw.destination !== passage.destination || raw.cancelled || raw.alertConflict ||
      raw.partial || raw.delta || !Array.isArray(raw.calls) || !raw.calls.length || !object(raw.position)) return
  const p = raw.position
  const window = windowOf(p.recordedAt)
  const budget = positionBudget(p.type)
  if ((p.type !== 'GPS' && p.type !== 'COMPUTED') || p.atStop !== false || !fresh(window, now, budget, receivedAt) || !window ||
      !finite(p.latitude) || !finite(p.longitude) || Math.abs(p.latitude)>90 || Math.abs(p.longitude)>180) return
  const calls = raw.calls
  const refs: string[] = []
  let previousOrder = -1, previousTime = -Infinity
  const prefix = src.networkRef + ':StopPoint:'
  for (const c of calls) {
    if (!object(c) || !text(c.stopRef) || !c.stopRef.startsWith(prefix) ||
        !finite(c.stopOrder) || !Number.isSafeInteger(c.stopOrder) || c.stopOrder <= previousOrder ||
        c.callStatus !== 'SCHEDULED' || c.cancelled || c.alertConflict) return
    const time = instant(c.expectedTime ?? c.aimedTime)
    if (!Number.isFinite(time) || time < previousTime) return
    previousOrder = c.stopOrder
    previousTime = time
    refs.push(c.stopRef.slice(prefix.length))
  }
  const target = stops.at(-1)?.stopId
  if (!target || src.stopRef !== prefix + target || refs.filter(r => r === target).length !== 1) return
  const targetCall = calls[refs.indexOf(target)]
  if (!object(targetCall) || !permitted(targetCall, 'departure') || !serviceMatches(runtime,passage,raw,targetCall,now)) return
  const expected = instant(targetCall.expectedTime)
  if (!(expected > now)) return
  let nextId = refs[0]!
  let next = stops.findIndex(s => s.stopId === nextId)
  if (next < 1 || stops.filter(s=>s.stopId === nextId).length !== 1) return
  let previous = stops[next-1]!
  const path = coordinates(pathValue)
  if (path.length < 2) return
  const pos: XY = [p.longitude,p.latitude]
  // Use one metric frame for every projection, so curvilinear distances are comparable.
  const scale = 111320 * Math.cos(pos[1]*Math.PI/180)
  const metric = (q: XY): XY => [(q[0]-pos[0])*scale,(q[1]-pos[1])*111132]
  const shape = path.map(metric)
  function along(q: XY, radius: number) {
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
    if (minima.at(-1)!.s-minima[0]!.s>40) return undefined
    return minima.reduce((a,b)=>a.distance<=b.distance?a:b).s
  }
  function stopDistance(stopId: string) {
    const stop = runtime.stopById.get(stopId)
    return finite(stop?.lon) && finite(stop?.lat) ? along([stop.lon,stop.lat],45) : undefined
  }
  const s = along(pos,25), end = stopDistance(target)
  let a = stopDistance(previous.stopId), b = stopDistance(nextId)
  // The list of upcoming calls can advance before BT renews its fix.
  // Walk only the ordered, uniquely projected approach to the selected stop.
  if (s === undefined || a === undefined || b === undefined || a >= b) return
  while (s < a && next > 1) {
    next--
    nextId = previous.stopId
    previous = stops[next-1]!
    b = a
    a = stopDistance(previous.stopId)
    if (a === undefined || a >= b) return
  }
  if (end === undefined ||
      !(a < s && s < b && b <= end)) return
  // Only the occupied segment and remaining approach need to lie on the
  // published shape. Already passed stops may have different platform geometry.
  let last = -Infinity
  for (const stop of stops.slice(next-1)) {
    const at = stopDistance(stop.stopId)
    if (at === undefined || at <= last) return
    last = at
  }
  // A measured position is not a prediction of when the vehicle crosses the stop.
  // Recheck remaining calls and geometry on each poll; never extrapolate.
  const base = positionTimeBase(window[0], now, receivedAt)
  const expiresAt = Math.min(base+budget, positionDeadline(base,end-s), expected, passage.expiresAt ?? 0)
  if (!(expiresAt > now)) return
  const trip = raw.journeyRef
  const vehicle: VehiclePosition = { positionType: p.type, vehicleId: String(raw.vehicle.id), markerId: src.marker,
    lineId: passage.lineId, directionId: passage.directionId, timestamp: new Date(window[0]).toISOString(),
    expiresAt, stopIdPrevious: previous.stopId, stopIdNext: nextId, progressBetweenStops: (s-a)/(b-a) }
  return { vehicle, episode: JSON.stringify([src.networkId,src.lineId,src.marker,trip,raw.serviceDate,raw.direction,raw.pathRef,target]),
    window, receivedAt, s, lat:p.latitude, lon:p.longitude, trip }
}

export async function pollStopGps(runtime: CatalogRuntime, stops: LineStop[], passages: RealtimePassage[], scope: object, signal?: AbortSignal, watch?: TrackedStop): Promise<VehiclePosition[] & {lineStops?: LineStop[]; courseRoutes?: {passage: RealtimePassage; stops: LineStop[]}[]}> {
  if (suspended || signal?.aborted) return []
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
  const unchanged = new Map<string, number>()
  const points: NonNullable<ReturnType<typeof observation>>[] = []
  const routes: { passage: RealtimePassage; stops: LineStop[] }[] = []
  const mappedRoutes = new Map<string, LineStop[]>()
  const controller = new AbortController()
  const combined = signal ? AbortSignal.any([signal,controller.signal]) : controller.signal
  // A slow or unavailable list must not delay the board-linked detail reads.
  const discovery = watch ? onlineLine(runtime, watch, combined).catch(() => undefined) : undefined
  let online: Awaited<ReturnType<typeof onlineLine>>
  const work = [...queue]
  async function read() {
    while (work.length && !combined.aborted && !suspended) {
      const [marker, { board, candidate, networkId }] = work.shift()!
      const endpoint = 'vehicle-journeys/' + encodeURIComponent(marker)
      const key = String(networkId)
      try {
        const d = await http.get(endpoint,key,5000,combined)
        const at = Date.now()
        const row = board ?? (online && candidate ? watchedCall(online, candidate, d, at) : undefined)
        if (!row) continue
        const receipt = Date.parse(http.receivedAt(d) ?? '')
        const receivedAt = Number.isFinite(receipt) ? Math.min(at, receipt) : at
        const candidates = courseApproaches(runtime,row,d,at)
        if (!candidates.length) continue
        let actual = commonApproach(candidates)
        const pos = object(d) && object(d.position) ? d.position : undefined
        const window = windowOf(pos?.recordedAt)
        if (pos && (pos.type === 'GPS' || pos.type === 'COMPUTED') &&
            fresh(window,at,positionBudget(pos.type),receivedAt)) {
          const path = await http.get(endpoint+'/paths',key,5000,combined)
          const now = Date.now()
          const checked = candidates.flatMap(stops => {
            const point = observation(runtime,stops,row,d,path,now,receivedAt)
            return point ? [{stops,point}] : []
          })
          if (checked.length) {
            actual = commonApproach(checked.map(c => c.stops))
            // A single common segment must be demonstrated even if several
            // upstream variants remain possible.
            const point = observation(runtime,actual,row,d,path,now,receivedAt)
            if (point) {
              points.push(point)
              if (!board) mappedRoutes.set(point.vehicle.vehicleId, actual)
            }
          }
        }
        if (window && pos?.type === 'GPS' && pos.atStop === false && fresh(window,at,confirmationBudget,receivedAt) &&
            !fresh(window,at,positionBudget(pos.type),receivedAt)) unchanged.set(marker, window[0])
        if (board && actual.length > 1) routes.push({passage:board,stops:actual})
      } catch (error) {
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
    const vehicles = history.update(points,now,unchanged)
    const onlinePaths = vehicles.map(vehicle => mappedRoutes.get(vehicle.vehicleId))
    const onlineApproach = onlinePaths.length && onlinePaths.every(path => path !== undefined)
      ? commonApproach(onlinePaths.filter(path => path !== undefined)) : []
    return Object.assign(vehicles, {
      lineStops: onlineApproach.length > 1 ? onlineApproach : stops,
      courseRoutes: routes.filter(r => (r.passage.expiresAt ?? 0)>now && instant(r.passage.expectedAt)>now),
    })
  } catch (error) {
    controller.abort()
    sessions.delete(scope)
    throw error
  }
}
