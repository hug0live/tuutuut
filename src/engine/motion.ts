import { finite, text, object } from './acquisition'
import type { LineStop, Stop } from '../domain/types'

// BT estimates normally renew every 30 s. Allow one poll and delivery jitter.
export const positionBudget = (type: unknown) => type === 'COMPUTED' ? 45000 : 60000

export type XY = [number, number]
export type Limits = { budgetMs: number; maxGapMs: number; maxSpeed: number; radius: number; errorM: number }
export function epochNs(value: unknown) {
  if (!text(value)) return null
  const parts = /^(\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/.exec(
    value,
  )
  if (!parts) return null
  const seconds = Date.parse(parts[1]! + parts[3])
  if (!finite(seconds) || new Date(parts[1] + 'Z').toISOString().slice(0, 19) !== parts[1]) return null
  return BigInt(seconds) * 1000000n + BigInt((parts[2] ?? '').padEnd(9, '0'))
}
export function instant(value: unknown) {
  const ns = epochNs(value)
  return ns === null ? NaN : Number(ns / 1000000n)
}
export function windowOf(recordedAt: unknown, error = 0): XY | null {
  const ns = epochNs(recordedAt)
  if (ns === null || !finite(error) || error < 0) return null
  return [Number(ns / 1000000n) - error, Number((ns + 999999n) / 1000000n) + error]
}
export const positionFutureToleranceMs = 2000

// Admission may tolerate clock skew, while all deadlines start no later than
// the first local receipt. Keep the original window for observation ordering.
export function positionTimeBase(recordedAt: number, now: number, receivedAt = now) {
  return Math.min(recordedAt, now, Number.isFinite(receivedAt) ? receivedAt : now)
}

export function positionAgeSeconds(timestamp: string, now: number) {
  return Math.max(0, Math.floor((now - Date.parse(timestamp)) / 1000))
}

export function fresh(window: XY | null, now: number, budget: number, receivedAt = now) {
  return (
    !!window &&
    window.every(finite) &&
    finite(budget) &&
    window[0] <= window[1] &&
    window[1] - now <= positionFutureToleranceMs &&
    now - positionTimeBase(window[0], now, receivedAt) < budget
  )
}
export function project(shape: XY[], x: number, y: number, radius: number) {
  const result: { index: number; progress: number; s: number; distance: number }[] = []
  let length = 0
  if (![x, y, radius].every(finite) || !shape.every((p) => p.length === 2 && p.every(finite))) return result
  for (let i = 0; i < shape.length - 1; i++) {
    const [a, b] = shape[i]!,
      [c, d] = shape[i + 1]!,
      dx = c - a,
      dy = d - b
    const size = Math.hypot(dx, dy)
    if (!size) continue
    const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (size * size)))
    const distance = Math.hypot(x - a - dx * t, y - b - dy * t),
      s = length + t * size
    if (distance <= radius && s !== result.at(-1)?.s) result.push({ index: i, progress: t, s, distance })
    length += size
  }
  return result
}
export function projectGpsToLine(
  p: { lat: number; lon: number },
  stops: LineStop[],
  lookup: Map<string, Stop>,
  radius = 10,
) {
  if (!finite(p.lat) || !finite(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) return null
  const path = stops.map(({ stopId }): XY => {
    const a = lookup.get(stopId)
    return [
      ((a?.lon ?? NaN) - p.lon) * 111320 * Math.cos((p.lat * Math.PI) / 180),
      ((a?.lat ?? NaN) - p.lat) * 111132,
    ]
  })
  const matches = project(path, 0, 0, radius)
  if (matches.length !== 1) return null
  const hit = matches[0]!
  return {
    stopIdPrevious: stops[hit.index]!.stopId,
    stopIdNext: stops[hit.index + 1]!.stopId,
    progressBetweenStops: hit.progress,
    scalar: hit.s,
  }
}

export type Sample = { episode: string; window: XY; receivedAt?: number; x: number; y: number; s: number | null }
type Track = Sample & {
  trend: number
  streak: number
  conflict: boolean
  count: number
  inferredDirection: 'forward' | 'backward' | 'unknown'
}
export class Tracks {
  readonly snapshots = new Map<string, Track>()
  constructor(private limits: Limits) {}
  observe(key: string, sample: Sample) {
    const { maxGapMs, maxSpeed, errorM } = this.limits
    let prev = this.snapshots.get(key)
    const [min, max] = sample.window
    if (![min, max, sample.x, sample.y].every(finite) || max < min) return null
    if (prev && (prev.episode !== sample.episode || min - prev.window[1] > maxGapMs)) prev = undefined
    if (prev && max < prev.window[0]) return null
    const next: Track = {
      ...sample,
      trend: 0,
      streak: 0,
      conflict: false,
      count: 1,
      inferredDirection: 'unknown',
    }
    if (prev) {
      if (min === prev.window[0] && max === prev.window[1]) {
        if (sample.x === prev.x && sample.y === prev.y) return prev
        next.conflict = true
      } else if (min > prev.window[1]) {
        const distance = Math.hypot(sample.x - prev.x, sample.y - prev.y)
        const delta = sample.s === null || prev.s === null ? 0 : sample.s - prev.s
        next.conflict =
          prev.conflict ||
          Math.max(distance, Math.abs(delta)) > (maxSpeed * (max - prev.window[0])) / 1000 + 2 * errorM
        next.count = prev.count + 1
        if (Math.abs(delta) > 2 * errorM) {
          next.trend = Math.sign(delta)
          if (prev.streak >= 2 && next.trend !== prev.trend) next.conflict = true
          next.streak = next.trend === prev.trend ? prev.streak + 1 : 1
          if (next.streak >= 2 && !next.conflict) next.inferredDirection = delta > 0 ? 'forward' : 'backward'
        }
      }
    }
    this.snapshots.set(key, next)
    return next
  }
}

// Le format différentiel v1 observé est utilisable pour un diagnostic de distance uniquement.
export function diagnosticPath(value: unknown): XY[] {
  if (!object(value) || !object(value.paths) || !object(value.paths.path)) return []
  const path = value.paths.path
  if (path.v !== 1 || !text(path.points) || !text(path.distances)) return []
  function decode(s: string) {
    const deltas: number[] = []
    let v = 0,
      k = 0
    for (const c of s) {
      const b = c.charCodeAt(0) - 63
      if (b < 0 || b > 63 || k > 30) return []
      v |= (b & 31) << k
      if (b >= 32) {
        k += 5
        continue
      }
      deltas.push((v >> 1) ^ -(v & 1))
      v = k = 0
    }
    return k ? [] : deltas
  }
  const coords = decode(path.points),
    distances = decode(path.distances)
  if (coords.length !== distances.length * 2 || distances.some((d) => d < 0)) return []
  let lat = 0,
    lon = 0
  return distances.map((_, i) => {
    lat += coords[2 * i]!
    lon += coords[2 * i + 1]!
    return [lon / 1e6, lat / 1e6]
  })
}
