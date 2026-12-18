import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'

const fixture = JSON.parse(readFileSync(process.env.RECETTE_FIXTURE ?? 'tests/v2/fixtures/recette-626d028.json'))
const networks = {
  'TBM-A': ['tbm', '59', '1', '3711', 'TBM'],
  'T1': ['tcl', 'T1', '0', '32103', 'TCL'],
  'T2C-A': ['t2c', 'A', '1', 'HOVIR', 'T2C'],
  'BR60': ['tcl', 'BR60', '1', '10352', 'TCL'],
}
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    'src/engine/httpGps', 'src/domain/vehiclePositioning', 'src/domain/lineProjection',
  ].map(p => 'export * from "./'+p+'"').join('\n') },
  bundle: true, write: false, format: 'esm',
  define: { 'import.meta.env': JSON.stringify({ PROD: true, VITE_BT_PROD_GPS: true }) },
})
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
let serial = 0

async function replay(sample, alter = () => {}) {
  const api = await import(moduleUrl+'#'+(++serial))
  const [network, lineId, directionId, target, networkRef] = networks[sample.case]
  const catalog = fixture.catalogs[network]
  const runtime = {
    lineById: new Map(catalog.lines.map(line => [line.id,line])),
    stopById: new Map(catalog.stops.map(stop => [stop.id,stop])),
    theoreticalTimetables: catalog.timetable,
    logicalStopMemberIdsById: new Map(),
  }
  const now = Date.parse(sample.at)
  const detail = structuredClone(sample.detail)
  const call = detail.calls.find(call => call.stopRef === networkRef+':StopPoint:'+target)
  assert.ok(call)
  const passage = {
    sourceType: 'BOARD', lineId, directionId, physicalStopId: target,
    destination: detail.destination, plannedAt: call.aimedTime, expectedAt: call.expectedTime,
    expiresAt: Math.min(now+60000, Date.parse(call.expectedTime)),
    sourceJourney: { networkId: detail.networkId, lineId: detail.lineId, marker: detail.id,
      networkRef, stopRef: call.stopRef },
  }
  alter(detail,runtime,passage)
  const clock = Date.now, fetch = globalThis.fetch
  Date.now = () => now
  globalThis.fetch = async url => Response.json(url.endsWith('/paths') ? sample.path : detail)
  try {
    const rows = await api.pollStopGps(runtime,[],[passage],{})
    return { api, rows, runtime, now, target }
  } finally {
    Date.now = clock
    globalThis.fetch = fetch
  }
}

for (const sample of fixture.cases) {
  test(sample.case+' '+sample.number+' '+sample.at+' · '+sample.reason, async () => {
    const { api, rows, runtime, now, target } = await replay(sample)
    const trace = rows.vehicleDiagnostic.traces.find(t => t.number === sample.number)
    assert.ok(trace)
    if (sample.reason === 'GEOMETRY_POSITION_OFF_PATH') {
      assert.equal(rows.length,0)
      const rejection = trace.checks.find(c => c.code === sample.reason)
      assert.ok(rejection)
      assert.equal(rejection.details.radiusM,25)
      assert.ok(rejection.details.distanceM > 25)
      return
    }
    assert.equal(rows.length,1,JSON.stringify(trace.checks))
    const [vehicle] = rows
    assert.equal(vehicle.vehicleId, String(sample.detail.vehicle.id))
    assert.equal(vehicle.positionType, sample.detail.position.type)
    assert.equal(Date.parse(vehicle.timestamp), Date.parse(sample.detail.position.recordedAt))
    assert.deepEqual([vehicle.stopIdPrevious,vehicle.stopIdNext],sample.segment)
    assert.ok(vehicle.progressBetweenStops > 0 && vehicle.progressBetweenStops < 1)
    if (sample.progress !== null) assert.ok(Math.abs(vehicle.progressBetweenStops-sample.progress) < 1e-8)
    assert.ok(vehicle.expiresAt <= Date.parse(vehicle.timestamp)+(vehicle.positionType==='GPS'?60000:45000))

    let diagram = vehicle.approachStops
    if (sample.reason === 'SCHEME_SEGMENT_NOT_FOUND') {
      // The short working is a real catalog variant, sharing the end of the
      // validated longer approach, with both occupied endpoints outside it.
      const ids = diagram.map(stop => stop.stopId)
      const shorter = runtime.lineById.get(vehicle.lineId).patterns
        .filter(p => p.directionId === vehicle.directionId && p.stopIds.includes(target))
        .map(p => p.stopIds.slice(0,p.stopIds.indexOf(target)+1))
        .filter(path => !path.includes(vehicle.stopIdNext) &&
          path.every((id,i)=>id===ids[ids.length-path.length+i]))
        .sort((a,b)=>b.length-a.length)[0]
      assert.ok(shorter)
      const base = diagram.slice(-shorter.length)
      assert.equal(api.vehicleVisibilityIssue(vehicle,new Set(base.map(s=>s.stopId)),target,now),'SCHEME_SEGMENT_NOT_FOUND')
      diagram = api.extendApproachForVehicles(base,[vehicle],now)
      assert.deepEqual(diagram.map(s=>s.stopId),ids)
      assert.equal(api.extendApproachForVehicles(base,[vehicle],vehicle.expiresAt),base)
    }
    assert.ok(api.isVehicleVisible(vehicle,new Set(diagram.map(s=>s.stopId)),target,now))
    assert.equal(api.positionVehicles(rows,api.projectLineStops(diagram)).length,1)
  })
}

