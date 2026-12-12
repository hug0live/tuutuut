import test from 'node:test'
import assert from 'node:assert/strict'
import {engine} from './audit-lib.mjs'

const api = await engine()
const baseTime = Date.parse('2026-12-12T10:00:00+01:00')
const call = [0,'C',2,37200,37200]
const key = 'R|0|P'
function fixture() {
  const line = {id:'R',patterns:[{directionId:'0',stopIds:['A','P','P']}]}
  const stops=['A','P'].map(id=>({id,name:id,lat:45,lon:4}))
  return {source:{timezone:'Europe/Paris'}, lines:[line], stops, lineById:new Map([['R',line]]),
    stopById:new Map(stops.map(s=>[s.id,s])),logicalStopMemberIdsById:new Map(),
    theoreticalTimetables:{services:[{days:'1111111',startDate:'20261201',endDate:'20261231',id:'s'}],
      exceptions:{},stopSchedules:{[key]:[[0,[37200]]]},events:{[key]:[call.slice()]}}}
}
function rows(modify=()=>{},mode='departures',time=baseTime){
  const runtime=fixture()
  modify(runtime.theoreticalTimetables)
  return api.schedule(runtime,'P',[{lineId:'R',directionId:'0',mode}],time)
}
test('exact trip, sequence and service date',()=>assert.deepEqual(rows().map(r=>
  [r.tripId,r.stopSequence,r.serviceDate,r.expectedAt]),[['C',2,'20261212','2026-12-12T09:20:00.000Z']]))
test('same occurrence copied once',()=>assert.equal(rows(t=>t.events[key].push(call)).length,1))
test('conflicting occurrence quarantines only C',()=>assert.deepEqual(rows(t=>
  t.events[key].push([0,'C',2,37800,37800],[0,'D',2,37200,37200])).map(r=>r.tripId),['D']))
test('simultaneous trips',()=>assert.equal(rows(t=>t.events[key].push([0,'D',2,37200,37200])).length,2))
test('two visits to one platform',()=>assert.equal(rows(t=>t.events[key].push([0,'C',3,37800,37800])).length,2))
test('no legacy aggregate',()=>assert.equal(rows(t=>delete t.events).coverage,'UNAVAILABLE'))
test('no anonymous trip',()=>assert.equal(rows(t=>t.events[key][0][1]='').length,0))
test('invalid sequence',()=>assert.equal(rows(t=>t.events[key][0][2]=-1).length,0))
test('earlier stop after later one',()=>assert.equal(rows(t=>t.events['R|0|A']=[[0,'C',1,37800,37800]]).length,0))
for(const mode of ['arrivals','departures'])
  test('negative dwell '+mode,()=>assert.equal(rows(t=>t.events[key][0][3]=36900,mode).length,0))
test('overnight keeps date',()=>assert.equal(rows(t=>t.events[key]=[[0,'C',2,91200,91200]],
  'departures',Date.parse('2026-12-13T00:10:00+01:00'))[0]?.serviceDate,'20261212'))
test('24 elapsed hours include J+2 in spring',()=>assert.equal(rows(t=>{
  t.events[key]=[[0,'C',2,900,900]]
  t.services[0].startDate=t.services[0].endDate='20260330'
},'departures',Date.parse('2026-03-28T23:45:00+01:00'))[0]?.minutesAway,1410))
test('expired catalog',()=>assert.equal(rows(t=>t.services[0].endDate='20261211').coverage,'EXPIRED'))
for (const [label,change] of [['no timezone',d=>delete d.source.timezone],['invalid coordinates',d=>d.stops[1].lat=121]]) {
  test('catalog loader rejects '+label,async()=>{
    const data=fixture()
    change(data)
    const old=globalThis.fetch
    globalThis.fetch=async()=>Response.json(data)
    try{
      const adapter=api.createTransportAdapter({networkId:91,catalogUrl:'catalog'})
      const result=await adapter.getRealtimePassages('P',[{lineId:'R',directionId:'0'}])
      assert.equal(result.coverage,'UNAVAILABLE')
    } finally {globalThis.fetch=old}
  })
}
