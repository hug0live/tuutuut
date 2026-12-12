import type { LineStop, RealtimePassage } from '../domain/types'
import type { CatalogRuntime } from '../services/api/catalogRuntime'

type Call = { order: number; stop: string }
const cache = new WeakMap<CatalogRuntime, Map<string, LineStop[] | undefined>>()
const keyOf = (p: RealtimePassage) => JSON.stringify([p.lineId,p.directionId,p.tripId,p.stopSequence,p.physicalStopId])

// Some GTFS calls are not timing points and do not have an event in the
// compact timetable. Match ordered known calls to full catalog patterns.
// Never choose among different upstream sequences arbitrarily.
export function addScheduledApproaches(runtime: CatalogRuntime, rows: RealtimePassage[]) {
  const events = runtime.theoreticalTimetables?.events
  if (!events) return
  let stored = cache.get(runtime)
  if (!stored) { stored = new Map(); cache.set(runtime, stored) }
  const missing = rows.filter(p => p.tripId && p.directionId &&
    p.physicalStopId && p.stopSequence !== undefined && !stored!.has(keyOf(p)))
  const wanted = new Map<string, Map<string, Call[]>>()
  for (const p of missing) {
    const prefix = p.lineId+'|'+p.directionId+'|'
    const trips = wanted.get(prefix) ?? new Map<string, Call[]>()
    if (!trips.has(p.tripId!)) trips.set(p.tripId!, [])
    wanted.set(prefix,trips)
  }
  if (wanted.size) {
    for (const [key, entries] of Object.entries(events)) {
      const split = key.lastIndexOf('|')
      const trips = wanted.get(key.slice(0,split+1))
      if (!trips) continue
      const stop = key.slice(split+1)
      for (const [,trip,order] of entries) {
        trips.get(trip)?.push({order,stop})
      }
    }
  }
  for (const p of missing) {
    const calls = wanted.get(p.lineId+'|'+p.directionId+'|')?.get(p.tripId!) ?? []
    const ordered = [...new Map(calls.map(c=>[JSON.stringify([c.order,c.stop]),c])).values()]
      .sort((a,b)=>a.order-b.order)
    const target = p.physicalStopId
    let route: LineStop[] | undefined
    if (ordered.some(c=>c.order===p.stopSequence && c.stop===target) &&
        ordered.every((c,i)=>i===0 || c.order>ordered[i-1]!.order)) {
      const candidates = runtime.lineById.get(p.lineId)?.patterns.filter(pattern=>{
        if (pattern.directionId!==p.directionId) return false
        let offset=0
        for (const call of ordered) {
          const found=pattern.stopIds.indexOf(call.stop,offset)
          if (found<0) return false
          offset=found+1
        }
        return true
      }) ?? []
      const prefixes = new Map<string,string[]>()
      let ambiguous = false
      for (const pattern of candidates) {
        const index=pattern.stopIds.indexOf(target!)
        if (index<0 || index!==pattern.stopIds.lastIndexOf(target!)) { ambiguous=true; break }
        const ids=pattern.stopIds.slice(0,index+1)
        if (new Set(ids).size!==ids.length || ids.some(id=>!runtime.stopById.has(id))) { ambiguous=true; break }
        prefixes.set(JSON.stringify(ids),ids)
      }
      if (!ambiguous && prefixes.size===1) {
        const ids=[...prefixes.values()][0]!
        route=ids.map((stopId,i)=>({stopId,stopName:runtime.stopById.get(stopId)!.name,sequence:i+1,distanceFromStart:i}))
      }
    }
    stored.set(keyOf(p),route)
  }
  for (const p of rows) {
    const route = stored.get(keyOf(p))
    if (route) { p.approachStops=route; p.approachSource='GTFS'; p.origin=route.length===1 }
  }
  while (stored.size>256) {
    const oldest=stored.keys().next()
    if (oldest.done) break
    stored.delete(oldest.value)
  }
}
