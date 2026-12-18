import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {readFileSync} from 'node:fs'

let serial=0
async function production(disabled=false) {
  const bundle=await build({stdin:{resolveDir:process.cwd(),contents:[
    'src/services/api/adapters/transportAdapter','src/engine/httpGps','src/engine/httpBoards','src/domain/vehiclePositioning','src/engine/acquisition'
  ].map(p=>'export * from "./'+p+'"').join('\n')},bundle:true,format:'esm',write:false,
    define:{'import.meta.env':JSON.stringify({PROD:true,VITE_BT_PROD_GPS:true})},
    plugins:disabled?[{name:'disable-http',setup(b){
      b.onLoad({filter:/httpGps\.ts$/},()=>({contents:'export async function pollStopGps(){return []}'}))
    }}]:[]})
  return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64')+'#'+(++serial))
}
const api=await production()
const {samples}=JSON.parse(readFileSync('tests/v2/fixtures/tbm-gps-r5.json'))
const first=samples[0].detail
const trip=first.journeyRef.split(':').at(-1)
const shapes=JSON.parse(readFileSync('src/engine/tbmGps.json'))
const path={path:{p:shapes.shapes[shapes.trips[trip]].points}}
const data=JSON.parse(readFileSync('src/tbmBusCatalog.json'))
const line=data.lines.find(l=>l.id==='59')
const t=data.theoreticalTimetables
for(const [k,rows] of Object.entries(t.events)){
 if(!k.startsWith('59|'))delete t.events[k]
 else for(const r of rows)r[1]=t.tripIds[r[1]]
}
const runtime={theoreticalTimetables:t,lineById:new Map([['59',line]]),
 stopById:new Map(data.stops.map(s=>[s.id,s])),logicalStopMemberIdsById:new Map()}
const target=first.calls.at(-1)
const passage={sourceType:'BOARD',lineId:'59',directionId:'1',physicalStopId:'7091',
 destination:first.destination,plannedAt:target.aimedTime,expectedAt:target.expectedTime,
 expiresAt:samples[0].received+60000,sourceJourney:{networkId:4,lineId:42,marker:first.id,
 networkRef:'TBM',stopRef:target.stopRef}}
