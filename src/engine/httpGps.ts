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
  const route = runtime.lineById.get(passage.lineId)
  const matching = route?.patterns.filter(pattern =>
    pattern.headsign === raw.destination && pattern.stopIds.length > refs.length &&
    refs.every((ref, i) => pattern.stopIds[pattern.stopIds.length-refs.length+i] === ref)) ?? []
  if (!matching.length || matching.some(pattern => pattern.directionId !== passage.directionId)) return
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
  if (matching.some(pattern => pattern.stopIds[pattern.stopIds.length-refs.length-1] !== previous.stopId)) return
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

export async function pollStopGps(runtime: CatalogRuntime, stops: LineStop[], passages: RealtimePassage[], scope: object, signal?: AbortSignal) {
  if (suspended || signal?.aborted || stops.length < 2) return []
  const session = sessions.get(scope)
  const history = session?.runtime === runtime ? session.history : new DeclaredGps()
  sessions.set(scope,{runtime,history})
  const rows = passages.filter(p=>p.sourceType==='BOARD' && p.sourceJourney &&
    (p.expiresAt ?? 0)>Date.now())
  const queue = rows.filter(p=>rows.filter(r=>r.sourceJourney?.marker===p.sourceJourney?.marker).length===1)
  const points: NonNullable<ReturnType<typeof observation>>[] = []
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
        if (!object(d) || !object(d.position) || d.position.type !== 'GPS' ||
            !fresh(windowOf(d.position.recordedAt),Date.now(),budget)) continue
        const path = await http.get(endpoint+'/paths',key,5000,combined)
        const point = observation(runtime,stops,row,d,path,Date.now())
        if (point) points.push(point)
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
    return history.update(points,Date.now())
  } catch (error) {
    controller.abort()
    sessions.delete(scope)
    throw error
  }
}
