import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const bundle = await build({entryPoints:['src/domain/reconcilePassages.ts'],write:false,bundle:true,format:'esm'})
const {reconcilePassages: merge, departureHistory} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const at = seconds => new Date(seconds*1000).toISOString()
const planned = {sourceType:'THEORETICAL',lineId:'A',stopId:'S',physicalStopId:'P',directionId:'0',
  expectedAt:at(60),tripId:'T',scheduleMatchUnique:true}
const early = {...planned, sourceType:'BOARD',tripId:undefined,plannedAt:at(60),expectedAt:at(40),expiresAt:45000,sourceJourney:{marker:'a'}}
test('an early departure stays gone until scheduled time, even across polls',()=>{
  assert.equal(merge([planned,early],39000)[0].tripId,'T')
  assert.deepEqual(merge([planned,early],40000),[])
  const filter = departureHistory()
  filter([planned,early],39000)
  const next = {...planned,tripId:'U',expectedAt:at(90)}
  assert.deepEqual(filter([planned,next],46000),[next])
  assert.deepEqual(merge([planned,{...early,expiresAt:39000}],41000),[planned])
})
test('competing markers cannot multiply a unique departure or identify a vehicle',()=>{
  const other = {...early,sourceJourney:{marker:'b'}}
  const rows = merge([planned,early,other],30000)
  assert.equal(rows.length,1)
  assert.equal(rows[0].expectedAt,early.expectedAt)
  assert.equal(rows[0].sourceJourney,undefined)
  assert.deepEqual(merge([planned,early,{...other,expectedAt:at(43)}],30000),[planned])
  assert.equal(merge([planned,{...planned,tripId:'U'},early],30000).length,3)
})
