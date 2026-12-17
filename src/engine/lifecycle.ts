import { boardValidity, boardFutureToleranceMs } from './boardTiming'
import { finite, id, object, text, type Json } from './acquisition'
import { Tracks, windowOf, fresh, positionTimeBase, diagnosticPath, project, instant, type Limits, type XY } from './motion'
import { assess, type Evidence, type Corridor } from './verification'
import { departures, permitted, type Forecast } from './forecasts'
import { dateKey } from './schedule'

type Revision = {
  name: string
  from: string
  to: string
  digest: string
  stops: string[]
  modes: string[]
  lines: number[]
}
export class Registry {
  private revisions: Revision[] = []
  constructor(
    private requiredModes: string[],
    private bindings: number[],
  ) {}
  stage(value: Revision, expectedDigest: string) {
    if (
      !text(value.name) ||
      !/^\d{8}$/.test(value.from) ||
      !/^\d{8}$/.test(value.to) ||
      value.to < value.from ||
      !/^[a-f0-9]{64}$/.test(expectedDigest) ||
      value.digest !== expectedDigest ||
      !Array.isArray(value.stops) ||
      !value.stops.every(text) ||
      !this.requiredModes.every((m) => value.modes.includes(m)) ||
      !this.bindings.every((id) => value.lines.includes(id))
    )
      return false
    this.revisions.unshift({
      ...value,
      stops: [...value.stops],
      modes: [...value.modes],
      lines: [...value.lines],
    })
    return true
  }
  current(now: number) {
    const day = dateKey(now)
    return this.revisions.find((r) => r.from <= day && day <= r.to)
  }
}

export class Scope<T> {
  generation = 0
  revision = ''
  cache = new Map<number, T[]>()
  history = new Map<number, T[]>()
  begin(revision: string) {
    this.revision = revision
    this.cache.clear()
    this.history.clear()
    return ++this.generation
  }
  commit(token: number, revision: string, rows: T[]) {
    if (token !== this.generation || revision !== this.revision) return false
    this.cache.set(token, [...rows])
    this.history.set(token, [...rows])
    return true
  }
}

export class MapView {
  seq = -1
  readonly markers = new Set<string>()
  readonly ended = new Set<string>()
  update(seq: number, add: string[] = [], remove: string[] = [], replace = false) {
    if (replace && seq > this.seq) {
      this.markers.clear()
      this.seq = seq
    }
    if (seq !== this.seq || seq < 0) return
    for (const name of add) this.markers.add(name)
    for (const name of remove) this.markers.delete(name)
  }
  revoke(marker: string) {
    this.markers.delete(marker)
    this.ended.add(marker)
  }
}

// Les fiches brutes ne disposent d'aucune certification. Suivi diagnostique uniquement.
export class Details {
  private tracks: Tracks
  private episodes = new Map<number, string>()
  private path: XY[] = []
  private ref: unknown
  private origin: XY | undefined
  reset() {
    this.tracks.snapshots.clear()
    this.episodes.clear()
    this.path = []
    this.ref = undefined
    this.origin = undefined
  }
  constructor(
    private networkId: number,
    private limits: Limits,
  ) {
    this.tracks = new Tracks(limits)
  }
  pathUpdate(value: unknown) {
    this.path = diagnosticPath(value)
    this.ref = object(value) ? value.pathRef : undefined
    return this.path.length > 1
  }
  observe(data: Json, now: number) {
    const p = object(data.position) ? data.position : {}
    const vehicle = object(data.vehicle) ? data.vehicle.id : undefined
    const key = JSON.stringify([
      data.networkId,
      data.id,
      data.lineId,
      data.serviceDate,
      data.journeyRef,
      data.pathRef,
    ])
    const valid =
      data.networkId === this.networkId &&
      id(vehicle) &&
      text(data.id) &&
      id(data.lineId) &&
      text(data.journeyRef) &&
      text(data.serviceDate)
    const previous = valid ? this.episodes.get(vehicle) : undefined
    const changed = previous !== undefined && previous !== key
    if (valid) this.episodes.set(vehicle, key)
    const sourceTime = p.recordedAt
    const time = instant(sourceTime)
    const gps = p.type === 'GPS'
    const window = windowOf(sourceTime)
    const expiresAt = positionTimeBase(time, now) + this.limits.budgetMs
    let nearPath = false
    let observation
    if (
      valid &&
      window &&
      finite(p.longitude) &&
      finite(p.latitude) &&
      Math.abs(p.longitude) <= 180 &&
      Math.abs(p.latitude) <= 90
    ) {
      const lon = p.longitude,
        lat = p.latitude
      this.origin ??= [lon, lat]
      const [lon0, lat0] = this.origin
      const scale = 111320 * Math.cos((lat0 * Math.PI) / 180)
      const xy = (x: number, y: number): XY => [(x - lon0) * scale, (y - lat0) * 111132]
      const [x, y] = xy(lon, lat)
      const hits =
        this.ref === data.pathRef
          ? project(
              this.path.map(([a, b]) => xy(a, b)),
              x,
              y,
              this.limits.radius,
            )
          : []
      nearPath = hits.length > 0
      if (gps)
        observation = this.tracks.observe(String(vehicle), {
          episode: key,
          window,
          x,
          y,
          s: hits.length === 1 ? hits[0]!.s : null,
        })
    }
    const future = Array.isArray(data.calls)
      ? data.calls.filter((c) => object(c) && permitted(c, 'departure') && instant(c.expectedTime) > now)
          .length
      : 0
    return {
      vehicle,
      changed,
      lineId: data.lineId,
      nearPath,
      gps,
      sourceTime,
      expiresAt,
      expired: !fresh(window, now, this.limits.budgetMs),
      ageSeconds: Math.round((now - time) / 1000),
      observations: observation?.count ?? 0,
      suspended: !!observation?.conflict,
      inherited: previous === key ? Math.max(0, (observation?.count ?? 0) - 1) : 0,
      future,
    }
  }
}

