import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {readFileSync} from 'node:fs'

async function production(disabled=false) {
  const bundle=await build({stdin:{resolveDir:process.cwd(),contents:[
    'src/engine/httpGps','src/engine/httpBoards','src/domain/vehiclePositioning','src/engine/acquisition'
  ].map(p=>'export * from "./'+p+'"').join('\n')},bundle:true,format:'esm',write:false,
    define:{'import.meta.env':JSON.stringify({PROD:true,VITE_BT_PROD_GPS:true})},
    plugins:disabled?[{name:'disable-http',setup(b){
      b.onLoad({filter:/httpGps\.ts$/},()=>({contents:'export async function pollStopGps(){return []}'}))
    }}]:[]})
  return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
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
async function replay(lib,rt=runtime,alter=()=>{}){
 const scope={}
 let rows,sample
 for(sample of samples){
  Date.now=()=>sample.received
  const d=structuredClone(sample.detail)
  alter(d)
  globalThis.fetch=async url=>Response.json(url.endsWith('/paths')?path:d)
  rows=await lib.pollStopGps(rt,["5441","5444","7091"].map((stopId,i)=>({stopId,sequence:i+1})),[passage],scope)
 }
 return rows
}
test('real Bordeaux observations reach HTTP provider and rendering',async ctx=>{
 const clock=Date.now,fetch=globalThis.fetch
 ctx.after(()=>{Date.now=clock;globalThis.fetch=fetch})
 const visible=async lib=>{
  const rows=await replay(lib)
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
