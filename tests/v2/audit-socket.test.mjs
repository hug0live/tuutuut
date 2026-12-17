import test from 'node:test'
import assert from 'node:assert/strict'
import {engine, profiles, now, sample} from './audit-lib.mjs'

const api=await engine(undefined,true)
const iso=delta=>new Date(now+delta).toISOString()
class FakeSocket {
  sent=[]
  send(data){this.sent.push(data)}
  close(){this.closed=true}
  emit(frame){this.onmessage({data:JSON.stringify(frame)})}
}
function setup(profile,lib=api) {
  const {link}=sample(profile)
  const sockets=[]
  let time=now
  const stream=new lib.DevelopmentBoardSocket(link,
    {direction:'0',destination:'T',stopId:'P',ref:'P',budget:60000},
    {open:()=>{const s=new FakeSocket();sockets.push(s);return s},
      subscribe:s=>s.send('test subscription'),decode:JSON.parse},()=>time)
  const provider=new lib.QualifiedProvider(link.networkId,stream.access)
  const read=()=>provider.getPassages(link.route,'P',time,stream.access.board(link.route,'P','0',time),'0')
  const frame={channel:'stopDepartures',revision:'r',networkId:link.networkId,lineId:link.lineId,
    full:true,sequence:5,data:{at:iso(0),stopPointRef:'P',departures:[{stopRef:'P',destination:'T',
    lineId:link.lineId,lineNetworkId:link.networkId,realtime:true,expectedTime:iso(90000),callStatus:'SCHEDULED'}]}}
  return {stream,read,sockets,frame,tick:delta=>time=now+delta}
}
for(const profile of profiles) test('dev socket, replacement, reconnect, late frame '+profile[0],()=>{
  const {stream,read,sockets,frame,tick}=setup(profile)
  stream.connect()
  const a=sockets[0]
  a.onopen()
  assert.equal(a.sent.length,1)
  a.emit(frame)
  assert.equal(read()[0]?.sourceType,'BOARD')
  a.emit({...frame,sequence:6,data:{...frame.data,departures:[]}})
  assert.equal(read().length,0)
  stream.connect()
  assert.ok(a.closed)
  const b=sockets[1]
  b.onopen()
  a.emit(frame)
  assert.equal(read().length,0)
  b.emit(frame)
  assert.equal(read().length,1)
  tick(60000)
  assert.equal(read().length,0)
  b.onclose()
  assert.equal(read().length,0)
})
for (const patch of [{sequence:8},{full:false},{revision:'other'},{networkId:4},{channel:'markers'}])
  test('withdraw on discontinuity '+JSON.stringify(patch),()=>{
    const {stream,read,sockets,frame}=setup(profiles[0])
    stream.connect()
    const s=sockets[0]
    s.onopen()
    s.emit(frame)
    assert.equal(read().length,1)
    s.emit({...frame,sequence:6,...patch})
    assert.equal(read().length,0)
    assert.ok(s.closed)
  })
test('clock rollback requires resubscription',()=>{
  const {stream,read,sockets,frame,tick}=setup(profiles[0])
  stream.connect()
  const s=sockets[0]
  s.onopen()
  s.emit(frame)
  tick(3)
  assert.equal(read().length,1)
  tick(2)
  assert.equal(read().length,0)
  assert.ok(s.closed)
})
test('disabled outside dev',async()=>{
  const {stream,sockets}=setup(profiles[0],await engine())
  assert.throws(()=>stream.connect(),/DEV_ONLY/)
  assert.equal(sockets.length,0)
})

test('socket admission shares the board tolerance and first receipt expiry',()=>{
  const {stream,read,sockets,frame,tick}=setup(profiles[0])
  stream.connect()
  const s=sockets[0]
  s.onopen()
  frame.data.at=iso(2000)
  s.emit(frame)
  assert.equal(read()[0]?.expiresAt, now+60000)
  tick(59000)
  s.emit({...frame,sequence:6})
  assert.equal(read()[0]?.expiresAt, now+60000)
  tick(60000)
  assert.equal(read().length,0)
})
