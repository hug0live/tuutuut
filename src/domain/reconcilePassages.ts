import type { RealtimePassage } from './types'

// Match the scheduled event, not the predicted time. The physical platform
// matters even when several platforms share the same logical stop.
function resolve(passages: RealtimePassage[], now: number, passed: Map<string, number>, keepTheory = false) {
  const valid = passages.filter(p => {
    const expected = Date.parse(p.expectedAt)
    return (p.expiresAt ?? Infinity) > now && expected > now ||
      (p.sourceType === 'BOARD' && expected <= now && (p.expiresAt ?? 0) >= expected)
  })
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
    if (candidates?.length !== 1) continue
    const theory = candidates[0]!
    const board = predictions[0]!
    if (!theory.tripId || theory.scheduleMatchUnique !== true) continue
    const event = JSON.stringify([k,theory.tripId,theory.stopSequence,theory.serviceDate])
    if (predictions.length > 1) {
      for (const p of predictions) replaced.add(p)
      if (predictions.some(p => p.expectedAt !== board.expectedAt || p.destination !== board.destination)) continue
      replaced.delete(board)
      // A shared time is reportable, the competing vehicle identities are not.
      const quote = {...board}
      delete quote.sourceJourney
      joined.set(board, quote)
    }
    if (Date.parse(board.expectedAt) <= now) passed.set(event, Date.parse(theory.expectedAt))
    replaced.add(theory)
    const inheritApproach = !board.approachStops && theory.approachStops &&
      (board.origin === undefined || board.origin === (theory.approachStops.length === 1));
    joined.set(board, { ...(joined.get(board) ?? board), tripId: theory.tripId,
      ...(inheritApproach ? { approachStops: theory.approachStops, approachSource: 'GTFS' as const } : {}),
      ...(theory.serviceDate ? { serviceDate: theory.serviceDate } : {}),
      ...(theory.stopSequence !== undefined ? { stopSequence: theory.stopSequence } : {}) })
  }
  if (keepTheory) replaced.clear()
  for (const [k, rows] of scheduled) {
    const p = rows[0]!
    if (rows.length === 1 && passed.has(JSON.stringify([k,p.tripId,p.stopSequence,p.serviceDate]))) {
      replaced.add(p)
      for (const b of boards.get(k) ?? []) replaced.add(b)
    }
  }
  if (keepTheory) return passages.filter(p => !replaced.has(p))
  return valid.filter(p => !replaced.has(p) && Date.parse(p.expectedAt) > now).map(p => joined.get(p) ?? p)
    .sort((a,b) => Date.parse(a.expectedAt) - Date.parse(b.expectedAt))
}

export function reconcilePassages(passages: RealtimePassage[], now: number) {
  return resolve(passages, now, new Map())
}

// One history per subscription. Only remember a forecast that remained
// valid through its departure, never an update superseded beforehand.
export function departureHistory() {
  const passed = new Map<string, number>()
  let previous: RealtimePassage[] = []
  return (rows: RealtimePassage[], now: number) => {
    for (const [id, until] of passed) if (until <= now) passed.delete(id)
    resolve(previous, now, passed)
    previous = rows
    return resolve(rows, now, passed, true)
  }
}
