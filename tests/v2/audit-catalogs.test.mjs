import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {engine} from './audit-lib.mjs'

const api=await engine()
// Independently read from the four stop_times.txt rows, Paris local time.
const sourceCalls={
  HOVIA:['1976_1000014_A_VE.PG_094700',18,'10:14:00'],
  DEMOR:['1976_1000014_A_PG.VE_095100',18,'10:18:00'],
  '3722':['t_268435577_12',21,'10:03:10'],
  '3721':['t_268435641_12',7,'10:02:30'],
}
const day=Date.parse('2026-12-12T10:00:00+01:00')
for(const [networkId,name,id,digest] of [
  [101,'t2c','A','1e88ce6cc4ac7771bb6e8cf98f6faf4deca63dea31e17ab9a014ad2f11522516'],
  [4,'tbm','59','04f6cc70fc4987703695992fea4ca57b0e4f228014af51deb2edcec27b3e4c24'],
]) {
  test(name+' official GTFS tram A both directions',async()=>{
    const data=JSON.parse(await readFile('src/'+name+'BusCatalog.json','utf8'))
    assert.equal(data.source.archiveSha256,digest)
    assert.equal(data.source.timezone,'Europe/Paris')
    const line=data.lines.find(l=>l.id===id)
    assert.equal(line.shortName,'A')
    assert.equal(line.routeType,'0')
    const adapter=api.createTransportAdapter({networkId,catalogUrl:'catalog'})
    const previous=globalThis.fetch,clock=Date.now
    try {
      globalThis.fetch=async url=>{
        assert.equal(url,'catalog')
        return {ok:true,json:async()=>data}
      }
      Date.now=()=>day
      for(const directionId of ['0','1']) {
        const variants=line.patterns.filter(p=>p.directionId===directionId)
        assert.ok(new Set(variants.map(p=>JSON.stringify(p.stopIds))).size>1)
        // No guessed vehicle path. Timetabled calls still have an exact platform.
        assert.deepEqual(await adapter.getLineStops(id,directionId),[])
        const stops=variants[0].stopIds
        const stop=stops[Math.floor(stops.length/2)]
        const lines=await adapter.getLinesByStop(stop)
        assert.ok(lines.some(l=>l.id===id && l.directions.some(d=>d.id===directionId)))
        const rows=await adapter.getRealtimePassages(stop,[{lineId:id,directionId}])
        assert.equal(rows.coverage,'AVAILABLE')
        assert.ok(rows.some(r=>r.serviceDate==='20261212'))
        for(const r of rows){
          assert.ok(r.tripId && Number.isInteger(r.stopSequence))
          assert.equal(r.sourceType,'THEORETICAL')
          assert.equal(r.directionId,directionId)
          assert.equal(r.lineId,id)
          assert.ok(Date.parse(r.expectedAt)>day)
        }
        const [trip,sequence,local]=sourceCalls[stop]
        assert.equal(rows[0].tripId,trip)
        assert.equal(rows[0].stopSequence,sequence)
        assert.equal(Date.parse(rows[0].expectedAt), Date.parse('2026-12-12T'+local+'+01:00'))
        console.log(name,directionId,stop,rows.length,trip,rows[0].expectedAt)
      }
    } finally {adapter.invalidate();globalThis.fetch=previous;Date.now=clock}
  })
}
