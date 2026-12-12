import type { RealtimePassage } from './types'

// Match the scheduled event, not the predicted time. The physical platform
// matters even when several platforms share the same logical stop.
export function reconcilePassages(passages: RealtimePassage[], now: number): RealtimePassage[] {
  const valid = passages.filter(p => Date.parse(p.expectedAt) > now &&
    (p.expiresAt === undefined || p.expiresAt > now))
  function key(p: RealtimePassage, time: string | undefined) {
    if (!p.physicalStopId || !p.directionId || !time || !Number.isFinite(Date.parse(time))) return undefined
    return JSON.stringify([p.lineId, p.stopId, p.physicalStopId, p.directionId, Date.parse(time)])
  }
  const scheduled = new Map<string, RealtimePassage[]>()
  const boards = new Map<string, RealtimePassage[]>()
  for (const p of valid) {
    const group = p.sourceType === 'THEORETICAL' ? scheduled : p.sourceType === 'BOARD' ? boards : undefined
    const k = key(p, p.sourceType === 'THEORETICAL' ? p.expectedAt : p.plannedAt)
    if (!group || !k) continue
    const items = group.get(k) ?? []
    items.push(p)
    group.set(k, items)
  }
  const replaced = new Set<RealtimePassage>()
  const joined = new Map<RealtimePassage, RealtimePassage>()
  for (const [k, predictions] of boards) {
    const candidates = scheduled.get(k)
    if (predictions.length !== 1 || candidates?.length !== 1) continue
    const theory = candidates[0]!, board = predictions[0]!
    if (!theory.tripId || theory.scheduleMatchUnique !== true) continue
    replaced.add(theory)
    const inheritApproach = !board.approachStops && theory.approachStops &&
      (board.origin === undefined || board.origin === (theory.approachStops.length === 1));
    joined.set(board, { ...board, tripId: theory.tripId,
      ...(inheritApproach ? { approachStops: theory.approachStops, approachSource: 'GTFS' as const } : {}),
      ...(theory.serviceDate ? { serviceDate: theory.serviceDate } : {}),
      ...(theory.stopSequence !== undefined ? { stopSequence: theory.stopSequence } : {}) })
  }
  return valid.filter(p => !replaced.has(p)).map(p => joined.get(p) ?? p)
    .sort((a,b) => Date.parse(a.expectedAt) - Date.parse(b.expectedAt))
}
