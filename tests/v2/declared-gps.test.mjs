import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'

const bundle = await build({
  entryPoints: ['src/engine/devGps.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  define: { 'import.meta.env.DEV': 'true', 'import.meta.env.PROD': 'false' },
})
const { approach, observation, DeclaredGps } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const {
  row,
  samples: [a, b],
} = JSON.parse(readFileSync('tests/v2/fixtures/tbm-gps-r5.json'))
const catalog = JSON.parse(readFileSync('src/tbmBusCatalog.json'))
const t = catalog.theoreticalTimetables
for (const [k, rows] of Object.entries(t.events)) {
  if (!k.startsWith('59|')) delete t.events[k]
  else for (const e of rows) e[1] = t.tripIds[e[1]]
}
const runtime = {
  theoreticalTimetables: t,
  archiveSha256: catalog.source.archiveSha256,
  stopById: new Map(catalog.stops.map((s) => [s.id, s])),
  lineById: new Map(catalog.lines.map((l) => [l.id, l])),
  logicalStopMemberIdsById: new Map(),
}
const link = {
  route: '59',
  lineId: 42,
  networkId: 4,
  revision: runtime.archiveSha256,
  mode: 'TRAMWAY',
  until: Date.parse('2026-12-12T23:00Z'),
}
const candidate = { ...row, marker: row.activity.markerId, vehicleId: String(row.id), lineId: 42 }
const stops = approach(runtime, '59', '1', '7091')
const read = (sample, now = sample.received) =>
  observation(runtime, link, '1', stops, candidate, sample.detail, now)

test('Bordeaux A · premier relevé visible, doublon immobile et déplacement confirmé', () => {
  const history = new DeclaredGps()
  const [first] = history.update([read(a)], a.received)
  assert.equal(first.vehicleId, '9380')
  assert.equal(Date.parse(first.timestamp), Date.parse(a.detail.position.recordedAt))
  assert.deepEqual(history.update([read(a)], a.received + 10000), [first])
  const [v] = history.update([read(b)], b.received)
  assert.equal(v.vehicleId, '9380')
  assert.equal(Date.parse(v.timestamp), Date.parse(b.detail.position.recordedAt))
  assert.ok(v.expiresAt <= Date.parse(v.timestamp) + 60000)
  assert.deepEqual(history.update([read(b)], b.received + 1000), [v])
  assert.deepEqual(history.update([read(b)], v.expiresAt), [])
})
test('R5 · futur, limite à 60 s et non-renouvellement', () => {
  const at = Date.parse(a.detail.position.recordedAt)
  assert.equal(read(a, at - 2001), undefined)
  assert.equal(read(a, at + 60000), undefined)
  const h = new DeclaredGps()
  h.update([read(a)], a.received)
  assert.equal(h.update([read(b)], at + 60000).length,1)
})
test('120 s bound movement checks while display still expires at 60 s',()=>{
  const first=read(a),second=read(b)
  for(const age of [98000,119999,120000]){
    const h=new DeclaredGps()
    const old={...first,window: first.window.map(t=>t-(age-(b.received-first.window[0])))}
    old.vehicle={...first.vehicle,timestamp:new Date(old.window[0]).toISOString(),expiresAt:old.window[0]+60000}
    h.update([old],old.window[0]+30000)
    assert.deepEqual(h.update([],old.window[0]+65000),[])
    const checks=[]
    assert.equal(h.update([second],b.received,(_,code)=>checks.push(code)).length,1)
    assert.deepEqual(checks,[age<120000?'GPS_MOVEMENT_CONFIRMED':'GPS_INITIAL_FIX','POSITION_ACCEPTED'])
    assert.deepEqual(h.update([second],second.window[0]+60000),[])
  }
})
test('An incoherent follow-up stays hidden on repeat and a coherent fix restores display', () => {
  for (const [patch, expected] of [
    [{ s: 0 }, 'GPS_CONFIRMATION_BACKWARD'],
    [{ s: 99999 }, 'GPS_CONFIRMATION_SPEED'],
    [{ lat: 0 }, 'GPS_CONFIRMATION_SPEED'],
  ]) {
    const h = new DeclaredGps()
    h.update([read(a)], a.received)
    h.update([], b.received - 1000)
    const bad = { ...read(b), ...patch }
    const checks = []
    const report = (_,code) => checks.push(code)
    assert.deepEqual(h.update([bad], b.received, report), [])
    assert.deepEqual(h.update([bad], b.received + 1000, report), [])
    assert.deepEqual(checks, [expected, expected])
    const corrected = { ...read(b), window: bad.window.map(t => t + 2000) }
    assert.equal(h.update([corrected], b.received + 2000, report).length, 1)
    assert.deepEqual(checks.slice(-2), ['GPS_MOVEMENT_CONFIRMED', 'POSITION_ACCEPTED'])
  }
})

test('A new qualified course begins with its first fix and rejects contradictory timestamps', () => {
  const h = new DeclaredGps()
  h.update([read(a)], a.received)
  const second = { ...read(b), episode: 'nouvelle course' }
  const checks = []
  const report = (_,code) => checks.push(code)
  assert.equal(h.update([second], b.received, report).length, 1)
  assert.deepEqual(checks, ['GPS_INITIAL_FIX', 'POSITION_ACCEPTED'])
  assert.deepEqual(h.update([{ ...second, lat: second.lat + 0.001 }], b.received, report), [])
  assert.deepEqual(h.update([{ ...second, window: read(a).window }], b.received, report), [])
  assert.deepEqual(checks.slice(-2), ['POSITION_SAME_TIME_DIFFERENT_COORDINATES', 'POSITION_OUT_OF_ORDER'])
})
test('BT · type, identité, course, sens, desserte et géométrie restent bloquants', () => {
  for (const change of [
    (d) => (d.position.type = 'COMPUTED'),
    (d) => (d.position.atStop = true),
    (d) => d.vehicle.id++,
    (d) => (d.position.latitude = 45),
    (d) => (d.journeyRef += 'x'),
    (d) => (d.pathRef += 'x'),
    (d) => (d.direction = 'OUTBOUND'),
    (d) => (d.destination += 'x'),
    (d) => d.calls.pop(),
    (d) => (d.calls.at(-1).flags = ['NO_PICKUP']),
    (d) => d.calls.at(-1).stopOrder++,
    (d) => (d.calls.at(-1).callStatus = 'CANCELLED'),
    (d) => (d.calls.at(-1).aimedTime = d.calls[0].aimedTime),
  ]) {
    const sample = structuredClone(b)
    change(sample.detail)
    assert.equal(read(sample), undefined, String(change))
  }
})

test('GPS permanent en développement, échéance parisienne renouvelée, production fermée', async (t) => {
  async function access(dev, enabled) {
    const { outputFiles } = await build({
      entryPoints: ['src/engine/access.ts'],
      bundle: true,
      write: false,
      format: 'esm',
      define: { 'import.meta.env': JSON.stringify({ DEV: dev, VITE_BT_DEV_GPS: enabled }) },
    })
    return (
      await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
    ).networkAccess
  }
  assert.equal(await access(false, true), undefined)
  assert.equal(await access(true, false), undefined)
  const gps = await access(true, true)
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T22:59:59Z') })
  const before = { ...gps.bindings[0] }
  assert.equal(before.until, Date.parse('2026-12-12T23:00:00Z'))
  t.mock.timers.tick(1000)
  assert.equal(gps.bindings[0].from, before.until)
  assert.equal(gps.bindings[0].until - before.until, 86400000)
  for (const [day, hours] of [
    ['2027-03-28', 23],
    ['2027-10-31', 25],
  ]) {
    t.mock.timers.setTime(Date.parse(day + 'T12:00Z'))
    assert.equal(gps.bindings[0].until - gps.bindings[0].from, hours * 3600000)
  }
})

test('future observations keep their original chronology and deadlines across repeats', () => {
  const now = a.received
  for (const [type, budget] of [['GPS', 60000], ['COMPUTED', 45000]]) {
    const h = new DeclaredGps()
    const point = (ms, received) => ({
      ...read(a),
      window: [ms, ms],
      receivedAt: received,
      vehicle: { ...read(a).vehicle, positionType: type, expiresAt: Math.min(ms, received) + budget },
    })
    assert.equal(h.update([point(now + 755, now)], now).length, 1)
    const second = point(now + 3000, now + 1000)
    assert.equal(h.update([second], now + 1000).length, 1)
    assert.equal(h.update([point(now + 3000, now + 5000)], now + 5000)[0].expiresAt, now + 1000 + budget)
    assert.equal(h.update([point(now + 2999, now + 6000)], now + 6000).length, 0)
    assert.equal(h.update([point(now + 2998, now + 7000)], now + 7000).length, 0)
    assert.equal(h.update([point(now + 3000, now + 1000 + budget)], now + 1000 + budget).length, 0)
  }
})

test('future GPS does not add time to the 120 s confirmation window', () => {
  const now = a.received
  for (const [elapsed, code] of [[119999, 'GPS_MOVEMENT_CONFIRMED'], [120000, 'GPS_INITIAL_FIX']]) {
    const h = new DeclaredGps()
    const first = read(a)
    const previous = {...first, receivedAt:now, window:[now + 2000, now + 2000]}
    h.update([previous], now)
    h.update([], now + 61000)
    const next = {
      ...first, receivedAt:now + elapsed, window:[now + elapsed + 755, now + elapsed + 755],
      vehicle:{...first.vehicle, expiresAt:now + elapsed + 60000},
    }
    const checks = []
    assert.equal(h.update([next], now + elapsed, (_, check) => checks.push(check)).length, 1)
    assert.deepEqual(checks, [code, 'POSITION_ACCEPTED'])
  }
})
