import { id, finite, object, text, Requests, Rejected } from './acquisition'
import { DeclaredGps } from './devGps'
import { fresh, windowOf, instant, project, diagnosticPath, type XY } from './motion'
import { permitted } from './forecasts'
import { dateKey } from './schedule'
import type { CatalogRuntime } from '../services/api/catalogRuntime'
import type { LineStop, RealtimePassage, VehiclePosition } from '../domain/types'

const http = new Requests(import.meta.env.PROD ? '/api/bus-tracker' : 'https://bus-tracker.fr/api')
const budget = 60000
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

// Narrow the GTFS variants using the actual course's remaining stop sequence.
// A common prefix before the selected stop is not assumed to be the actual course.
function courseApproaches(runtime: CatalogRuntime, passage: RealtimePassage, raw: unknown, now: number): LineStop[][] {
  const src = passage.sourceJourney
  if (!src || !passage.directionId || !object(raw) || raw.id !== src.marker ||
      raw.networkId !== src.networkId || raw.lineId !== src.lineId ||
      (raw.networkRef !== undefined && raw.networkRef !== src.networkRef) ||
      !text(raw.journeyRef) || !text(raw.pathRef) || !text(raw.serviceDate) ||
      raw.serviceDate.replaceAll('-', '') !== dateKey(now) ||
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
  if (!object(call) || !permitted(call, 'departure') ||
      !(instant(call.expectedTime) > now) ||
      (passage.plannedAt && instant(call.aimedTime) !== instant(passage.plannedAt))) return []
  const patterns = runtime.lineById.get(passage.lineId)?.patterns.filter(p =>
    p.headsign === raw.destination && p.stopIds.length >= refs.length &&
    refs.every((ref, i) => p.stopIds[p.stopIds.length-refs.length+i] === ref)) ?? []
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

function observation(runtime: CatalogRuntime, stops: LineStop[], passage: RealtimePassage, raw: unknown, pathValue: unknown, now: number) {
  const src = passage.sourceJourney
  if (!src || !passage.directionId || !object(raw) || raw.id !== src.marker || raw.networkId !== src.networkId ||
      raw.lineId !== src.lineId || (raw.networkRef !== undefined && raw.networkRef !== src.networkRef) ||
      !object(raw.vehicle) || !id(raw.vehicle.id) || raw.hasRealVehicle === false ||
      !text(raw.journeyRef) || !text(raw.pathRef) || !text(raw.serviceDate) ||
      raw.serviceDate.replaceAll('-', '') !== dateKey(now) ||
      !['INBOUND','OUTBOUND'].includes(String(raw.direction)) ||
      raw.destination !== passage.destination || raw.cancelled || raw.alertConflict ||
      raw.partial || raw.delta || !Array.isArray(raw.calls) || !raw.calls.length || !object(raw.position)) return
  const p = raw.position
  const window = windowOf(p.recordedAt)
  if (p.type !== 'GPS' || p.atStop !== false || !fresh(window, now, budget) || !window ||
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
  if (!object(targetCall) || !permitted(targetCall, 'departure')) return
  const expected = instant(targetCall.expectedTime)
  if (!(expected > now)) return
  const nextId = refs[0]!
  const next = stops.findIndex(s => s.stopId === nextId)
  if (next < 1 || stops.filter(s=>s.stopId === nextId).length !== 1) return
  const previous = stops[next-1]!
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
    if (!hits.length || hits.at(-1)!.s-hits[0]!.s>40) return undefined
    return hits.reduce((a,b)=>a.distance<=b.distance?a:b).s
  }
  function stopDistance(stopId: string) {
    const stop = runtime.stopById.get(stopId)
    return finite(stop?.lon) && finite(stop?.lat) ? along([stop.lon,stop.lat],45) : undefined
  }
  const s = along(pos,25), a = stopDistance(previous.stopId), b = stopDistance(nextId), end = stopDistance(target)
  if (s === undefined || a === undefined || b === undefined || end === undefined ||
      !(a < s && s < b && b <= end)) return
  // The actual path must also support the chosen upstream sequence, in order.
  let last = -Infinity
  for (const stop of stops) {
    const at = stopDistance(stop.stopId)
    if (at === undefined || at <= last) return
    last = at
  }
  // A measured position is not a prediction of when the vehicle crosses the stop.
  // Recheck remaining calls and geometry on each poll; never extrapolate.
  const expiresAt = Math.min(window[0]+budget, expected, passage.expiresAt ?? 0)
  if (!(expiresAt > now)) return
  const trip = raw.journeyRef
  const vehicle: VehiclePosition = { vehicleId: String(raw.vehicle.id), markerId: src.marker,
    lineId: passage.lineId, directionId: passage.directionId, timestamp: new Date(window[0]).toISOString(),
    expiresAt, stopIdPrevious: previous.stopId, stopIdNext: nextId, progressBetweenStops: (s-a)/(b-a) }
  return { vehicle, episode: JSON.stringify([src.networkId,src.lineId,src.marker,trip,raw.serviceDate,raw.direction,raw.pathRef,target]),
    window, s, lat:p.latitude, lon:p.longitude, trip }
}

export async function pollStopGps(runtime: CatalogRuntime, stops: LineStop[], passages: RealtimePassage[], scope: object, signal?: AbortSignal): Promise<VehiclePosition[] & {lineStops?: LineStop[]}> {
  if (suspended || signal?.aborted) return []
  const session = sessions.get(scope)
  const history = session?.runtime === runtime ? session.history : new DeclaredGps()
  sessions.set(scope,{runtime,history})
  const rows = passages.filter(p=>p.sourceType==='BOARD' && p.sourceJourney &&
    (p.expiresAt ?? 0)>Date.now())
  const queue = rows.filter(p=>rows.filter(r=>r.sourceJourney?.marker===p.sourceJourney?.marker).length===1)
  const points: NonNullable<ReturnType<typeof observation>>[] = []
  const routes: { stops: LineStop[]; expectedAt: number; expiresAt: number }[] = []
  const controller = new AbortController()
  const combined = signal ? AbortSignal.any([signal,controller.signal]) : controller.signal
  async function read() {
    while (queue.length && !combined.aborted && !suspended) {
      const row = queue.shift()!
      const src = row.sourceJourney!
      const endpoint = 'vehicle-journeys/'+encodeURIComponent(src.marker)
      const key = String(src.networkId)
      try {
        const d = await http.get(endpoint,key,5000,combined)
        const candidates = courseApproaches(runtime,row,d,Date.now())
        if (!candidates.length) continue
        let actual = commonApproach(candidates)
        if (object(d) && object(d.position) && d.position.type === 'GPS' &&
            fresh(windowOf(d.position.recordedAt),Date.now(),budget)) {
          const path = await http.get(endpoint+'/paths',key,5000,combined)
          const now = Date.now()
          const checked = candidates.flatMap(stops => {
            const point = observation(runtime,stops,row,d,path,now)
            return point ? [{stops,point}] : []
          })
          if (checked.length) {
            actual = commonApproach(checked.map(c => c.stops))
            // A single common segment must be demonstrated even if several
            // upstream variants remain possible.
            const point = observation(runtime,actual,row,d,path,now)
            if (point) points.push(point)
          }
        }
        if (actual.length > 1) routes.push({stops:actual,
          expectedAt:instant(row.expectedAt),expiresAt:row.expiresAt ?? 0})
      } catch (error) {
        if (error instanceof Error && /^(HTTP_(401|403|429)|SUSPENDED)$/.test(error.message)) {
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
    if (combined.aborted || suspended) throw new Rejected('Suivi GPS indisponible')
    const now = Date.now()
    const route = routes.filter(r => r.expiresAt > now && r.expectedAt > now)
      .sort((a,b) => a.expectedAt-b.expectedAt)[0]
    return Object.assign(history.update(points,now), {
      lineStops: route?.stops ?? stops,
    })
  } catch (error) {
    controller.abort()
    sessions.delete(scope)
    throw error
  }
}
