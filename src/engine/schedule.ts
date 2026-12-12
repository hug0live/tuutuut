import type { RealtimePassage } from '../domain/types'
import { addScheduledApproaches } from './scheduledApproach'
import type { RealtimePassageRequest } from '../services/api/tclClient'
import {
  resolveStopIds,
  type CatalogRuntime,
  type TheoreticalTimetables,
} from '../services/api/catalogRuntime'

const dayMs = 86400000
const local = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' })
export const dateKey = (t: number) => local.format(t).replaceAll('-', '')

// Service dates are not civil dates of the individual calls. A trip from
// yesterday can legally continue after midnight (GTFS times >= 24:00).
export function serviceDayBase(serviceDate: string, now: number): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) return
  const base = new Date(serviceDate+'T12:00:00Z')
  if (!Number.isFinite(+base) || base.toISOString().slice(0,10)!==serviceDate) return
  const today = dateKey(now)
  const yesterday = dateKey(noon(today)-dayMs)
  const service = dateKey(+base)
  return service===today || service===yesterday ? base : undefined
}
function noon(day: string) {
  return Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6), 12)
}
export function buildDateFromSeconds(base: Date, seconds: number) {
  // Midi de la date de service moins douze heures écoulées, même les jours de transition.
  const anchor = noon(dateKey(base.getTime()))
  return new Date(anchor - Number(hour.format(anchor)) * 3600000 + seconds * 1000)
}
export function active(t: TheoreticalTimetables, index: number, key: string) {
  const s = t.services[index],
    ex = t.exceptions[key]
  if (!s || ex?.remove.includes(index)) return false
  if (ex?.add.includes(index)) return true
  return key >= s.startDate && key <= s.endDate && s.days[(new Date(noon(key)).getUTCDay() + 6) % 7] === '1'
}
type EventRow = NonNullable<TheoreticalTimetables['events']>[string][number]
// Catalogs are immutable snapshots. Validate all stops once per loaded revision.
const checked = new WeakMap<TheoreticalTimetables, Set<string>>()
export function invalidTrips(t: TheoreticalTimetables) {
  const cached = checked.get(t)
  if (cached) return cached
  const invalid = new Set<string>()
  const byTrip = new Map<string, { key: string; row: EventRow }[]>()
  for (const [key, entries] of Object.entries(t.events ?? {})) {
    for (const row of entries) {
      const [service, trip, order, dep, arr] = row
      if (typeof trip !== 'string' || !trip.trim() || !Number.isSafeInteger(order) || order < 0 ||
          !Number.isSafeInteger(service) || !t.services[service] ||
          [arr, dep].some(v => v !== null && (!Number.isSafeInteger(v) || v < 0 || v >= 360000))) {
        invalid.add(trip)
        continue
      }
      const list = byTrip.get(trip) ?? []
      list.push({ key, row })
      byTrip.set(trip, list)
    }
  }
  for (const [trip, calls] of byTrip) {
    calls.sort((a,b) => a.row[2] - b.row[2])
    const first = calls[0]!
    const route = first.key.slice(0, first.key.lastIndexOf('|'))
    let previous = -1
    for (const [i, {key, row}] of calls.entries()) {
      const before = calls[i - 1]
      if (before && before.row[2] === row[2]) {
        if (before.key !== key || before.row.some((v, n) => row[n] !== v)) invalid.add(trip)
        continue
      }
      if (first.row[0] !== row[0] || key.slice(0, key.lastIndexOf('|')) !== route) invalid.add(trip)
      for (const time of [row[4], row[3]]) {
        if (time === null) continue
        if (time < previous) invalid.add(trip)
        previous = time
      }
    }
  }
  checked.set(t, invalid)
  return invalid
}