async function replay(lib,rt=runtime,alter=()=>{},throughAdapter=false){
 const adapter=throughAdapter && lib.createTransportAdapter({networkId:4,catalogUrl:'catalog',source:{}})
 const {tripIds,...expanded}=t
 const catalog={lines:[line],stops:data.stops,theoreticalTimetables:expanded,source:{timezone:'Europe/Paris'}}
 const scope={}
 let rows,sample
 for(sample of samples){
  Date.now=()=>sample.received
  const d=structuredClone(sample.detail)
  alter(d)
  globalThis.fetch=async url=>url==='catalog'?{ok:true,json:async()=>catalog}:Response.json(url.endsWith('/paths')?path:d)
  if(adapter){
    rows=await adapter.getRealtimeVehicles('59','1','7091',undefined,scope,[passage])
    continue
  }
  rows=await lib.pollStopGps(rt,["5441","5444","7091"].map((stopId,i)=>({stopId,sequence:i+1})),[passage],scope)
 }
 return rows
}
test('real Bordeaux observations reach HTTP provider and rendering',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const visible=async lib=>{
  const rows=await replay(lib,runtime,()=>{},true)
  assert.equal(rows.length,1)
  assert.ok(lib.isVehicleVisible(rows[0],new Set(['5441','5444','7091']),'7091',Date.now()))
  assert.equal(lib.positionVehicles(rows,{projectedStops:rows.lineStops.map((s,i)=>({...s,x:i})),lineY:1}).length,1)
 }
 await visible(api)
 await assert.rejects(visible(await production(true)),{code:'ERR_ASSERTION'})
})
test('rate limit expires and is scoped to the endpoint',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 let now=samples[0].received,n=0
 Date.now=()=>now
 globalThis.fetch=async()=>{n++;return new Response('',{status:429,headers:{'Retry-After':'2'}})}
 const lib=await production()
 const poll=(marker)=>lib.pollStopGps(runtime,[],[{...passage,sourceJourney:{...passage.sourceJourney,marker}}],{})
 await poll('a').catch(()=>{})
 await poll('a').catch(()=>{})
 assert.equal(n,1)
 await poll('b').catch(()=>{})
 assert.equal(n,2)
 now+=2000
 await poll('a').catch(()=>{})
 assert.equal(n,3)
})
test('same-day GPS needs a matching active service, mode, direction and occurrence',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 for(const alter of [d=>d.vehicle.type='BUS',d=>d.direction='OUTBOUND',d=>d.journeyRef+='x',d=>d.calls.at(-1).stopOrder++])
   assert.equal((await replay(await production(),runtime,alter)).length,0)
 const inactive={...t,services:t.services.map(s=>({...s,days:'0000000'})),exceptions:{}}
 assert.equal((await replay(await production(),{...runtime,theoreticalTimetables:inactive})).length,0)
})
test('HTTP board checks line mode and actual platform before OK',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 Date.now=()=>samples[0].received
 const at=new Date(Date.now()).toISOString()
 const ref=target.stopRef
 for(const [type,stopPoints,status] of [['BUS',[{ref}],'INVALID'],['TRAMWAY',[],'INVALID'],['TRAMWAY',[{ref}],'OK']]){
   const lib=await production()
   globalThis.fetch=async url=>Response.json(url.includes('networks/')?
     {id:4,ref:'TBM',countryCode:'FR',timezone:'Europe/Paris',lines:[{id:42,type,references:['TBM:Line:59'],archivedAt:null}]}:
     url.endsWith('alerts')?{at,items:[]}:{at,stop:{networkId:4,stopPoints},stopPointRef:ref,departures:[]})
   const result=await lib.httpPassages(runtime,4,'59','7091','1',['59'])
   assert.equal(result.reception.status,status)
 }
})
test('near-stop fix needs reconfirmation, distant fix retains full budget',async()=>{
 const {outputFiles}=await build({entryPoints:['src/engine/devGps.ts'],bundle:true,format:'esm',write:false,define:{'import.meta.env':'{}'}})
 const {positionDeadline}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
 assert.equal(positionDeadline(0,11),6000)
 assert.equal(positionDeadline(0,500),60000)
})
test('after midnight keeps previous service and exact stop order',()=>{
 const call=first.calls.at(-1), now=Date.parse(call.aimedTime)
 const day=new Date(now-86400000).toISOString().slice(0,10)
 const d={...first,serviceDate:day}
 const seconds=(now-Date.parse(day+'T00:00:00+01:00'))/1000
 const timetable={services:[{days:'1111111',startDate:'20261201',endDate:'20261231'}],
   exceptions:{},events:{'59|1|7091':[[0,trip,call.stopOrder,seconds,null]]}}
 const rt={...runtime,theoreticalTimetables:timetable}
 assert.equal(api.serviceMatches(rt,passage,d,call,now),true)
 timetable.exceptions[day.replaceAll('-','')]={add:[],remove:[0]}
 assert.equal(api.serviceMatches(rt,passage,d,call,now),false)
})
test('Retry-After HTTP date blocks only the matching network and path, then returns data',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 let now=Math.floor(samples[0].received/1000)*1000, calls=0
 Date.now=()=>now
 const requests=new api.Requests('/api/bus-tracker')
 globalThis.fetch=async()=>++calls===1
   ? new Response('',{status:429,headers:{'Retry-After':new Date(now+3000).toUTCString()}})
   : Response.json({id:first.id})
 const get=network=>requests.get('vehicle-journeys/'+first.id,network,0)
 await assert.rejects(get('4'),/HTTP_429/)
 await assert.rejects(get('4'),/SUSPENDED/)
 assert.equal((await get('91')).id,first.id)
 now+=3000
 assert.equal((await get('4')).id,first.id)
 assert.equal(calls,3)
})
test('T1 Perrache: a platform change after the target allows GPS from the first fix',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 // Production relay, 15 Dec 2026. GTFS subset retains the complete trip.
 const {samples,path,line,stops,timetable}=JSON.parse(readFileSync('tests/v2/fixtures/tcl-perrache-20261215.json'))
 const rt={lineById:new Map([[line.id,line]]),stopById:new Map(stops.map(s=>[s.id,s])),theoreticalTimetables:timetable}
 const run=async (mutate, visibleOnFirst = false)=>{
  const lib=await production(),scope={}
  let rows
  for(const {received,board,at,detail} of samples){
   Date.now=()=>received
   const raw=structuredClone(detail)
   mutate?.(raw)
   globalThis.fetch=async url=>Response.json(url.endsWith('/paths')?path:raw)
   const passage={sourceType:'BOARD',lineId:line.id,physicalStopId:'32103',directionId:'0',
    destination:board.destination,expectedAt:board.expectedTime,plannedAt:board.aimedTime,
    expiresAt:Math.min(Date.parse(at)+60000,Date.parse(board.expectedTime)),
    sourceJourney:{marker:board.journeyId,lineId:board.lineId,networkId:board.lineNetworkId,
     networkRef:'TCL',stopRef:board.stopRef}}
   rows=await lib.pollStopGps(rt,[],[passage],scope)
   if(received===samples[0].received) assert.equal(rows.length,Number(visibleOnFirst))
  }
  return rows
 }
 const rows=await run(undefined, true)
 assert.equal(rows.length,1)
 assert.equal(rows[0].vehicleId,String(samples[1].detail.vehicle.id))
 assert.ok(api.isVehicleVisible(rows[0],new Set(rows.courseRoutes[0].stops.map(s=>s.stopId)),'32103',Date.now()))
 // BT has advanced the calls by one platform while the recorded fix
 // still lies between Hôtel Région and Sainte-Blandine.
 const upstream=await run(d=>d.calls.shift(), true)
 assert.equal(upstream.length,1)
 assert.equal(upstream[0].stopIdPrevious,'34875')
 assert.equal(upstream[0].stopIdNext,'34836')
 assert.equal((await run(d=>{d.calls.shift();d.position.latitude+=0.1})).length,0)
 for(const index of [0,1,2]){
  const rejected=await run(d=>{d.calls[index].stopRef=d.calls[11].stopRef})
  assert.equal(rejected.length,0)
 }
})
test('Stalingrad: the first trip starts at Le Haillan and must not hide tram 2517 before Pin Galant',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const {samples,path,line,stops,timetable,at}=JSON.parse(readFileSync('tests/v2/fixtures/tbm-stalingrad-20261215.json'))
 const rt={lineById:new Map([[line.id,line]]),stopById:new Map(stops.map(s=>[s.id,s])),theoreticalTimetables:timetable}
 const lib=await production(),scope={}
 let rows
 for(const pair of [samples.slice(0,2),samples.slice(2)]){
  Date.now=()=>pair[1].received
  globalThis.fetch=async url=>Response.json(url.endsWith('/paths')?path:
    pair.find(x=>decodeURIComponent(url).endsWith(x.detail.id)).detail)
  const passages=pair.map(({board})=>({sourceType:'BOARD',lineId:line.id,physicalStopId:'3711',directionId:'1',
    destination:board.destination,expectedAt:board.expectedTime,plannedAt:board.aimedTime,
    expiresAt:Math.min(Date.parse(at)+60000,Date.parse(board.expectedTime)),
    sourceJourney:{marker:board.journeyId,lineId:board.lineId,networkId:board.lineNetworkId,
     networkRef:'TBM',stopRef:board.stopRef}}))
  rows=await lib.pollStopGps(rt,[],passages,scope)
 }
 const vehicle=rows.find(v=>v.vehicleId===String(samples[1].detail.vehicle.id))
 assert.ok(vehicle)
 const route=rows.courseRoutes.find(r=>r.passage.sourceJourney.marker===samples[0].detail.id).stops
 assert.equal(route[0].stopId,'7337')
 assert.ok(lib.isVehicleVisible(vehicle,new Set(route.map(s=>s.stopId)),'3711',Date.now()))
})

