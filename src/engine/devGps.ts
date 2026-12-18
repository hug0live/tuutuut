import { trackerApi, finite, object, text, Rejected, Requests, type Candidate } from './acquisition'
import { Feed, type Binding } from './bindings'
import { permitted } from './forecasts'
import { positionBudget, positionTimeBase, fresh, instant, project, windowOf, type XY } from './motion'
import { active, buildDateFromSeconds, dateKey, invalidTrips, serviceDayBase } from './schedule'
import type { CatalogRuntime } from '../services/api/catalogRuntime'
import type { ReportVehicleCheck } from '../domain/vehicleDiagnostic'
import type { LineStop, VehiclePosition } from '../domain/types'
import archive from './tbmGps.json'

type Shape = { points: number[][]; stops: (string | number)[][] }
const shapes: Record<string, Shape> = archive.shapes
const trips: Record<string, string> = archive.trips
const api = trackerApi
const feed = new Feed(api)
const details = new Requests(api)
const budget = 60000
export const confirmationBudget = 120000
const radius = 15
const margin = 30
const maxSpeed = 25

// Only inside the existing stop uncertainty margin, require another fix
// within the same six-second window used for a platform observation.
export function positionDeadline(recorded: number, remaining: number) {
  return recorded + (remaining <= margin ? 6000 : budget)
}

// Only the physical stop sequence common to every possible approach can be drawn.
export function approach(
  runtime: CatalogRuntime,
  route: string,
  direction: string,
  anchor: string,
): LineStop[] {
  const members = runtime.logicalStopMemberIdsById.get(anchor) ?? [anchor]
  const paths: string[][] = []
  for (const p of runtime.lineById.get(route)?.patterns ?? []) {
    if (p.directionId !== direction) continue
    const hits = p.stopIds.flatMap((id, i) => (members.includes(id) ? [i] : []))
    if (hits.length > 1) return []
    if (hits.length) paths.push(p.stopIds.slice(0, hits[0]! + 1).reverse())
  }
  const common: string[] = []
  for (const id of paths[0] ?? []) {
    if (!paths.every((path) => path[common.length] === id)) break
    if (common.includes(id) || !runtime.stopById.has(id)) return []
    common.push(id)
  }
  return common.reverse().map((stopId, i) => ({
    stopId,
    stopName: runtime.stopById.get(stopId)!.name,
    sequence: i + 1,
    distanceFromStart: i,
  }))
}

function locate(shape: Shape, lat: number, lon: number) {
  const scale = 111320 * Math.cos((lat * Math.PI) / 180)
  const path = shape.points.map((p): XY => [(p[1]! - lon) * scale, (p[0]! - lat) * 111132])
  const hits = project(path, 0, 0, radius).map((h) => {
    const start = shape.points[h.index]![2]!
    return { distance: h.distance, s: start + h.progress * (shape.points[h.index + 1]![2]! - start) }
  })
  // Adjacent segments near a vertex are acceptable only in one short interval.
  if (!hits.length || hits.at(-1)!.s - hits[0]!.s > margin) return
  return hits.reduce((a, b) => (a.distance <= b.distance ? a : b)).s
}

