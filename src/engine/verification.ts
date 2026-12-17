import { finite, id, text, type Candidate } from './acquisition'
import { project, fresh, positionTimeBase, windowOf, Tracks, type XY, type Limits, projectGpsToLine } from './motion'
import { dateKey, buildDateFromSeconds } from './schedule'
import type { LineStop, Stop } from '../domain/types'

export type Evidence = {
  networkId: number
  lineId: number
  vehicleId: number
  markerId: string
  ref: string
  direction: string | null
  serviceDate: string
  // Explicit attestation for a journey that extends beyond local midnight.
  serviceWindow?: { date: string; journeyRef: string; start: number; end: number }
  journeyRef: string | null
  pathRef: string
  destination: string | null
  status: string
  position: { type?: string; x: number; y: number }
  target: { stopRef: string; stopOrder: number; x: number }
  active: boolean
  certified: boolean
  window: XY | null
  expires: number
  served: boolean
  confirmedAt: number
}
export type Corridor = {
  limits: Limits
  networkId: number
  lineId: number
  pathRef: string
  shape: XY[]
  direction: string
  reverseDirection?: string
}
function serviceDeadline(proof: Evidence, now: number): number {
  const { serviceDate, serviceWindow: period, window } = proof
  if (!text(serviceDate) || !window || !Number.isSafeInteger(now)) return NaN
  const day = serviceDate.replaceAll('-', '')
  const midnight = Date.parse(serviceDate + 'T00:00:00Z')
  if (!finite(midnight) || !finite(new Date(window[0]).getTime())) return NaN
  if (period !== undefined) {
    if (!period || period.date !== serviceDate || period.journeyRef !== proof.journeyRef ||
        !finite(period.start) || !finite(period.end) || !finite(new Date(period.start).getTime()) ||
        dateKey(period.start) !== day || period.start > window[0] || now >= period.end) return NaN
    // Same representable horizon as the importer (00:00:00 through 99:59:59).
    const horizon = +buildDateFromSeconds(new Date(midnight), 100 * 3600)
    if (period.end > horizon) return NaN
    return period.end
  }
  if (dateKey(now) !== day || dateKey(window[0]) !== day) return NaN
  // Europe/Paris midnight is at UTC+1 or UTC+2, including transition days.
  const summer = midnight + 22 * 3600000
  return dateKey(summer) === day ? summer + 3600000 : summer
}