test('COMPUTED is an identified BT estimate, distinct from GPS and never extrapolated',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const lib=await production()
 const [v]=await replay(lib,runtime,d=>{d.position.type='COMPUTED'})
 assert.equal(v.positionType,'COMPUTED')
 const at=Date.parse(v.timestamp)
 assert.equal(lib.isVehicleFresh(v,at+45000),false)
 assert.ok(lib.isVehicleFresh(v,Date.now()))
 const unknown=await replay(await production(),runtime,d=>{d.position.type='UNKNOWN'})
 assert.equal(unknown.length,0)
})
test('two watches share BT detail and shape across a stale repeat and a 60 s renewal', async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const {samples,path,line,stops,timetable}=JSON.parse(readFileSync('tests/v2/fixtures/tcl-perrache-20261215.json'))
 const rt={lineById:new Map([[line.id,line]]),stopById:new Map(stops.map(s=>[s.id,s])),theoreticalTimetables:timetable}
 const lib=await production(), scopes=[{},{}]
 const start=Date.parse(samples[0].detail.position.recordedAt)
 let details=0,paths=0
 for(const seconds of [35,70,95]){
  const raw=structuredClone(samples[seconds===95?1:0].detail)
  if(seconds===95)raw.position.recordedAt=new Date(start+60000).toISOString()
  Date.now=()=>start+seconds*1000
  globalThis.fetch=async url=>{
   if(url.endsWith('/paths')){paths++;return Response.json(path)}
   details++;return Response.json(raw)
  }
  const results=await Promise.all(scopes.map((scope,i)=>{
   const call=raw.calls[i+1]
   const row={sourceType:'BOARD',lineId:line.id,physicalStopId:call.stopRef.split(':').at(-1),
     directionId:'0',destination:raw.destination,expectedAt:call.expectedTime,plannedAt:call.aimedTime,
     expiresAt:Date.now()+60000,sourceJourney:{marker:raw.id,lineId:raw.lineId,networkId:raw.networkId,
       networkRef:'TCL',stopRef:call.stopRef}}
   return lib.pollStopGps(rt,[],[row],scope)
  }))
  for(const rows of results)assert.equal(rows.length,Number(seconds!==70))
 }
 assert.equal(details,3)
 assert.equal(paths,2)
})