export function linkPlatform(area: Json, ref: string, mode: string) {
  return (
    Array.isArray(area.stopPoints) &&
    area.stopPoints.filter((p) => object(p) && p.ref === ref && p.mode === mode).length === 1
  )
}
export function directionForPath(table: Map<string, string>, path: string) {
  return table.get(path)
}
export class LiveSession {
  readonly events = new Scope<Evidence>()
  readonly view = new MapView()
  readonly details: Details
  readonly tracks: Tracks
  readonly measurements = new Map<string, XY>()
  readonly episodes = new Map<number, string>()
  episodeCount = 0
  // A delta cannot arbitrate a conflicting assignment. Only a new snapshot can.
  private blockedMarkers = new Set<string>()
  private blockedVehicles = new Set<number>()
  private connected = false
  private synchronized = false
  private points = new Map<string, { expires: number; proof: Evidence }>()
  private board: Forecast[] = []
  private boardTime = -Infinity
  private boardReceivedAt?: number
  private lastNow = -Infinity
  constructor(readonly route: Corridor) {
    this.details = new Details(route.networkId, route.limits)
    this.tracks = new Tracks(route.limits)
  }
  connect(revision: string) {
    this.disconnect()
    this.connected = true
    return this.events.begin(revision)
  }
  disconnect(channel?: string) {
    if (!channel || channel === 'journey') {
      this.connected = false
      this.synchronized = false
      this.episodes.clear()
      this.blockedMarkers.clear()
      this.blockedVehicles.clear()
      this.details.reset()
      this.view.ended.clear()
      this.points.clear()
      this.tracks.snapshots.clear()
      this.events.cache.clear()
      this.events.history.clear()
      this.view.markers.clear()
      this.view.seq = -1
    }
    if (!channel || channel === 'board') {
      this.board = []
      this.boardTime = -Infinity
    }
  }
  revoke(marker: string) {
    this.view.revoke(marker)
    const proof = this.points.get(marker)?.proof
    this.points.delete(marker)
    if (proof) {
      this.tracks.snapshots.delete(proof.networkId + ':' + proof.vehicleId)
      this.episodes.delete(proof.vehicleId)
    }
    for (const store of [this.events.cache, this.events.history])
      for (const [gen, items] of store)
        store.set(
          gen,
          items.filter((r) => r.markerId !== marker),
        )
  }
  bounded(measurement: string, received: number, maximum: number) {
    if (!text(measurement) || !finite(maximum) || maximum < 0 || !finite(received)) return null
    const first = this.measurements.get(measurement)
    if (first) return first
    const interval: XY = [received - maximum, received]
    this.measurements.set(measurement, interval)
    return interval
  }
  accept(proof: Evidence, now: number) {
    const key = JSON.stringify([
      proof.markerId,
      proof.lineId,
      proof.journeyRef,
      proof.serviceDate,
      proof.pathRef,
    ])
    const previous = this.episodes.get(proof.vehicleId)
    if (previous !== key) {
      this.episodeCount++
      this.episodes.set(proof.vehicleId, key)
      for (const [marker, entry] of this.points)
        if (entry.proof.vehicleId === proof.vehicleId) this.points.delete(marker)
    }
    const decision = assess(proof, this.route, this.tracks, now)
    this.points.delete(proof.markerId)
    if (decision.admitted && decision.visibleUntil)
      this.points.set(proof.markerId, { proof, expires: decision.visibleUntil })
    return { ...decision, inherited: previous === key ? 1 : 0 }
  }
  receive(generation: number, revision: string, rows: Evidence[], now: number, full: boolean) {
    if (!this.connected || (!full && !this.synchronized)) return
    if (generation !== this.events.generation || revision !== this.events.revision) return
    if (full) {
      this.points.clear()
      this.synchronized = true
      this.blockedMarkers.clear()
      this.blockedVehicles.clear()
    } else {
      this.current(now)
      if (!this.connected) return
    }
    const uniqueRows = Array.from(new Map(rows.map((r) => [JSON.stringify(r), r])).values())
    const vehicles = new Set<number>(),
      markers = new Set<string>()
    const collisions = new Set<number>(),
      duplicateMarkers = new Set<string>()
    for (const row of uniqueRows) {
      if (vehicles.has(row.vehicleId)) collisions.add(row.vehicleId)
      if (markers.has(row.markerId)) duplicateMarkers.add(row.markerId)
      vehicles.add(row.vehicleId)
      markers.add(row.markerId)
    }
    const previous = [...this.points.values()].map(({ proof }) => proof)
    const quarantine = (p: Evidence) => {
      this.blockedMarkers.add(p.markerId)
      this.blockedVehicles.add(p.vehicleId)
    }
    for (const row of uniqueRows) {
      if (collisions.has(row.vehicleId) || duplicateMarkers.has(row.markerId)) quarantine(row)
      for (const old of previous) {
        if (row.markerId !== old.markerId && row.vehicleId !== old.vehicleId) continue
        if (row.markerId !== old.markerId || row.vehicleId !== old.vehicleId ||
            row.ref !== old.ref || row.journeyRef !== old.journeyRef ||
            row.serviceDate !== old.serviceDate || row.lineId !== old.lineId ||
            row.pathRef !== old.pathRef || row.direction !== old.direction) {
          quarantine(old)
          quarantine(row)
        }
      }
    }
    const blocked = (p: Evidence) =>
      this.blockedMarkers.has(p.markerId) || this.blockedVehicles.has(p.vehicleId)
    for (const row of [...previous, ...uniqueRows]) {
      if (!blocked(row)) continue
      quarantine(row)
      this.revoke(row.markerId)
      this.tracks.snapshots.delete(row.networkId + ':' + row.vehicleId)
    }
    const admitted = uniqueRows.filter((proof) => !blocked(proof) && this.accept(proof, now).admitted)
    if (full)
      for (const key of this.tracks.snapshots.keys())
        if (!vehicles.has(Number(key.split(':')[1]))) this.tracks.snapshots.delete(key)
    this.events.commit(generation, revision, admitted)
  }
  updateLinkedBoard(proof: Evidence, decision: ReturnType<typeof assess>, board: Json, now: number) {
    if (!proof.served || decision.conflict || board.stopPointRef !== proof.target.stopRef) {
      this.board = []
      return
    }
    this.updateBoard(board, proof.target.stopRef, now)
  }
  updateBoard(board: Json, ref: string, now: number) {
    const at = instant(board.at)
    const receivedAt = at === this.boardTime ? this.boardReceivedAt : now
    if (boardValidity(board.at, now, this.route.limits.budgetMs, receivedAt).result !== 'OK' ||
        board.stopPointRef !== ref || at < this.boardTime) return
    this.boardTime = at
    this.boardReceivedAt = receivedAt ?? now
    this.board = departures(
      board,
      this.route.networkId,
      this.route.lineId,
      ref,
      now,
      this.route.limits.budgetMs,
      undefined, undefined, this.boardReceivedAt,
    )
  }
  current(now: number) {
    if (now < this.lastNow) this.disconnect()
    this.lastNow = now
    for (const [marker, { expires }] of this.points) if (now >= expires) this.revoke(marker)
    this.board = this.board.filter((x) => x.expires > now)
    return { points: [...this.points.values()], board: this.board.slice() }
  }
}