export function observation(
  runtime: CatalogRuntime,
  link: Binding,
  direction: string,
  stops: LineStop[],
  row: Candidate,
  d: unknown,
  now: number,
  receivedAt = now,
) {
  const t = runtime.theoreticalTimetables
  if (
    !t?.events ||
    runtime.archiveSha256 !== archive.revision ||
    link.revision !== archive.revision ||
    link.networkId !== 4 ||
    link.lineId !== 42 ||
    link.route !== '59' ||
    !object(d) ||
    d.networkId !== link.networkId ||
    d.lineId !== link.lineId ||
    row.networkId !== d.networkId ||
    row.lineId !== d.lineId ||
    d.id !== row.marker ||
    !object(d.vehicle) ||
    d.vehicle.id !== Number(row.vehicleId) ||
    d.vehicle.type !== link.mode ||
    !text(d.serviceDate) ||
    !serviceDayBase(d.serviceDate,now) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(d.serviceDate) ||
    !text(d.journeyRef) ||
    !text(d.destination) ||
    d.direction !== (direction === '0' ? 'OUTBOUND' : direction === '1' ? 'INBOUND' : '') ||
    !['0', '1'].includes(direction) ||
    !Array.isArray(d.calls) ||
    !d.calls.length ||
    d.cancelled ||
    d.alertConflict ||
    d.partial ||
    d.delta ||
    !object(d.position)
  )
    return
  const p = d.position
  const window = windowOf(p.recordedAt)
  if (
    p.type !== 'GPS' ||
    p.atStop !== false ||
    !window ||
    !fresh(window, now, budget, receivedAt) ||
    !finite(p.latitude) ||
    !finite(p.longitude) ||
    Math.abs(p.latitude) > 90 ||
    Math.abs(p.longitude) > 180
  )
    return

  // Check the whole remaining visit sequence, dated service and shape independently of the ID.
  const trip = d.journeyRef.slice('TBM:ServiceJourney:'.length)
  const shapeId = trips[trip]
  if (
    !shapeId ||
    d.journeyRef !== 'TBM:ServiceJourney:' + trip ||
    d.pathRef !== 'TBM:RoutePath:bordeaux:' + shapeId ||
    invalidTrips(t).has(trip)
  )
    return
  const shape = shapes[shapeId]!
  const target = stops.at(-1)?.stopId
  const index = shape.stops.findIndex((s) => s[1] === target)
  const start = index + 1 - stops.length
  if (
    stops.length < 2 ||
    start < 0 ||
    shape.stops.filter((s) => s[1] === target).length !== 1 ||
    !stops.every((stop, i) => stop.stopId === shape.stops[start + i]![1]) ||
    !runtime.lineById
      .get(link.route)
      ?.patterns.some(
        (pattern) =>
          pattern.directionId === direction &&
          pattern.headsign === d.destination &&
          pattern.stopIds.length === shape.stops.length &&
          pattern.stopIds.every((id, i) => shape.stops[i]![1] === id),
      )
  )
    return
  const base = serviceDayBase(d.serviceDate,now)!
  let expected = 0
  for (const [i, call] of d.calls.entries()) {
    const stop = shape.stops[shape.stops.length - d.calls.length + i]
    if (
      !stop ||
      !object(call) ||
      call.stopOrder !== stop[0] ||
      call.stopRef !== 'TBM:StopPoint:' + stop[1] ||
      !finite(call.distanceTraveled) ||
      Math.abs(call.distanceTraveled - Number(stop[2])) > 1 ||
      call.callStatus !== 'SCHEDULED' ||
      call.cancelled ||
      call.alertConflict
    )
      return
    const events = t.events[[link.route, direction, stop[1]].join('|')]?.filter(
      (e) => e[1] === trip && e[2] === stop[0],
    )
    if (events?.length !== 1) return
    const [service, , , dep, arr] = events[0]!
    const seconds = dep ?? arr
    if (
      seconds === null ||
      !active(t, service, dateKey(+base)) ||
      +buildDateFromSeconds(base, seconds) !== instant(call.aimedTime)
    )
      return
    if (stop[1] === target) {
      if (dep === null || !Array.isArray(call.flags) || !permitted(call, 'departure')) return
      expected = instant(call.expectedTime)
    }
  }
  if (!(expected > now)) return
  const s = locate(shape, p.latitude, p.longitude)
  if (s === undefined) return
  const distances = shape.stops.slice(start, index + 1).map((stop) => Number(stop[2]))
  const next = distances.findIndex((x) => x > s)
  if (
    next < 1 ||
    d.calls[0].stopOrder !== start + next + 1 ||
    distances[next]! - s <= margin ||
    s - distances[next - 1]! <= margin
  )
    return
  // Keep the measured position until its freshness or service evidence expires.
  // maxSpeed remains a coherence check between actual observations, not a TTL.
  const expiresAt = Math.min(positionDeadline(positionTimeBase(window[0], now, receivedAt), distances.at(-1)! - s), expected, link.until)
  if (expiresAt <= now) return
  const vehicle: VehiclePosition = {
    vehicleId: row.vehicleId,
    markerId: row.marker,
    lineId: link.route,
    directionId: direction,
    timestamp: new Date(window[0]).toISOString(),
    expiresAt,
    stopIdPrevious: stops[next - 1]!.stopId,
    stopIdNext: stops[next]!.stopId,
    progressBetweenStops: (s - distances[next - 1]!) / (distances[next]! - distances[next - 1]!),
  }
  const episode = JSON.stringify([row.ref, row.marker, trip, d.serviceDate, shapeId, direction, target])
  return { vehicle, episode, window, receivedAt, s, lat: p.latitude, lon: p.longitude, trip }
}