test('BR60 real board forecasts qualify only for the selected Perrache platform', async ctx => {
 const clock = Date.now, fetch = globalThis.fetch
 ctx.after(() => { Date.now = clock; globalThis.fetch = fetch })
 const { network, board, alert, line } = JSON.parse(readFileSync('tests/v2/fixtures/tcl-br60-20261217.json'))
 Date.now = () => Date.parse(board.at) + 1000
 const stop = 'stop-group:station:S20152'
 const rt = {
  lineById: new Map([[line.id, line]]),
  logicalStopMemberIdsById: new Map([[stop, ['10352', '47216']]]),
  physicalStopParentById: new Map([['10352', 'S20152'], ['47216', 'S20152']]),
 }
 const run = async data => {
  const lib = await production()
  globalThis.fetch = async url => Response.json(url.includes('/networks/') ? network : url.endsWith('/alerts') ? alert : data)
  return lib.httpPassages(rt, 91, line.id, stop, '1', [line.id])
 }
 const rows = await run(board)
 assert.equal(rows.reception.status, 'OK')
 assert.deepEqual(rows.map(row => [row.physicalStopId, row.destination, row.expectedAt]), [
  ['10352', 'Perrache', '2026-12-17T16:23:53+01:00'],
  ['10352', 'Perrache', '2026-12-17T16:46:53+01:00'],
 ])
 const wrongPlatform = structuredClone(board)
 wrongPlatform.stop.stopPoints = wrongPlatform.stop.stopPoints.filter(point => !point.ref.endsWith(':10352'))
 const rejected = await run(wrongPlatform)
 assert.equal(rejected.reception.status, 'INVALID')
 assert.equal(rejected.length, 0)
})

