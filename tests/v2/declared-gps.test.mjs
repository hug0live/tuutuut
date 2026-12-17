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

test('Bordeaux A · deux observations réelles distinctes, sans interpolation temporelle', () => {
  const history = new DeclaredGps()
  assert.deepEqual(history.update([read(a)], a.received), [])
  assert.deepEqual(history.update([read(a)], a.received + 10000), [])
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
test('120 s confirm an episode but cannot extend display beyond 60 s',()=>{
  const first=read(a),second=read(b)
  for(const age of [98000,119999,120000]){
    const h=new DeclaredGps()
    const old={...first,window: first.window.map(t=>t-(age-(b.received-first.window[0])))}
    old.vehicle={...first.vehicle,timestamp:new Date(old.window[0]).toISOString(),expiresAt:old.window[0]+60000}
    h.update([old],old.window[0]+30000)
    assert.deepEqual(h.update([],old.window[0]+65000,new Map([[old.vehicle.markerId,old.window[0]]])),[])
    assert.equal(h.update([second],b.received).length,age<120000?1:0)
    assert.deepEqual(h.update([second],second.window[0]+60000),[])
  }
})
test('Rupture, saut, recul ou inversion temporelle imposent une nouvelle paire', () => {
  for (const patch of [
    { episode: 'autre' },
    { s: 0 },
    { s: 99999 },
    { lat: 0 },
    { window: read(a).window },
  ]) {
    const h = new DeclaredGps()
    h.update([read(a)], a.received)
    assert.deepEqual(h.update([{ ...read(b), ...patch }], b.received), [])
    h.update([], b.received)
    assert.deepEqual(h.update([read(b)], b.received), [])
  }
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
    assert.equal(h.update([point(now + 755, now)], now).length, type === 'GPS' ? 0 : 1)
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
  for (const [elapsed, valid] of [[119999, true], [120000, false]]) {
    const h = new DeclaredGps()
    const first = read(a)
    const previous = {...first, receivedAt:now, window:[now + 2000, now + 2000]}
    h.update([previous], now)
    h.update([], now + 61000, new Map([[previous.vehicle.markerId, now + 2000]]))
    const next = {
      ...first, receivedAt:now + elapsed, window:[now + elapsed + 755, now + elapsed + 755],
      vehicle:{...first.vehicle, expiresAt:now + elapsed + 60000},
    }
    assert.equal(h.update([next], now + elapsed).length, Number(valid))
  }
})