type Point = NonNullable<ReturnType<typeof observation>>
type MovementIssue = { code: string; details: Record<string, unknown> }

export class DeclaredGps {
  private previousGps = new Map<string, Point>()
  private latest = new Map<string, { point: Point; movementIssue?: MovementIssue }>()
  update(points: Point[], now: number,
    report?: (vehicle: VehiclePosition, ...check: Parameters<ReportVehicleCheck>) => void) {
    const visible: VehiclePosition[] = []
    // Keep the last valid GPS fix for movement checks across missed polls.
    // Only the current batch can produce a visible position.
    for (const [id, point] of this.previousGps) {
      if (!fresh(point.window, now, confirmationBudget, point.receivedAt)) this.previousGps.delete(id)
    }
    // Retain the original receipt and any movement rejection across repeats.
    for (const [id, { point, movementIssue }] of this.latest) {
      const budget = point.vehicle.positionType === 'COMPUTED' && !movementIssue
        ? positionBudget('COMPUTED') : confirmationBudget
      if (!fresh(point.window, now, budget)) this.latest.delete(id)
    }
    for (const observed of points) {
      const point = { ...observed, vehicle: { ...observed.vehicle } }
      const { vehicle, window, episode, lat, lon, s } = point
      const id = vehicle.vehicleId
      if (!fresh(window, now, positionBudget(vehicle.positionType), point.receivedAt)) {
        report?.(vehicle, 'POSITION_STALE_OR_FUTURE_AT_CONFIRMATION', { window, now })
        continue
      }
      if (now >= vehicle.expiresAt!) {
        report?.(vehicle, 'POSITION_DEADLINE', { expiresAt: vehicle.expiresAt, now })
        continue
      }
      if (points.some(q => q !== observed && (q.trip === point.trip || q.vehicle.vehicleId === id || q.vehicle.markerId === vehicle.markerId))) {
        report?.(vehicle, 'POSITION_DUPLICATE_IDENTITY')
        continue
      }
      const originalExpiry = vehicle.expiresAt!
      const currentReceipt = point.receivedAt
      const last = this.latest.get(id)
      const latest = last?.point
      const sameEpisode = latest?.episode === episode
      const duplicate = sameEpisode && window[0] === latest.window[0] && window[1] === latest.window[1]
      if (sameEpisode && !duplicate && window[0] <= latest.window[1]) {
        report?.(vehicle, 'POSITION_OUT_OF_ORDER', { previousWindow: latest.window, window })
        continue
      }
      if (duplicate) {
        if (latest.lat !== lat || latest.lon !== lon) {
          report?.(vehicle, 'POSITION_SAME_TIME_DIFFERENT_COORDINATES', { window })
          continue
        }
        point.receivedAt = Math.min(point.receivedAt, latest.receivedAt)
        if (latest.vehicle.positionType === vehicle.positionType) {
          vehicle.expiresAt = Math.min(originalExpiry, latest.vehicle.expiresAt!)
        } else {
          const delta = positionTimeBase(window[0], now, point.receivedAt)
            - positionTimeBase(window[0], now, currentReceipt)
          vehicle.expiresAt = originalExpiry + delta
        }
        if (vehicle.expiresAt <= now) {
          report?.(vehicle, 'POSITION_REPEAT_EXPIRED', { expiresAt: vehicle.expiresAt, now })
          continue
        }
      }
      if (vehicle.positionType === 'COMPUTED') {
        const movementIssue = duplicate ? last?.movementIssue : undefined
        this.latest.set(id, movementIssue ? { point, movementIssue } : { point })
        visible.push(vehicle)
        report?.(vehicle, 'POSITION_ACCEPTED')
        continue
      }
      if (duplicate && last?.movementIssue) {
        report?.(vehicle, last.movementIssue.code, last.movementIssue.details)
        continue
      }
      const prev = this.previousGps.get(id)
      if (prev?.episode === episode) {
        if (window[0] === prev.window[0] && window[1] === prev.window[1]) {
          if (prev.lat !== lat || prev.lon !== lon) {
            report?.(vehicle, 'POSITION_SAME_TIME_DIFFERENT_COORDINATES', { window })
            continue
          }
          vehicle.expiresAt = Math.min(vehicle.expiresAt!, prev.vehicle.expiresAt!)
          if (vehicle.expiresAt <= now) {
            report?.(vehicle, 'POSITION_REPEAT_EXPIRED', { expiresAt: vehicle.expiresAt, now })
            continue
          }
          report?.(vehicle, 'GPS_REPEATED_FIX', { window })
        } else {
          const elapsed = window[0] - prev.window[1]
          const distance = Math.hypot(
            (lat - prev.lat) * 111132,
            (lon - prev.lon) * 111320 * Math.cos((lat * Math.PI) / 180),
          )
          const advanceM = s - prev.s
          const limitM = (maxSpeed * elapsed) / 1000 + 2 * radius
          if (elapsed <= 0 || advanceM < 0 || Math.max(distance, advanceM) > limitM) {
            const code = elapsed <= 0 ? 'GPS_CONFIRMATION_ORDER'
              : advanceM < 0 ? 'GPS_CONFIRMATION_BACKWARD' : 'GPS_CONFIRMATION_SPEED'
            const details = { elapsedMs: elapsed, advanceM, distanceM: distance, limitM, previousWindow: prev.window, window }
            this.latest.set(id, { point, movementIssue: { code, details } })
            report?.(vehicle, code, details)
            continue
          }
          report?.(vehicle, 'GPS_MOVEMENT_CONFIRMED', { window, previousWindow: prev.window })
        }
      } else {
        report?.(vehicle, 'GPS_INITIAL_FIX', { window, budgetMs: confirmationBudget })
      }
      this.latest.set(id, { point })
      this.previousGps.set(id, point)
      visible.push(vehicle)
      report?.(vehicle, 'POSITION_ACCEPTED')
    }
    return visible
  }
}

