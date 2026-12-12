import type { RealtimePassage } from '../domain/types'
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
function noon(day: string) {
  return Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6), 12)
}
export function buildDateFromSeconds(base: Date, seconds: number) {
  // Midi de la date de service moins douze heures écoulées, même les jours de transition.
  const anchor = noon(dateKey(base.getTime()))
  return new Date(anchor - Number(hour.format(anchor)) * 3600000 + seconds * 1000)
}
function active(t: TheoreticalTimetables, index: number, key: string) {
  const s = t.services[index],
    ex = t.exceptions[key]
  if (!s || ex?.remove.includes(index)) return false
  if (ex?.add.includes(index)) return true
  return key >= s.startDate && key <= s.endDate && s.days[(new Date(noon(key)).getUTCDay() + 6) % 7] === '1'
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
  let complete = true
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
      const key = [lineId, directionId, physical].join('|')
      const entries = t.events?.[key]
      const times = entries
        ? entries.flatMap(([index, trip, sequence, departure, arrival]) => {
            const time = mode === 'departures' ? departure : arrival
            return time === null ? [] : [{ index, seconds: time, trip, sequence }]
          })
        : mode === 'departures' && !t.events
          ? (t.stopSchedules[key] ?? []).flatMap(([index, ds]) =>
              ds.map((seconds) => ({ index, seconds, trip: '', sequence: 0 })),
            )
          : []
      const max = times.reduce((m, x) => Math.max(x.seconds, m), 0)
      if (
        !times.some((x) => {
          const s = t.services[x.index]
          return s && s.startDate <= today && s.endDate >= today
        })
      )
        complete = false
      for (let offset = -Math.ceil(max / 86400); offset <= 1; offset++) {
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
  const rows = results.sort((a, b) => a.expectedAt.localeCompare(b.expectedAt)).slice(0, 16)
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