test('BR60 diagnostic separates board clock, alert clock, active alerts and platform rejections', async ctx => {
 const clock = Date.now, fetch = globalThis.fetch
 ctx.after(() => { Date.now = clock; globalThis.fetch = fetch })
 const fixture = JSON.parse(readFileSync('tests/v2/fixtures/tcl-br60-20261217.json'))
 const now = Date.parse(fixture.board.at) + 1000
 Date.now = () => now
 const at = delta => new Date(now + delta).toISOString()
 const stop = 'stop-group:station:S20152'
 const cases = [
  ['OK', ({board, alert}) => { board.at = at(755); alert.at = at(749) }],
  ['OK', ({board, alert}) => { board.at = at(2000); alert.at = at(2000) }],
  ['BOARD_FUTURE', ({board}) => { board.at = at(2001) }],
  ['BOARD_STALE', ({board}) => { board.at = at(-60000) }],
  ['BOARD_INVALID_TIMESTAMP', ({board}) => { board.at = 'invalid' }],
  ['ALERTS_FUTURE', ({alert}) => { alert.at = at(2001) }],
  ['ALERTS_STALE', ({alert}) => { alert.at = at(-60000) }],
  ['ALERTS_PRESENT', ({alert}) => { alert.items = [{ id: 'notice-1' }] }],
  ['STOP_REFERENCE', ({board}) => { board.stop.ref = 'TCL:StopArea:other' }],
  ['PLATFORM_MISSING', ({board}) => { board.stop.stopPoints = [{ ref: 'TCL:StopPoint:47216' }] }],
  ['PLATFORM_AMBIGUOUS', ({board}) => { board.stop.stopPoints.push({ ref: 'TCL:StopPoint:10352' }) }],
 ]
 for (const [code, mutate] of cases) {
  const values = structuredClone(fixture)
  mutate(values)
  const { network, board, alert, line } = values
  const runtime = {
   lineById: new Map([[line.id, line]]),
   logicalStopMemberIdsById: new Map([[stop, ['10352', '47216']]]),
   physicalStopParentById: new Map([['10352', 'S20152'], ['47216', 'S20152']]),
  }
  const lib = await production()
  const urls = []
  globalThis.fetch = async url => {
   urls.push(url)
   return Response.json(url.includes('/networks/') ? network : url.endsWith('/alerts') ? alert : board,
    { headers: { Date: new Date().toUTCString() } })
  }
  const result = await lib.httpPassages(runtime, 91, line.id, stop, '1', [line.id])
  const valid = code === 'OK'
  assert.equal(result.reception.status, valid ? 'OK' : 'INVALID', code)
  assert.equal(result.length, valid ? 2 : 0, code)
  if (valid) assert.ok(result.every(row => row.expiresAt === now + 60000 && row.publishedAt === board.at))
  const [report] = result.reception.diagnostics
  assert.deepEqual(report.issues.map(issue => issue.code), valid ? [] : [code])
  const source = report.sources.find(row => row.board)
  assert.deepEqual(source.expectedPlatforms, ['TCL:StopPoint:10352'])
  assert.equal(source.board.checkedAt, at(0))
  assert.equal(source.board.budgetMs, 60000)
  assert.equal(source.board.futureToleranceMs, 2000)
  assert.equal(typeof source.board.clock.clientMinusHttpDateMs, 'number')
  assert.ok(source.board.clock.uncertaintyMs >= 500)
  if (code === 'BOARD_FUTURE') {
   assert.equal(source.board.ageMs, -2001)
   assert.equal(source.board.futureByMs, 2001)
  }
  if (code === 'ALERTS_PRESENT') assert.deepEqual(source.alerts.items.map(item => item.id), ['notice-1'])
  assert.equal(urls.length, 3, 'one network lookup, one board and one alert request')
 }
})


test('GPS and COMPUTED accept up to +2 s from HTTP through rendering without extending expiry', async ctx => {
 const clock = Date.now, fetch = globalThis.fetch
 ctx.after(() => { Date.now = clock; globalThis.fetch = fetch })
 for (const [type,budget] of [['GPS',60000],['COMPUTED',45000]]) {
  for (const [offset,valid] of [[755,true],[2000,true],[2001,false],[-budget,false]]) {
   const lib = await production()
   const rows = await replay(lib, runtime, d => {
    d.position.type = type
    d.position.recordedAt = new Date(Date.now() + offset).toISOString()
   }, true)
   const label = type + ' ' + offset
   assert.equal(rows.length, valid ? 1 : 0, label)
   assert.equal(lib.isVehicleFresh({positionType:type, timestamp:new Date(Date.now()+offset).toISOString()},Date.now()), valid, label)
   if (valid) {
    const [v] = rows
    assert.equal(Date.parse(v.timestamp), Date.now() + offset)
    assert.ok(v.expiresAt <= Date.now() + budget)
    assert.ok(lib.isVehicleVisible(v,new Set(['5441','5444','7091']),'7091',Date.now()))
    assert.equal(lib.positionVehicles(rows,{projectedStops:rows.lineStops.map((s,i)=>({...s,x:i})),lineY:1}).length,1)
    assert.equal(lib.isVehicleFresh(v,v.expiresAt),false)
   }
  }
 }
})