const sessions = new WeakMap<object, { runtime: CatalogRuntime; history: DeclaredGps }>()
let suspended = false
export async function poll(
  runtime: CatalogRuntime,
  link: Binding,
  direction: string,
  stops: LineStop[],
  scope: object,
  signal?: AbortSignal,
) {
  if (
    !(import.meta.env.DEV || (import.meta.env.PROD && import.meta.env.VITE_BT_PROD_GPS === true)) ||
    suspended || runtime.archiveSha256 !== link.revision || stops.length < 2
  )
    throw new Rejected('Suivi GPS indisponible')
  const session = sessions.get(scope)
  const history = session?.runtime === runtime ? session.history : new DeclaredGps()
  sessions.set(scope, { runtime, history })
  const controller = new AbortController()
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
  try {
    const { candidates } = await feed.list(link, requestSignal)
    const points: Point[] = []
    // Two simultaneous reads at most. A denial stops the queue.
    const queue = [...candidates]
    async function read() {
      while (queue.length && !suspended && !requestSignal.aborted) {
        const row = queue.shift()!
        if (!/^TBM::VehicleTracking:[a-zA-Z0-9_-]+$/.test(row.marker)) continue
        const d = await details.get('vehicle-journeys/' + row.marker, link.revision, 5000, requestSignal)
        const at = Date.now()
        const receipt = Date.parse(details.receivedAt(d) ?? '')
        const point = observation(runtime, link, direction, stops, row, d, at,
          Number.isFinite(receipt) ? Math.min(at, receipt) : at)
        if (point) points.push(point)
      }
    }
    await Promise.all([read(), read()])
    if (signal?.aborted || suspended || Date.now() >= link.until) throw new Rejected('STALE')
    return history.update(points, Date.now())
  } catch (e) {
    controller.abort()
    sessions.delete(scope)
    if (e instanceof Error && /^HTTP_(401|403)$/.test(e.message)) suspended = true
    throw e
  }
}
