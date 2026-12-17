import { witness } from './witness.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { lab, cities, capture, profiles, read } from './lab.mjs'

test('les neuf lots ne deviennent pas des mesures à la normalisation', () => {
  for (const city of cities) {
    const l = lab(city)
    const [networkId, lineId] = profiles[city]
    const operators = new Set(l.network.operators.map((x) => x.id))
    for (const { data } of capture[city].lots) {
      const { candidates } = l.api.normalize(data, networkId, lineId, l.line.type, operators)
      assert.equal(candidates.length, data.length)
      assert(candidates.every((c) => !('timestamp' in c)))
    }
    const a = l.point(),
      b = l.point(260, 2)
    b.activity.markerId = a.activity.markerId
    assert.equal(l.api.normalize([a, b], networkId, lineId, l.line.type, operators).refusals.size, 2)
  }
})
test('mutualisation, expiration et suspension HTTP', async () => {
  const l = lab(),
    http = new l.api.Requests('/api/bus-tracker')
  const path = capture.t2c.lots[0].url
  await Promise.all([http.get(path, 'r', 5000), http.get(path, 'r', 5000)])
  assert.equal(l.requests.length, 1)
  l.now += 5000
  l.respond = () => new Response('', { status: 429, headers: { 'Retry-After': '60' } })
  await assert.rejects(http.get(path, 'r', 5000), /HTTP_429/)
  await assert.rejects(http.get(path, 'r', 5000), /SUSPENDED/)
  assert.equal(l.requests.length, 2)
  l.now += 60000
  delete l.respond
  await http.get(path, 'r', 5000)
  assert.equal(l.requests.length, 3)
})
test('trois mesures, retournement, erreur temporelle et mesure future', () => {
  const api = lab().api
  const book = new api.Tracks({ maxGapMs: 30000, errorM: 10, maxSpeed: 20 })
  for (const [i, x] of [100, 160, 220, 160].entries()) {
    const t = i * 10000
    const r = book.observe('v', { episode: 'C', x, y: 0, s: x, window: [t, t] })
    assert.equal(r.inferredDirection, i === 2 ? 'forward' : 'unknown')
    assert.equal(r.conflict, i === 3)
  }
  assert.equal(api.windowOf('2026-02-31T12:00:00Z'), null)
  assert.equal(api.fresh([0, 2], 1, 60000), true)
  assert.equal(api.fresh([0, 2002], 1, 60000), false)
  assert.equal(api.fresh([0, 2], 60000, 60000), false)
})
test('le tableau expire à sa propre échéance et conserve les entrées non suivies', () => {
  const l = lab('tbm')
  const board = read('fixtures/tbm-quai.json').event.stopDepartures.departures
  const get = (ms) => l.api.departures(board, 4, 42, board.stopPointRef, Date.parse(board.at) + ms, 60000)
  assert.equal(get(1).length, 6)
  assert.equal(get(59999).filter((r) => r.source === 'BT' && !r.marker).length, 3)
  assert.equal(get(60000).length, 0)
})
test('révocation et reconnexion invalident le cache et le flux précédent', () => {
  const l = lab(),
    profile = witness('t2c')
  const session = new l.api.LiveSession({ ...profile, limits: profile })
  const generation = session.connect('1')
  const row = { ...profile, served: true, window: [l.now, l.now], confirmedAt: l.now, expires: l.now + 60000 }
  session.receive(generation, '1', [row], l.now, true)
  assert.equal(session.current(l.now).points.length, 1)
  session.revoke(row.markerId)
  assert.equal(session.current(l.now).points.length, 0)
  session.connect('2')
  session.receive(generation, '1', [row], l.now, true)
  assert.equal(session.events.cache.size, 0)
  assert.equal(session.current(l.now).points.length, 0)
})

test('un lot complet contradictoire ne peut pas attribuer un marqueur deux fois', () => {
  const l = lab(),
    p = witness('t2c')
  const session = new l.api.LiveSession({ ...p, limits: p })
  const gen = session.connect('r')
  const row = { ...p, served: true, window: [l.now, l.now], confirmedAt: l.now, expires: l.now + 60000 }
  for (const other of [{ vehicleId: 2, ref: 'V2' }, { markerId: 'M2' }]) {
    session.receive(gen, 'r', [row, { ...row, ...other }], l.now, true)
    assert.equal(session.current(l.now).points.length, 0)
    assert.equal(session.events.cache.get(gen).length, 0)
  }
  session.receive(gen, 'r', [row, row], l.now, true)
  assert.equal(session.current(l.now).points.length, 1)
  session.disconnect()
  session.receive(gen, 'r', [row], l.now, true)
  assert.equal(session.current(l.now).points.length, 0)
})

test('la liaison porte le sens de la forme et la cible expire avant le budget GPS', () => {
  const l = lab(),
    p = witness('t2c')
  const route = { ...p, direction: 'est', limits: p }
  const proof = {
    ...p,
    direction: 'est',
    served: true,
    window: [l.now, l.now],
    confirmedAt: l.now,
    expires: l.now + 60000,
  }
  const tracks = new l.api.Tracks(p)
  for (const [i, x] of [100, 160, 220].entries()) {
    const t = l.now + 10000 * i
    const d = l.api.assess({ ...proof, position: { ...p.position, x }, window: [t, t] }, route, tracks, t)
    assert(d.admitted)
    if (i === 2) {
      assert.equal(d.geometric, 'est')
      assert.equal(d.visibleUntil, t + 33500)
    }
  }
  for (const patch of [
    { certified: 1 },
    { active: 'false' },
    { serviceDate: '2026-02-31' },
    { expires: Infinity },
  ]) {
    assert(!l.api.assess({ ...proof, ...patch }, route, new l.api.Tracks(p), l.now).admitted)
  }
})

test('aucune capacité utilisateur implicite sur les trois réseaux', async () => {
  for (const city of cities) {
    const l = lab(city)
    l.setLot(0)
    const provider = new l.api.QualifiedProvider(profiles[city][0])
    assert.equal((await provider.getVehicles(profiles[city][2], '0', l.request.lineStops)).length, 0)
    assert.equal(l.requests.length, 0)
  }
})