test('Moving beyond an announced call preserves identity, age and the target boundary', async () => {
  const sample = fixture.cases.find(c=>c.case==='T1' && c.reason==='GEOMETRY_NEXT_STOP_NOT_BRACKETED')
  assert.ok(sample)
  for (const alter of [
    d=>d.lineId++,
    d=>d.direction='INBOUND',
    d=>d.journeyRef+='x',
    d=>d.position.recordedAt=new Date(Date.parse(sample.at)-60000).toISOString(),
    d=>{d.position.latitude=0;d.position.longitude=0},
    (d,rt)=>{const s=rt.stopById.get('32103');d.position.latitude=s.lat;d.position.longitude=s.lon},
    (d,rt)=>{const s=rt.stopById.get('32104');d.position.latitude=s.lat;d.position.longitude=s.lon},
    (d,rt)=>{const s=rt.stopById.get('46159');d.position.latitude=s.lat;d.position.longitude=s.lon},
    (d,rt,p)=>{d.calls.find(c=>c.stopRef===p.sourceJourney.stopRef).expectedTime=sample.at},
  ]) {
    const { rows }=await replay(sample,alter)
    assert.equal(rows.length,0, String(alter))
  }
})

test('A common diagram extension preserves the ordered suffix and refuses ambiguous branches', async () => {
  const api=await import(moduleUrl+'#'+(++serial))
  const now=Date.parse('2026-12-18T12:00Z')
  const stops=ids=>ids.split(' ').map((stopId,i)=>({stopId,stopName:stopId,sequence:i+1}))
  const base=stops('C D')
  const vehicle=(route,previous,next)=>({vehicleId:previous,positionType:'GPS',timestamp:new Date(now).toISOString(),
    expiresAt:now+60000,stopIdPrevious:previous,stopIdNext:next,approachStops:stops(route)})
  const ids=list=>list.map(stop=>stop.stopId)
  assert.deepEqual(ids(api.extendApproachForVehicles(base,[vehicle('A B C D','A','B'),vehicle('B C D','B','C')],now)),['A','B','C','D'])
  assert.deepEqual(ids(api.extendApproachForVehicles(base,[vehicle('A B C D','A','B'),vehicle('X B C D','X','B')],now)),['B','C','D'])
  assert.equal(api.extendApproachForVehicles(base,[vehicle('A X D','A','X'),vehicle('A C C D','A','C')],now),base)
  assert.equal(api.extendApproachForVehicles(base,[vehicle('A B C D','C','D')],now),base)
  assert.equal(api.extendApproachForVehicles(base,[vehicle('A B C D','A','C')],now),base)
})