test('an untracked board still displays a qualified online vehicle and shares requests across watches', async ctx => {
 const clock = Date.now, fetch = globalThis.fetch
 ctx.after(() => { Date.now = clock; globalThis.fetch = fetch })
 const {row: online} = JSON.parse(readFileSync('tests/v2/fixtures/tbm-gps-r5.json'))
 const {tripIds,...expanded} = t
 const catalog = {lines:[line],stops:data.stops,theoreticalTimetables:expanded,source:{timezone:'Europe/Paris'}}
 const network = {id:4,ref:'TBM',countryCode:'FR',timezone:'Europe/Paris',operators:[{id:online.operatorId}],
  lines:[{id:42,type:'TRAMWAY',references:['TBM:Line:59'],archivedAt:null}]}
 const lib = await production()
 const adapter = lib.createTransportAdapter({networkId:4,catalogUrl:'catalog',source:{}})
 const scopes = [{},{}], urls = []
 let rows, current
 for (const sample of samples) {
  current = sample
  Date.now = () => sample.received
  const at = new Date(sample.received).toISOString()
  const call = current.detail.calls.at(-1)
  globalThis.fetch = async url => {
   urls.push(url)
   return Response.json(url === 'catalog' ? catalog : url.includes('/networks/') ? network
    : url.endsWith('/online-vehicles') ? [online, online] : url.endsWith('/paths') ? path
    : url.endsWith('/alerts') ? {at,items:[]} : url.includes('/departures?') ? {
     at, stop:{ref:'TBM:StopArea:TLGARDE',networkId:4,stopPoints:[{ref:call.stopRef}]},
     stopPointRef:call.stopRef, departures:[{...call,lineId:42,lineNetworkId:4,destination:current.detail.destination,
      realtime:true,tracked:sample===samples[1],journeyId:sample===samples[1] ? current.detail.id : undefined}]
    } : current.detail)
  }
  rows = await Promise.all(scopes.map(async scope => {
   const passages = await adapter.getRealtimePassages('7091',[{lineId:'59',directionId:'1'}])
   const board = passages.find(p=>p.sourceType==='BOARD')
   assert.ok(board)
   assert.equal(Boolean(board.sourceJourney), sample===samples[1])
   return adapter.getRealtimeVehicles('59','1','7091',undefined,scope,passages)
  }))
  assert.ok(rows.every(result=>result.length===1))
 }
 assert.ok(rows.every(result=>result[0].vehicleId===String(online.id)))
 assert.equal(urls.filter(u=>u.includes('/networks/')).length,1)
 assert.equal(urls.filter(u=>u.endsWith('/online-vehicles')).length,2)
 assert.equal(urls.filter(u=>u.includes('/vehicle-journeys/')&&!u.endsWith('/paths')).length,2)
 assert.equal(urls.filter(u=>u.endsWith('/paths')).length,2)
})

test('the line list confirms no position without the correct vehicle, direction, course and upcoming call',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const {row:online}=JSON.parse(readFileSync('tests/v2/fixtures/tbm-gps-r5.json'))
 const sample=samples[1]
 Date.now=()=>sample.received
 for(const [name,mutate] of [
  ['qualified',d=>{}],['identity',d=>d.vehicle.id++],['line',d=>d.lineId++],
  ['direction',d=>d.direction='OUTBOUND'],['course',d=>d.journeyRef+='x'],
  ['past call',d=>d.calls.at(-1).expectedTime=new Date(sample.received-1).toISOString()],
  ['missing stop',d=>d.calls.pop()],['cancelled',d=>d.calls.at(-1).callStatus='CANCELLED'],
 ]){
  const lib=await production()
  const d=structuredClone(sample.detail)
  d.position.type='COMPUTED'
  mutate(d)
  let shapes=0
  globalThis.fetch=async url=>{
   if(url.endsWith('/paths')){shapes++;return Response.json(path)}
   return Response.json(url.includes('/networks/')?{
    id:4,ref:'TBM',countryCode:'FR',timezone:'Europe/Paris',operators:[{id:online.operatorId}],
    lines:[{id:42,type:'TRAMWAY',references:['TBM:Line:59'],archivedAt:null}]
   }:url.endsWith('/online-vehicles')?[online]:d)
  }
  const rows=await lib.pollStopGps(runtime,[],[],{},undefined,{networkId:4,route:'59',directionId:'1',stopId:'7091'})
  assert.equal(rows.length,Number(name==='qualified'),name)
  assert.equal(shapes,Number(name==='qualified'),name)
  if(rows.length){
   assert.equal(rows[0].positionType,'COMPUTED')
   assert.ok(lib.isVehicleVisible(rows[0],new Set(rows.lineStops.map(s=>s.stopId)),'7091',sample.received))
   assert.equal(rows.courseRoutes.length,0)
  }
 }
})

