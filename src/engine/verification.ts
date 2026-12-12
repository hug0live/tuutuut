import { finite, id, text, type Candidate } from './acquisition'
import { project, fresh, windowOf, Tracks, type XY, type Limits, projectGpsToLine } from './motion'
import type { LineStop, Stop } from '../domain/types'

export type Evidence = {
  networkId: number
  lineId: number
  vehicleId: number
  markerId: string
  ref: string
  direction: string | null
  serviceDate: string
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
  const timed =
    validLimits &&
    proof.certified === true &&
    finite(proof.expires) &&
    fresh(window, now, limits.budgetMs) &&
    now < proof.expires
  const track =
    window && identity && gps && timed && s !== null
      ? tracks.observe(key, { episode, x: p.x, y: p.y, s, window })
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
  const upcoming =
    !!window &&
    remaining > 0 &&
    (remaining > (limits.maxSpeed * (now - window[0])) / 1000 ||
      (proof.confirmedAt === now && proof.confirmedAt > window[1]))
  const expiresAt = window ? Math.min(window[0] + limits.budgetMs, proof.expires) : null
  // Une confirmation ponctuelle ne certifie pas la desserte jusqu'au poll suivant.
  const possibleCrossing = window ? window[0] + (1000 * remaining) / limits.maxSpeed : NaN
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
