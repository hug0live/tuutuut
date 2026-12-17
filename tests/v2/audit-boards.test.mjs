import test from 'node:test'
import assert from 'node:assert/strict'
import {engine, profiles, now, sample} from './audit-lib.mjs'

const api=await engine()
const iso=delta=>new Date(now+delta).toISOString()
const row={lineNetworkId:101,lineId:23931,stopRef:'P',destination:'T',journeyId:'M',
  callStatus:'SCHEDULED',realtime:true,expectedTime:iso(90000),tracked:true}
const board=(departures,at=iso(0))=>({stopPointRef:'P',at,departures})
const cite=(entries,at)=>api.departures(board(entries,at),101,23931,'P',now,60000,'T')

test('no vehicle evidence needed or inferred',()=>{
  const results=cite([{...row,tracked:false,journeyId:undefined}])
  assert.deepEqual(results.map(r=>[r.marker,r.source,r.expires]),[[null,'BT',now+60000]])
})
test('identical copies',()=>assert.equal(cite([row,{...row}]).length,1))
for(const reverse of [true,false]) test('cancelled in same batch reverse='+reverse,()=>{
  const list=[row,{...row,cancelled:true},{...row,journeyId:'other'}]
  assert.deepEqual(cite(reverse?list.reverse():list).map(x=>x.marker),['other'])
})
test('anonymous cancellation',()=>assert.equal(cite([
  {...row,tracked:false,journeyId:null},{...row,tracked:false,journeyId:null,cancelled:true}]).length,0))
test('conflicting times on same occurrence',()=>assert.equal(cite([
  {...row,stopOrder:2},{...row,stopOrder:2,expectedTime:iso(120000)}]).length,0))
test('distinct loop occurrences',()=>assert.equal(cite([
  {...row,stopOrder:2},{...row,stopOrder:5,expectedTime:iso(120000)}]).length,2))
test('board tolerance is inclusive to 2 s and never extends expiry',()=>{
  assert.equal(cite([row],iso(755))[0].expires, now+60000)
  assert.equal(cite([row],iso(2000))[0].expires, now+60000)
  assert.equal(cite([row],iso(2000).replace('.000Z','.000001Z')).length,0)
})
test('source budget boundary',()=>{
  assert.equal(cite([row],iso(-59999)).length,1)
  assert.equal(cite([row],iso(-60000)).length,0)
})
test('future snapshot cannot block a subsequent valid one',()=>{
  const session=new api.LiveSession(sample().route)
  session.updateBoard(board([row],iso(2001)),'P',now)
  session.updateBoard(board([row]),'P',now)
  assert.equal(session.current(now).board.length,1)
})
for(const profile of profiles) test('qualified provider board '+profile[0],()=>{
  const {link}=sample(profile)
  const p=new api.QualifiedProvider(link.networkId,{bindings:[link]})
  const entry={...row,lineId:link.lineId,lineNetworkId:link.networkId,tracked:false}
  const publish=(patch={},change={})=>p.getPassages(link.route,'P',now,{
    data:board([{...entry,...patch}]),revision:'r',ref:'P',stopId:'P',direction:'0',
    destination:'T',budget:60000,...change},'0')
  assert.deepEqual(publish().map(x=>[x.publishedAt,x.sourceType,x.expiresAt]),[[iso(0),'BOARD',now+60000]])
  for(const patch of [{cancelled:true},{flags:['NO_PICKUP']},{lineNetworkId:9},{destination:'U'},
    {stopRef:'Q'},{realtime:false,aimedTime:iso(80000)}]) assert.deepEqual(publish(patch),[])
  assert.deepEqual(publish({},{revision:'wrong'}),[])
})
async function adapterRows(fail) {
  const {link}=sample()
  const data={source:{timezone:'Europe/Paris'},lines:[{id:'A',patterns:[{directionId:'0',stopIds:['P']}]}],
    stops:[{id:'P',name:'P',lat:45,lon:3}],theoreticalTimetables:{
      services:[{id:'s',startDate:'20261211',endDate:'20261211',days:'1111111'}],
      exceptions:{},stopSchedules:{},events:{'A|0|P':[[0,'C',2,79200,79200]]}}}
  const old=globalThis.fetch,clock=Date.now
  try {
    let calls=0
    globalThis.fetch=async()=>{calls++;return Response.json(data)}
    Date.now=()=>now
    const adapter=api.createTransportAdapter({catalogUrl:'catalog',networkId:101,access:{
      bindings:[link],board:()=>{
        if(fail) throw Error('board unavailable')
        return {data:board([row]),revision:'r',direction:'0',stopId:'P',destination:'T',ref:'P',budget:60000}
      }}})
    const result=await adapter.getRealtimePassages('P',[{lineId:'A',directionId:'0'}])
    return {calls,sources:result.map(r=>r.sourceType)}
  } finally {globalThis.fetch=old;Date.now=clock}
}
test('board failure preserves GTFS',async()=>assert.deepEqual((await adapterRows(true)).sources,['THEORETICAL']))
test('reading board does not poll vehicles',async()=>assert.deepEqual(await adapterRows(false),
  {calls:1,sources:['BOARD','THEORETICAL']}))