test('Clermont map observations supply either position type on the first fix without a board',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const {network,online,detail,shape,line,stops,timetable}=JSON.parse(readFileSync('tests/v2/fixtures/t2c-map-20261217.json'))
 const now=Date.parse(detail.position.recordedAt)+5000
 Date.now=()=>now
 const runtime={lineById:new Map([[line.id,line]]),stopById:new Map(stops.map(s=>[s.id,s])),
  logicalStopMemberIdsById:new Map(),theoreticalTimetables:timetable}
 assert.equal(detail.position.type,'COMPUTED')
 for (const type of ['COMPUTED','GPS']) {
  const lib=await production()
  const position={...detail.position,type}
  globalThis.fetch=async url=>Response.json(url.includes('/networks/')?network:url.endsWith('/online-vehicles')?[online]:
   url.endsWith('/paths')?shape:{...detail,position})
  const rows=await lib.pollStopGps(runtime,[],[],{},undefined,{networkId:101,route:'A',directionId:'1',stopId:'HOVIR'})
  assert.equal(rows.length,1)
  assert.equal(rows[0].vehicleId,String(online.id))
  assert.equal(rows[0].positionType,type)
  assert.equal(rows[0].timestamp,new Date(position.recordedAt).toISOString())
  assert.ok(lib.isVehicleVisible(rows[0],new Set(rows.lineStops.map(s=>s.stopId)),'HOVIR',now))
 }
})

test('Lyon T1 displays the first qualified fix from a listed vehicle without a board marker',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const {samples,path,line,stops,timetable}=JSON.parse(readFileSync('tests/v2/fixtures/tcl-perrache-20261215.json'))
 const runtime={lineById:new Map([[line.id,line]]),stopById:new Map(stops.map(s=>[s.id,s])),
  logicalStopMemberIdsById:new Map(),theoreticalTimetables:timetable}
 const lib=await production(),scope={}
 let rows
 for(const {received,detail} of samples){
  Date.now=()=>received
  const listing={id:detail.vehicle.id, ref:'TCL:Vehicle:'+detail.vehicle.id,networkId:91,type:'TRAMWAY',archivedAt:null,
   activity:{status:'online',lineId:detail.lineId,markerId:detail.id,position:detail.position}}
  globalThis.fetch=async url=>Response.json(url.includes('/networks/')?{
   id:91,ref:'TCL',countryCode:'FR',timezone:'Europe/Paris',operators:[],
   lines:[{id:detail.lineId,references:['TCL:Line:'+line.id],archivedAt:null,type:'TRAMWAY'}]
  }:url.endsWith('/online-vehicles')?[listing]:url.endsWith('/paths')?path:detail)
  rows=await lib.pollStopGps(runtime,[],[],scope,undefined,{networkId:91,route:line.id,directionId:'0',stopId:'32103'})
  assert.equal(rows.length,1)
  assert.equal(rows[0].timestamp,new Date(detail.position.recordedAt).toISOString())
 }
 assert.equal(rows.length,1)
 assert.equal(rows[0].positionType,'GPS')
 assert.ok(lib.isVehicleVisible(rows[0],new Set(rows.lineStops.map(s=>s.stopId)),'32103',Date.now()))
})