export function entitlement(call: Json, mode: 'arrival' | 'departure', target: string) {
  const served = permitted(call, mode) && text(target) && call.stopRef === target
  return { served, atPlatform: served && call.atStop === true }
}
export function serves(calls: Json[], target: Evidence['target'], now: number, trip?: Json) {
  if (trip?.partial || trip?.terminus || trip?.cancelled) return false
  const exact = calls.filter((c) => c.stopRef === target.stopRef && c.stopOrder === target.stopOrder)
  const call = exact[0]
  return exact.length === 1 && !!call && permitted(call, 'departure') && instant(call.expectedTime) > now
}
export function linkedDirection(bindings: Map<string, string>, path: string, declared: unknown) {
  return text(declared) ? directionForPath(bindings, path) : undefined
}
export function presentation(rows: { source: 'BT' | 'GTFS'; time: string; at?: string }[], now: number) {
  return rows
    .filter((r) => instant(r.time) > now && (r.source === 'GTFS' || ((windowOf(r.at)?.[1] ?? Infinity) <= now + boardFutureToleranceMs)))
    .map((r) => ({
      source: r.source,
      label: r.source === 'BT' ? 'Prévision Bus Tracker' : 'Horaire théorique',
      time: r.time,
      context: r.source === 'BT' ? r.at : 'Europe/Paris',
    }))
}