export type Coverage = 'EXPIRED' | 'FUTURE' | 'NO_DEPARTURES' | 'UNAVAILABLE' | 'AVAILABLE'
export function withCoverage(rows: RealtimePassage[], coverage: Coverage) {
  Object.defineProperty(rows, 'coverage', { value: coverage })
  return rows
}
export function schedule(
  runtime: CatalogRuntime,
  stop: string,
  requests: RealtimePassageRequest[],
  now: number,
) {
  const t = runtime.theoreticalTimetables
  if (!t?.services.length) return withCoverage([], 'UNAVAILABLE')
  const today = dateKey(now),
    dates = Object.keys(t.exceptions)
  const last = [...dates, ...t.services.map((s) => s.endDate)].sort().at(-1)!
  const first = [...dates, ...t.services.map((s) => s.startDate)].sort()[0]!
  const results: RealtimePassage[] = []
  const seen = new Set<string>()
  const invalid = invalidTrips(t)
  let complete = !!t.events && requests.length > 0
  for (const { lineId, directionId, mode = 'departures' } of requests) {
    for (const physical of resolveStopIds(runtime, stop)) {
      const line = runtime.lineById.get(lineId)
      if (
        !directionId ||
        !runtime.stopById.has(physical) ||
        (!line && runtime.lines.length) ||
        (line && !line.patterns.some((p) => p.directionId === directionId && p.stopIds.includes(physical)))
      ) {
        complete = false
        continue
      }
      const approaches = line?.patterns.filter(p => p.directionId === directionId && p.stopIds.includes(physical)) ?? []
      const origin = approaches.length > 0 && approaches.every(p => p.stopIds[0] === physical && p.stopIds.lastIndexOf(physical) === 0)
      const key = [lineId, directionId, physical].join('|')
      const entries = t.events?.[key]
      const times = entries
        ? entries.flatMap(([index, trip, sequence, departure, arrival]) => {
            if (invalid.has(trip)) {
              complete = false
              return []
            }
            const time = mode === 'departures' ? departure : arrival
            return time === null ? [] : [{ index, seconds: time, trip, sequence }]
          })
        : []
      const max = times.reduce((m, x) => Math.max(x.seconds, m), 0)
      if (
        !times.some((x) => {
          const s = t.services[x.index]
          return s && s.startDate <= today && s.endDate >= today
        })
      )
        complete = false
      for (let offset = -Math.ceil(max / 86400); offset <= 2; offset++) {
        const ref = new Date(noon(today) + dayMs * offset),
          day = dateKey(+ref)
        const start = +buildDateFromSeconds(ref, 0)
        for (const { index, seconds, trip, sequence } of times) {
          const time = start + seconds * 1000
          if (
            !Number.isSafeInteger(seconds) ||
            seconds < 0 ||
            time <= now ||
            time > now + dayMs ||
            !active(t, index, day)
          )
            continue
          const event = JSON.stringify([
            lineId,
            directionId,
            physical,
            day,
            trip,
            sequence,
            index,
            seconds,
            mode,
          ])
          if (seen.has(event)) continue
          seen.add(event)
          results.push({
            lineId,
            directionId,
            stopId: stop,
            physicalStopId: physical,
            ...(origin ? {origin: true} : {}),
            expectedAt: new Date(time).toISOString(),
            minutesAway: Math.round((time - now) / 60000),
            status: 'SCHEDULED',
            sourceType: 'THEORETICAL',
            ...(trip ? { tripId: trip, stopSequence: sequence, serviceDate: day } : {}),
          })
        }
      }
    }
  }
  // Determine uniqueness before truncation, including simultaneous departures.
  const matchKey = (p: RealtimePassage) => JSON.stringify([p.lineId,p.physicalStopId,p.directionId,p.expectedAt])
  const counts = new Map<string, number>()
  for (const p of results) counts.set(matchKey(p), (counts.get(matchKey(p)) ?? 0) + 1)
  for (const p of results) p.scheduleMatchUnique = counts.get(matchKey(p)) === 1
  const rows = results.sort((a, b) => a.expectedAt.localeCompare(b.expectedAt)).slice(0, 16)
  addScheduledApproaches(runtime, rows)
  return withCoverage(
    rows,
    rows.length
      ? 'AVAILABLE'
      : today > last
        ? 'EXPIRED'
        : today < first
          ? 'FUTURE'
          : complete
            ? 'NO_DEPARTURES'
            : 'UNAVAILABLE',
  )
}