test('BR60 bus 2740 is visible on the first fix and tracks repeats, expiry and movement', async ctx => {
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const {samples,line,stops,timetable,path}=JSON.parse(readFileSync('tests/v2/fixtures/tcl-br60-vehicle-20261218.json'))
 const rt={lineById:new Map([[line.id,line]]),stopById:new Map(stops.map(s=>[s.id,s])),theoreticalTimetables:timetable}
 const lib=await production(),scope={}
 const outcomes=['GPS_INITIAL_FIX','GPS_REPEATED_FIX','POSITION_STALE','GPS_MOVEMENT_CONFIRMED','POSITION_STALE']
 let first
 for (const [i,{received,detail,board,at}] of samples.entries()) {
  Date.now=()=>received
  globalThis.fetch=async url=>Response.json(url.endsWith('/paths')?path:detail)
  const passage={sourceType:'BOARD',lineId:line.id,physicalStopId:'10352',directionId:'1',
    destination:'Perrache',expectedAt:board.expectedTime,plannedAt:board.aimedTime,
    expiresAt:Math.min(Date.parse(at)+60000,Date.parse(board.expectedTime)),
    sourceJourney:{marker:detail.id,networkId:91,lineId:board.lineId,networkRef:'TCL',stopRef:board.stopRef}}
  const rows=await lib.pollStopGps(rt,[],[passage],scope)
  const [trace]=rows.vehicleDiagnostic.traces
  assert.equal(trace.number,'2740')
  assert.equal(trace.observed.recordedAt,detail.position.recordedAt)
  assert.ok(trace.checks.some(check=>check.code===outcomes[i]))
  assert.equal(rows.length,Number([0,1,3].includes(i)))
  if(i===0) first=rows[0]
  if(i===1) assert.deepEqual(rows[0],first)
  if(rows.length) {
   const projection={projectedStops:rows.courseRoutes[0].stops.map((stop,i)=>({...stop,x:i})),lineY:1}
   assert.equal(lib.positionVehicles(rows,projection).length,1)
  }
 }
})

test('BR60 2744 on the published path is visible and off-path rejection reports the measured distance', async ctx => {
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const {at,detail,paths,boardAt,passage:realtime,line,stops,timetable}=JSON.parse(
  readFileSync('tests/v2/fixtures/tcl-br60-2744-20261218.json'))
 const rt={lineById:new Map([[line.id,line]]),stopById:new Map(stops.map(s=>[s.id,s])),theoreticalTimetables:timetable}
 const passage={sourceType:'BOARD',lineId:line.id,physicalStopId:'10352',directionId:'1',
  destination:realtime.destination,expectedAt:realtime.expectedTime,plannedAt:realtime.aimedTime,
  expiresAt:Date.parse(boardAt)+60000,
  sourceJourney:{marker:detail.id,networkId:91,lineId:realtime.lineId,networkRef:'TCL',stopRef:realtime.stopRef}}
 Date.now=()=>Date.parse(at)
 for (const latitude of [detail.position.latitude,detail.position.latitude+0.001]) {
  const d={...detail,position:{...detail.position,latitude}}
  globalThis.fetch=async url=>Response.json(url.endsWith('/paths')?paths:d)
  const lib=await production()
  const rows=await lib.pollStopGps(rt,[],[passage],{})
  const [trace]=rows.vehicleDiagnostic.traces
  assert.equal(trace.number,'2744')
  assert.equal(trace.observed.pathRef,detail.pathRef)
  assert.equal(trace.observed.latitude,latitude)
  assert.equal(trace.observed.longitude,detail.position.longitude)
  assert.equal(trace.approaches[0].at(-1),'10352')
  if (latitude===detail.position.latitude) {
   assert.equal(rows.length,1)
   const projection={projectedStops:rows.courseRoutes[0].stops.map((stop,i)=>({...stop,x:i})),lineY:1}
   assert.equal(lib.positionVehicles(rows,projection).length,1)
   continue
  }
  assert.equal(rows.length,0)
  const evidence=trace.checks.find(c=>c.code==='GEOMETRY_POSITION_OFF_PATH').details
  assert.equal(evidence.radiusM,25)
  assert.equal(evidence.pathPointCount,paths.path.p.length)
  assert.equal(evidence.pathRef,detail.pathRef)
  assert.equal(evidence.targetStopRef,'TCL:StopPoint:10352')
  assert.ok(evidence.distanceM>100&&evidence.distanceM<130,JSON.stringify(evidence))
  assert.deepEqual(evidence.nearestSegment,paths.path.p.slice(evidence.nearestSegmentIndex,evidence.nearestSegmentIndex+2)
   .map(([latitude,longitude])=>({latitude,longitude})))
 }
})
