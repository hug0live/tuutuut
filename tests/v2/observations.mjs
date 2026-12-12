import assert from 'node:assert/strict'
import { lab, profiles, cities, capture, attempt, permutations, iso, unit, integration } from './lab.mjs'

const ids = (rows) => rows.map((v) => v.vehicleId)
const hits = (l) => l.requests.map((r) => r.path).filter((x) => x.startsWith('lines/'))
const forNetworks = (id, fn) =>
  integration(id, async (check) => {
    for (const city of cities) await fn(lab(city), (k, a, b) => check(city + ' ' + k, a, b), city)
  })

integration('Q07.1', async (check) => {
  for (const order of permutations([43, 44, 696, 678])) {
    const l = lab('tbm')
    l.network.lines = order.map((id) => l.network.lines.find((line) => line.id === id))
    for (const [id, shortName, target] of [
      ['460', '60', 696],
      ['461', '61', 678],
    ]) {
      await l.candidates([], { line: { id, shortName } })
      check(order + ' route ' + id, hits(l).at(-1), 'lines/' + target + '/online-vehicles')
    }
  }
})
forNetworks('Q07.2', async (base, check, city) => {
  for (const variant of ['sans référence', 'doublon', 'archive']) {
    const l = lab(city)
    if (variant === 'archive') l.line.archivedAt = iso(l.now)
    if (variant === 'sans référence') l.line.references = []
    if (variant === 'doublon') l.network.lines.push({ ...l.line, id: 99999 })
    const result = await attempt(() => l.candidates())
    check(variant, hits(l), [])
    check('motif ' + variant, result.code, variant === 'doublon' ? 'AMBIGUOUS' : 'ABSENT')
  }
})
forNetworks('Q07.3', async (base, check, city) => {
  for (const variant of ['alias', 'retrait', 'collision']) {
    const l = lab(city)
    const aliases = [...l.line.references, 'alias-validé']
    if (variant !== 'retrait') l.line.references = aliases
    if (variant === 'collision') l.network.lines.push({ ...l.line, id: 99999, references: aliases.slice(-1) })
    await attempt(() => l.candidates([], { aliases }))
    check(variant, hits(l), variant === 'collision' ? [] : ['lines/' + l.line.id + '/online-vehicles'])
  }
})
// Exercice de la frontière de normalisation. Un voisin accepté ici n'est
// jamais en soi une autorisation de publier une position (Q10.1).
forNetworks('Q08.1', async (l, check) => {
  for (const patch of [
    { networkId: -1 },
    { 'activity.lineId': -1 },
    { archivedAt: iso(l.now) },
    { type: 'BUS' },
    { 'activity.status': 'offline' },
    { ref: '' },
    { 'activity.markerId': null },
  ]) {
    const bad = l.point()
    const [field, value] = Object.entries(patch)[0]
    if (field.includes('.')) bad.activity[field.split('.')[1]] = value
    else bad[field] = value
    check(field, ids(await l.candidates([bad, l.point(300, 2)])), ['2'])
    l.now += 10000
  }
})
forNetworks('Q08.2', async (l, check) => {
  for (const id of [null, 0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1]) {
    check(typeof id + ' ' + id, ids(await l.candidates([l.point(100, id)])), [])
    l.now += 10000
  }
})
forNetworks('Q08.3', async (l, check) => {
  for (const x of [100, 120])
    for (const reverse of [true, false]) {
      const rows = [l.point(100), l.point(x)]
      check(
        x + ' inversé=' + reverse,
        ids(await l.candidates(reverse ? rows.reverse() : rows)),
        x === 100 ? ['1'] : [],
      )
      l.now += 10000
    }
})
forNetworks('Q08.4', async (l, check) => {
  const a = l.point(),
    b = l.point(300, 2)
  b.activity.markerId = a.activity.markerId
  check('conflit', ids(await l.candidates([a, b])), [])
  l.now += 10000
  const corrected = l.point(400, 2)
  check(
    'réaffectation',
    (await l.candidates([corrected], { reassigned: true })).map((v) => v.status),
    ['UNKNOWN'],
  )
})
forNetworks('Q08.5', async (l, check) => {
  for (const operatorId of [null, 999999]) {
    const v = l.point()
    v.operatorId = operatorId
    check('opérateur ' + operatorId, ids(await l.candidates([v])), operatorId === null ? ['1'] : [])
    l.now += 10000
  }
})
integration('Q08.6', async (check) => {
  const l = lab('tcl')
  const metro = l.network.lines.find((x) => x.number === 'Métro A')
  assert.deepEqual([metro.onlineMarkerCount, metro.onlineVehicleCount], [6, 0])
  const rows = await l.candidates([], { line: { id: 'MA', shortName: metro.number } })
  check('marqueurs et passages', [rows.length, (await l.passages(rows)).length], [0, 0])
})
forNetworks('Q09.1', async (l, check) => {
  const previous = l.network.lines
  l.network.lines = []
  const first = await attempt(() => l.candidates([], { revision: 'r' }))
  check('absence', !!first.error, true)
  l.network = { ...l.network, lines: previous }
  const next = await attempt(() => l.candidates([], { revision: 'r+1' }))
  check('nouvelle résolution', [!!next.error, hits(l).length], [false, 1])
})
integration('Q09.2', async (check) => {
  const l = lab()
  let n = 0
  l.respond = (path) => {
    if (path.startsWith('networks/4?')) return Response.json({ ...l.network, id: 4, ref: 'TBM' })
    if (path.startsWith('lines/')) {
      const row = l.point(++n * 100, 1)
      if (n === 2) row.networkId = 4
      return Response.json([row])
    }
  }
  const [a, b] = await Promise.all([l.candidates(), l.candidates([], { networkId: 4 })])
  check('requêtes indépendantes', n, 2)
  check('même ID, positions différentes', a[0]?.lon !== b[0]?.lon, true)
  l.now += 5001
  await l.candidates()
  await l.candidates([], { networkId: 4 })
  check('deux renouvellements', n, 4)
})
forNetworks('Q09.3', async (base, check, city) => {
  for (const variant of ['archive', 'réseau', '503']) {
    const l = lab(city)
    const good = structuredClone(l.network)
    if (variant === 'archive') l.line.archivedAt = iso(l.now)
    if (variant === 'réseau') l.network.id = -1
    if (variant === '503') l.respond = () => new Response('', { status: 503 })
    const first = await attempt(() => l.candidates([l.point()]))
    check(variant + ' suspension', first.value?.length ?? 0, 0)
    l.network = good
    delete l.respond
    const second = await attempt(() => l.candidates([l.point()], { revision: 'r+1' }))
    check(variant + ' reprise', second.value?.length, 1)
  }
})
integration('Q10.1', async (check) => {
  for (const city of cities)
    for (const order of [
      ['0', '1'],
      ['1', '0'],
    ]) {
      const l = lab(city)
      // Même si le catalogue local bloque avant la requête, exercer le
      // fournisseur sur la liste entière, dans les deux sens, sans attestation.
      const evaluated = []
      const provider = new l.api.QualifiedProvider(profiles[city][0], {
        bindings: l.bindings,
        proof(candidate) {
          evaluated.push(candidate.vehicleId)
          return undefined
        },
      })
      for (const i of [0, 1, 2]) {
        l.setLot(i)
        for (const d of order) {
          const route = profiles[city][2],
            stop = capture[city].selections[+d]?.id
          const vehicles = await l.adapter.getRealtimeVehicles(route, d, stop)
          const cards = await l.adapter.getRealtimePassages(stop ?? 'absent', [
            { lineId: route, directionId: d, anchorStopId: stop, vehicles },
          ])
          const k = city + ' lot ' + i + ' ordre ' + order + ' sens ' + d
          evaluated.length = 0
          const points = await provider.getVehicles(route, d, l.request.lineStops)
          check(
            k + ' identités examinées',
            evaluated.slice().sort(),
            capture[city].lots[i].data.map((x) => String(x.id)).sort(),
          )
          check(k + ' fournisseur sans attestation', ids(points), [])
          check(k, ids(vehicles), [])
          check(k + ' ETA', ids(cards.filter((x) => x.sourceType === 'REALTIME')), [])
        }
      }
    }
})
integration('Q11.1', async (check) => {
  const l = lab()
  const positions = new Set()
  for (const i of [0, 1, 2]) {
    l.setLot(i)
    const row = l.rows.find((x) => x.id === 47449)
    positions.add(JSON.stringify(row.activity.position))
    check('lot ' + i, ids(await l.adapter.getRealtimeVehicles('A', '0')).includes('47449'), false)
  }
  assert.equal(positions.size, 3)
})
forNetworks('Q11.3', async (l, check) => {
  for (const time of [null, 'invalide', iso(l.now + 3600000).slice(0, -1), 'since', 'lastSeenAt']) {
    const row = l.point()
    row.lastSeenAt = time === 'lastSeenAt' ? iso(l.now) : time === 'since' ? null : time
    if (time !== 'since') delete row.activity.since
    check(String(time), ids(await l.poll([row])), [])
    l.now += 10000
  }
})
unit('Q12.1', (check) => {
  for (const xs of [
    [100, 102, 99],
    [100, 100, 100],
  ]) {
    const l = lab()
    for (const x of xs) {
      const result = l.api.estimateVehicleDirection('S', x / 1000, iso(l.now))
      check(xs + ' / ' + x, [result.inferredDirection, result.status], ['unknown', 'UNKNOWN'])
      l.now += 10000
    }
  }
})
forNetworks('Q12.2', async (l, check) => {
  for (const [a, b] of [
    [100, 100],
    [100, 200],
    [200, 100],
  ]) {
    const t = l.now,
      first = l.point(a)
    await l.track([first])
    l.now += 10000
    const older = { ...l.point(10), lastSeenAt: iso(t - 1) }
    older.activity.position.recordedAt = iso(t - 1)
    check('retard', ids(await l.track([older])), [])
    l.now += 10000
    const equal = { ...l.point(b), lastSeenAt: iso(t) }
    equal.activity.position.recordedAt = iso(t)
    check(a + ' puis ' + b, ids(await l.track([equal])), a === b ? ['1'] : [])
    l.now += 10000
  }
})
forNetworks('Q12.3', async (base, check, city) => {
  for (const kind of ['markerId', 'lineId', 'absence', '31s']) {
    const l = lab(city)
    for (const x of [100, 160, 220]) {
      await l.track([l.point(x)])
      l.now += 10000
    }
    if (kind === 'absence') {
      await l.track([])
      l.now += 10000
    }
    if (kind === '31s') l.now += 21000
    const row = l.point(100)
    if (kind === 'markerId') row.activity.markerId += '-2'
    if (kind === 'lineId') {
      l.network.lines.push({ ...l.line, number: 'X', id: 9000, references: ['test:Line:X'] })
      row.activity.lineId = 9000
      await l.track([row], { line: { id: 'X', shortName: 'X' } })
      l.now += 10000
    }
    const result = await l.track([kind === 'lineId' ? l.point(100) : row])
    check(
      kind,
      result.map((r) => r.status),
      ['UNKNOWN'],
    )
  }
})
forNetworks('Q12.4', async (l, check) => {
  for (const [i, x] of [100, 160, 220, 160, 100].entries()) {
    const row = l.point(x)
    for (const d of ['0', '1']) {
      const rows = await l.poll([row], {
        directionId: d,
        lineStops: d === '0' ? l.request.lineStops : [...l.request.lineStops].reverse(),
      })
      if (i >= 3) check(i + ' sens ' + d, ids(rows), [])
    }
    l.now += 10000
  }
})
integration('Q13.1', async (check) => {
  const l = lab('tbm')
  l.setLot(0)
  const vehicles = await l.adapter.getRealtimeVehicles('59', '1', '5217')
  const rows = await l.adapter.getRealtimePassages('5217', [
    { lineId: '59', directionId: '1', anchorStopId: '5217', vehicles },
  ])
  check('Floirac 5217', ids(rows.filter((r) => r.sourceType === 'REALTIME')), [])
})
integration('Q14.3', async (check) => {
  const l = lab()
  // Le projecteur privé reçoit un Stop déjà contrôlé en amont. Tester l'entrée publique ci-dessous.
  check(
    'hors zone',
    l.api.projectGpsToLine({ lat: 45, lon: 3 }, l.request.lineStops, l.request.stopById),
    null,
  )
  for (const [latitude, longitude] of [
    [NaN, 0],
    [0, Infinity],
    [91, 0],
    [0, -181],
    [3, 45],
    [48, 2],
  ]) {
    const v = l.point()
    v.activity.position = { latitude, longitude }
    check(latitude + ',' + longitude, ids(await l.poll([v])), [])
    l.now += 10000
  }
})
forNetworks('Q16.3', async (l, check) => {
  for (const x of [100, 220]) {
    await l.track([l.point(x)])
    l.now += 10000
  }
  check('absence', ids(await l.track([])), [])
  l.now += 10000
  check(
    'retour',
    (await l.track([l.point(100)])).map((r) => r.status),
    ['UNKNOWN'],
  )
})
forNetworks('Q24.1', async (base, check, city) => {
  for (const endpoint of ['networks', 'lines'])
    for (const status of [404, 'html', 200]) {
      const l = lab(city)
      l.respond = (path) =>
        path.startsWith(endpoint) && status !== 200
          ? new Response('<html/>', {
              status: status === 404 ? 404 : 200,
              headers: { 'Content-Type': 'text/html' },
            })
          : null
      const result = await attempt(() => l.candidates([l.point()]))
      check(
        endpoint + ' ' + status,
        status === 200 ? ids(result.value ?? []) : !!result.error,
        status === 200 ? ['1'] : true,
      )
    }
})
forNetworks('Q24.3', async (l, check) => {
  check('extension', ids(await l.candidates([{ ...l.point(), extensionV3: true }])), ['1'])
  check('trace', l.logs.length > 0, true)
  l.now += 10000
  const row = l.point()
  row.activity.marker = row.activity.markerId
  delete row.activity.markerId
  check('renommage', ids(await l.candidates([row])), [])
})