export function assess(proof: Evidence, route: Corridor, tracks: Tracks, now: number) {
  const { limits } = route,
    { window, position: p } = proof
  const key = proof.networkId + ':' + proof.vehicleId
  const episode = JSON.stringify([
    proof.lineId,
    proof.ref,
    proof.markerId,
    proof.journeyRef,
    proof.serviceDate,
    proof.pathRef,
  ])
  const validLimits =
    [limits.maxSpeed, limits.errorM, limits.radius, limits.maxGapMs, limits.budgetMs].every(finite) &&
    limits.maxSpeed > 0 &&
    limits.errorM >= 0 &&
    limits.radius >= 0 &&
    limits.maxGapMs > 0
  const identity =
    id(proof.networkId) &&
    id(proof.lineId) &&
    text(proof.pathRef) &&
    proof.networkId === route.networkId &&
    proof.lineId === route.lineId &&
    id(proof.vehicleId) &&
    text(proof.markerId) &&
    text(proof.ref)
  const projections = proof.pathRef === route.pathRef ? project(route.shape, p.x, p.y, limits.radius) : []
  const s = projections.length === 1 ? projections[0]!.s : null
  const gps = p.type === 'GPS'
  const previous = tracks.snapshots.get(key)
  const receivedAt = previous?.episode === episode && window &&
      previous.window[0] === window[0] && previous.window[1] === window[1]
    ? previous.receivedAt ?? now : now
  const timed =
    validLimits &&
    proof.certified === true &&
    finite(proof.expires) &&
    fresh(window, now, limits.budgetMs, receivedAt) &&
    now < proof.expires
  const deadline = serviceDeadline(proof, now)
  const length = route.shape.reduce((total, point, i, shape) => {
    const prev = shape[i - 1]
    return prev ? total + Math.hypot(point[0] - prev[0], point[1] - prev[1]) : total
  }, 0)
  const withinShape = finite(length) && finite(proof.target.x) && proof.target.x > 0 && proof.target.x <= length
  const track =
    window && identity && gps && timed && withinShape && finite(deadline) && s !== null
      ? tracks.observe(key, { episode, x: p.x, y: p.y, s, window, receivedAt })
      : null
  const geometric =
    track?.inferredDirection === 'forward'
      ? route.direction
      : track?.inferredDirection === 'backward'
        ? (route.reverseDirection ?? null)
        : null
  const conflict =
    !!track?.conflict ||
    (track?.inferredDirection === 'backward' && proof.direction === route.direction) ||
    !!(geometric && proof.direction && geometric !== proof.direction)
  const service =
    finite(deadline) && withinShape &&
    proof.active === true &&
    proof.status === 'online' &&
    text(proof.journeyRef) &&
    text(proof.serviceDate) &&
    /^\d{4}-\d{2}-\d{2}$/.test(proof.serviceDate) &&
    !!windowOf(proof.serviceDate + 'T00:00:00Z') &&
    text(proof.direction) &&
    text(proof.destination) &&
    proof.direction === route.direction &&
    proof.served === true &&
    text(proof.target.stopRef) &&
    finite(proof.target.x) &&
    proof.target.stopOrder >= 0 &&
    Number.isSafeInteger(proof.target.stopOrder)
  const remaining = s !== null ? proof.target.x - s - limits.errorM : NaN
  const base = window ? positionTimeBase(window[0], now, receivedAt) : NaN
  const upcoming =
    !!window &&
    remaining > 0 &&
    (remaining > (limits.maxSpeed * (now - base)) / 1000 ||
      (proof.confirmedAt === now && proof.confirmedAt > window[1]))
  const expiresAt = window ? Math.min(base + limits.budgetMs, proof.expires, deadline) : null
  // Une confirmation ponctuelle ne certifie pas la desserte jusqu'au poll suivant.
  const possibleCrossing = window ? base + (1000 * remaining) / limits.maxSpeed : NaN
  const visibleUntil =
    upcoming && expiresAt !== null
      ? Math.min(expiresAt, possibleCrossing > now ? possibleCrossing : now + 1)
      : null
  const reasons = Object.entries({
    identity,
    gps,
    timed,
    track: !!track,
    coherent: !conflict,
    service,
    upcoming,
  })
    .filter(([, valid]) => !valid)
    .map(([name]) => name)
  return {
    reasons,
    admitted: !reasons.length,
    geometric,
    conflict,
    upcoming,
    abscissa: s,
    age: window ? now - window[0] : null,
    expiresAt,
    visibleUntil,
  }
}

// Diagnostics internes sur une série de mesures certifiées ou de test.
// Le résultat ne porte ni direction commerciale ni étiquette temps réel.
export function follow(
  tracks: Tracks,
  rows: Candidate[],
  lineId: number,
  stops: LineStop[],
  lookup: Map<string, Stop>,
  measurement: (c: Candidate) => XY | null,
  radius: number,
) {
  const live = new Set(rows.map((r) => r.networkId + ':' + r.vehicleId))
  for (const [key, track] of tracks.snapshots)
    if (track.episode.startsWith(lineId + '/') && !live.has(key)) tracks.snapshots.delete(key)
  return rows.flatMap((row) => {
    const window = measurement(row)
    const projection = projectGpsToLine(row, stops, lookup, radius)
    if (!window || !projection || !finite(projection.scalar)) return []
    const key = row.networkId + ':' + row.vehicleId
    const episode =
      row.lineId + '/' + JSON.stringify([row.ref, row.marker, row.activity.journeyRef, row.activity.pathRef])
    const track = tracks.observe(key, { episode, window, x: projection.scalar, y: 0, s: projection.scalar })
    return !track || track.conflict
      ? []
      : [{ ...row, ...projection, status: track.inferredDirection === 'unknown' ? 'UNKNOWN' : 'IN_TRANSIT' }]
  })
}
