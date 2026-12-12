import {test} from 'node:test'
import assert from 'node:assert/strict'
import {engine, profiles, published, sample, now} from './audit-lib.mjs'

const api = await engine()
for(const profile of profiles) {
  test('provider '+profile[0]+' publishes only fresh qualified GPS',async()=>{
    const rows = await published(api,profile)
    assert.equal(rows.length,1)
    assert.equal(rows[0].lineId,profile[2])
    assert.equal(rows[0].directionId,'0')
    assert.equal(rows[0].expiresAt,now+33500)
    assert.equal(rows[0].progressBetweenStops,220/900)
    for (const change of [
      ({proof})=>proof.position.type='COMPUTED',
      ({proof})=>proof.window=[now-60000,now-60000],
      ({proof})=>proof.direction='1',
      ({proof})=>proof.served=false,
      ({proof})=>proof.certified=false,
    ]) assert.deepEqual(await published(api,profile,change),[])
  })
}
for (const date of ['2020-12-11','2026-12-10','2026-12-12'])
  test('reject foreign service day '+date,async()=>{
    assert.deepEqual(await published(api,profiles[0],({proof})=>proof.serviceDate=date),[])
  })
test('reject target beyond shape despite matching supplied distances',async()=>{
  assert.deepEqual(await published(api,profiles[2],({proof,distances})=>{
    proof.target.x=distances[1]=1500
  }),[])
})
test('reject negative preceding stop',async()=>{
  assert.deepEqual(await published(api,profiles[1],({distances})=>distances[0]=-1),[])
})
test('session withdraws at crossing including cache and history',()=>{
  const {proof,route}=sample()
  const session=new api.LiveSession(route), g=session.connect('r')
  session.receive(g,'r',[proof],now,true)
  assert.equal(session.current(now+33499).points.length,1)
  assert.equal(session.current(now+33500).points.length,0)
  for(const store of [session.events.cache,session.events.history]) assert.equal(store.get(g)?.length??0,0)
})
for (const patch of [{vehicleId:2,ref:'V2'},{markerId:'M2'},{journeyRef:'C2'}])
  for(const reverse of [true,false])
    test('delta quarantine '+JSON.stringify(patch)+' reverse='+reverse,()=>{
      const {proof,route}=sample()
      const s=new api.LiveSession(route),g=s.connect('r')
      const a=[proof,{...proof,...patch}]
      if(reverse) a.reverse()
      s.receive(g,'r',[a[0]],now,true)
      assert.equal(s.current(now).points.length,1)
      s.receive(g,'r',[a[1]],now,false)
      assert.equal(s.current(now).points.length,0)
      s.receive(g,'r',[a[0]],now+1,false)
      assert.equal(s.current(now+1).points.length,0)
      s.receive(g,'r',[proof],now+2,true)
      assert.equal(s.current(now+2).points.length,1)
    })
test('overnight service requires a dated occurrence interval',()=>{
  const time=Date.parse('2026-12-11T23:10:00Z')
  const {route,proof}=sample(profiles[0],time)
  const s=new api.LiveSession(route)
  assert.equal(s.accept(proof,time).admitted,false)
  const serviceWindow={date:'2026-12-11',journeyRef:'C',start:time-1200000,end:time+5000}
  assert.equal(s.accept({...proof,serviceWindow},time).admitted,true)
  assert.equal(s.current(time+5000).points.length,0)
})
test('a multi-year attestation cannot revive a 2020 service',async()=>{
  assert.deepEqual(await published(api,profiles[0],({proof})=>{
    proof.serviceDate='2020-12-11'
    proof.serviceWindow={date:proof.serviceDate,journeyRef:'C',start:Date.parse('2020-12-11T21:00Z'),end:now+1000}
  }),[])
})
for (const profile of profiles) {
  test('batch collision, A B A, late messages and clock rollback '+profile[0],()=>{
    const {proof,route}=sample(profile)
    const s=new api.LiveSession(route), first=s.connect('A')
    const other={...proof,markerId:'other',vehicleId:3,ref:'V3'}
    const conflict={...proof,vehicleId:2,ref:'V2'}
    for (const rows of [[proof,conflict,other],[conflict,proof,other]]) {
      s.receive(first,'A',rows,now,true)
      assert.deepEqual(s.current(now).points.map(p=>p.proof.vehicleId),[3])
    }
    const b=s.connect('B')
    const a=s.connect('A')
    for (const [generation,revision] of [[first,'A'],[b,'B']]) s.receive(generation,revision,[proof],now,true)
    s.receive(a,'A',[proof],now,false)
    assert.equal(s.current(now).points.length,0)
    s.receive(a,'A',[proof],now,true)
    assert.equal(s.current(now).points.length,1)
    assert.equal(s.current(now-1).points.length,0)
    assert.equal(s.events.cache.size+s.events.history.size+s.tracks.snapshots.size,0)
  })
}
