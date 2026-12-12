// Sondes partielles des contrats v2. Un succès local ne valide jamais le
// scénario complet si l'interface nécessaire manque.
import assert from 'node:assert/strict'
import {
  lab,
  profiles,
  cities,
  capture,
  iso,
  start,
  read,
  planned,
  permutations,
  timetable,
  attempt,
  integration,
  unit,
} from './lab.mjs'

const details = read('fixtures/details.json')
const ids = (vehicles) => vehicles.map((v) => v.vehicleId)
const every = (id, fn) =>
  integration(id, async (check) => {
    for (const city of cities) await fn(lab(city), (label, a, b) => check(city + ' ' + label, a, b))
  })
every('Q10.2', async (l, check) => {
  for (const [id, xs, expected] of [
    [1, [100, 160, 220], 'forward'],
    [2, [220, 160, 100], 'backward'],
  ]) {
    for (const x of xs) {
      check('géométrie seule ' + id + ' ' + x, ids(await l.poll([l.point(x, id)])), [])
      l.now += 10000
    }
    const last = Array.from(l.api.vehicleDirectionSnapshots.values()).at(-1)
    check('hypothèse ' + id, last?.inferredDirection, expected)
  }
})
every('Q10.3', async (l, check) => {
  for (const order of [
    ['1', '0'],
    ['0', '1'],
  ]) {
    const v = l.point()
    v.activity.directionId = '0'
    v.activity.journeyRef = 'C0'
    v.activity.confirmed = true
    Object.assign(v.activity.position, { type: 'GPS', recordedAt: iso(l.now) })
    for (const directionId of order) {
      const rows = await l.poll([v], { directionId })
      check(order + ' sens ' + directionId, ids(rows), directionId === '0' ? ['1'] : [])
    }
    l.now += 10000
  }
})
every('Q10.4', async (l, check) => {
  for (const x of [220, 160, 100]) {
    const row = l.point(x)
    row.activity.directionId = '0'
    for (const d of ['0', '1']) {
      const lineStops = d === '0' ? l.request.lineStops : [...l.request.lineStops].reverse()
      const v = await l.poll([row], { directionId: d, lineStops })
      if (x === 100) check('conflit ' + d, [ids(v), (await l.passages(v)).length], [[], 0])
    }
    l.now += 10000
  }
})
unit('Q11.2', (check) => {
  const l = lab()
  for (const [age, admit] of [
    [-1, false],
    [0, true],
    [59999, true],
    [60000, false],
    [60001, false],
  ]) {
    check('âge ' + age, l.api.isVehicleFresh({ timestamp: iso(l.now - age) }, l.now), admit)
  }
})
unit('Q11.4', (check) => {
  const { api } = lab()
  for (const error of [1000, 999]) {
    check(
      'erreur ' + error,
      api.isVehicleFresh({ timestamp: iso(start - 59000), clockErrorMs: error }, start),
      error === 999,
    )
  }
})
every('Q13.2', async (l, check) => {
  const y = l.request.lineStops
  for (const x of [100, 160, 220, 960]) {
    const row = l.point(x)
    // Dernière observation sur la branche parallèle Z (60 m d'écart).
    if (x === 960) row.activity.position.latitude = 60 / 111132
    const vehicles = await l.poll([row], { lineStops: y })
    check('Y, x=' + x, [ids(vehicles), (await l.passages(vehicles, '2')).length], [[], 0])
    l.now += 10000
  }
})
every('Q13.3', async (l, check) => {
  for (const patch of [{ terminus: '0' }, { cancelled: true }, { callStatus: 'SKIPPED' }]) {
    const row = l.point()
    Object.assign(row.activity, patch)
    const v = await l.poll([row])
    check(Object.keys(patch)[0], ids(await l.passages(v)), [])
    l.now += 10000
  }
})
every('Q13.5', async (l, check) => {
  l.shape([[0], [300], [1000]])
  const row = l.point(100)
  l.now += 10000
  check('200 m, 10 s à 20 m/s', ids(await l.passages(await l.poll([row]))), [])
})
unit('Q14.1', (check) => {
  for (const order of [
    [0, 12],
    [12, 0],
  ]) {
    const l = lab()
    l.shape([
      [0, order[0]],
      [1000, order[0]],
      [1000, order[1]],
      [0, order[1]],
    ])
    const selected = l.api.projectGpsToLine(
      { lat: 6 / 111132, lon: 100 / 111320 },
      l.request.lineStops,
      l.request.stopById,
    )
    check('voies ' + order, selected?.stopIdPrevious, undefined)
  }
})
unit('Q14.2', (check) => {
  const l = lab()
  for (const y of [11, 10]) {
    const result = l.api.projectGpsToLine(
      { lat: y / 111132, lon: 100 / 111320 },
      l.request.lineStops,
      l.request.stopById,
    )
    check(y + ' m', !!result, y === 10)
  }
})
every('Q14.4', async (l, check) => {
  l.shape([[0], [0], [1000]])
  const project = (x, y) =>
    l.api.projectGpsToLine({ lat: y / 111132, lon: x / 111320 }, l.request.lineStops, l.request.stopById)
  check('segment nul', project(10, 0)?.stopIdPrevious, '1')
  await l.poll([l.point(100)])
  l.now += 10000
  check('saut 500 m', ids(await l.poll([l.point(600)])), [])
  l.shape([[0], [100, 100], [0, 100], [100]])
  check('intersection', project(50, 50)?.stopIdPrevious, undefined)
})
every('Q18.3', async (l, check) => {
  const v = await l.poll([l.point()])
  const eta = await l.passages(v)
  check(
    'provenance locale',
    eta.map((x) => x.sourceType),
    [],
  )
})

for (const [id, city, key] of [
  ['B03', 't2c', 'T2C-0-51532'],
  ['B11', 't2c', 'T2C-0-51558'],
  ['B14', 'tbm', 'TBM-0-9370'],
]) {
  integration(id, async (check) => {
    const d = details[key]
    const l = lab(city, id === 'B03' ? Date.parse(d.data.position.recordedAt) + 4000 : Math.round(d.t * 1000))
    l.rows = [d.online]
    for (const dir of ['0', '1']) {
      const v = await l.adapter.getRealtimeVehicles(profiles[city][2], dir)
      check(key + ' liste seule ' + dir, ids(v), [])
    }
  })
}
every('B04', async (l, check) => {
  for (const type of [undefined, 'FUSED', 'UNKNOWN']) {
    const v = l.point()
    if (type) v.activity.position.type = type
    check(String(type), ids(await l.poll([v])), [])
    l.now += 10000
  }
})
integration('B06', async (check) => {
  const l = lab('tcl')
  const rows = [0, 1].map((i) => details['TCL-' + i + '-20556'])
  // Une liste T1 et un détail T2 concurrents. Le second online est encore T1.
  for (const d of rows) {
    l.now = Math.round(d.t * 1000)
    const { latitude: lat, longitude: lon } = d.online.activity.position
    l.request.stopById.set('0', { lat, lon: lon - 0.001 })
    l.request.stopById.set('1', { lat, lon: lon + 0.001 })
    const v = await l.poll([d.online], { details: d.data })
    if (d.data.lineId === 38656) check('T1 après changement de ligne', ids(v), [])
  }
})
every('B12', async (l, check) => {
  const v = l.point()
  v.updatedAt = iso(l.now)
  delete v.activity.position.recordedAt
  check('dernier contact seul', ids(await l.poll([v])), [])
})
integration('B15', async (check) => {
  const l = lab('tbm')
  const frames = read('fixtures/tbm-suivi.json').slice(-2)
  // Adaptation de deux coordonnées WS en entrée du normaliseur, sur un
  // segment de test passant par les deux points. Aucun changement de date.
  for (const [
    i,
    {
      position: { latitude: lat, longitude: lon },
    },
  ] of frames.entries()) {
    l.request.stopById.set(String(i), { lat, lon })
  }
  l.request.lineStops.length = 2
  for (const [i, f] of frames.entries()) {
    l.now = Date.parse(f.position.recordedAt)
    const v = l.point(0, f.vehicle.id)
    v.activity.position = f.position
    const result = await l.track([v])
    if (i === 1) check('9392 saut 25 s', ids(result), [])
    else assert.equal(result.length, 1)
  }
})
every('B17', async (l, check) => {
  for (const pathRef of [null, 'inconnu']) {
    const row = l.point()
    row.activity.pathRef = pathRef
    row.activity.position.distanceTraveled = 50000
    check('corde ' + pathRef, ids(await l.poll([row])), [])
    l.now += 10000
  }
})
every('B18', async (l, check) => {
  for (const bearing of [null, 0, 180]) {
    const v = l.point()
    v.activity.position.bearing = bearing
    check(
      'cap ' + bearing,
      (await l.poll([v])).map((x) => x.directionId),
      [],
    )
    l.now += 10000
  }
})
integration('B25', async (check) => {
  const l = lab()
  const area = read('fixtures/macu.json')
  const runtime = await l.api.createCatalogApi('catalog', 't2c').loadCatalog()
  const [stop] = await l.adapter.searchStops('Maison de la Culture')
  const group = l.api.resolveStopIds(runtime, stop.id)
  check(
    'quais bus groupés avec MACUA',
    group.includes('MACUA') && area.stopPoints.some((p) => group.includes(p.ref.split(':').at(-1))),
    false,
  )
})
integration('B40', async (check) => {
  for (const status of [401, 403, 429])
    for (const valid of [true, false]) {
      const l = lab()
      l.catalog = timetable(valid ? '20261211' : '20251211', 80000)
      l.catalog.lines = [{ id: 'A', shortName: 'A', patterns: [{ directionId: '0', stopIds: ['O', 'P'] }] }]
      l.respond = (path) =>
        path === 'catalog' ? null : new Response('', { status, headers: { 'Retry-After': '60' } })
      const request = () => l.adapter.getRealtimePassages('P', [{ lineId: 'A', directionId: '0' }])
      for (const i of [1, 2]) {
        const rows = await request()
        check(
          status + ' GTFS ' + valid + ' essai ' + i,
          rows.map((r) => r.sourceType),
          valid ? ['THEORETICAL'] : [],
        )
        l.now += 10000
      }
      check(
        status + ' blocage ' + valid,
        l.requests.map((x) => x.path),
        ['catalog', capture.t2c.network.url],
      )
    }
})

// Génération 1 en vol, seconde ligne en génération 2, retour à A.
// Les réponses sont libérées individuellement, y compris si A a été mutualisée.
integration('Q03.2', async (check) => {
  for (const city of cities)
    for (const order of permutations([1, 2, 3])) {
      const l = lab(city)
      l.network.lines.push({ ...l.line, number: 'X', id: 9000, references: ['test:Line:X'] })
      const replies = new Map()
      const pending = []
      for (const generation of [1, 2, 3]) {
        const extra = generation === 2 ? { line: { id: 'X', shortName: 'X' } } : {}
        const row = l.point(220, generation)
        if (generation === 2) row.activity.lineId = 9000
        l.respond = (path) =>
          path.startsWith('lines/')
            ? new Promise((resolve) => {
                replies.set(generation, () => resolve(Response.json([row])))
              })
            : null
        pending.push(l.track([], { ...extra, generation }))
        await new Promise((resolve) => setImmediate(resolve))
      }
      for (const generation of order) {
        replies.get(generation)?.()
        await new Promise((resolve) => setImmediate(resolve))
      }
      const responses = await Promise.all(pending)
      const label = city + ' ' + order
      check(label + ' réponse courante', ids(responses[2]), ['3'])
      check(label + ' cache A', ids(await l.track([], { generation: 3 })), ['3'])
      check(
        label + ' historique',
        Array.from(l.api.vehicleDirectionSnapshots.keys(), (k) => k.split(':').at(-1)),
        ['3'],
      )
    }
})
every('Q11.5', async (l, check) => {
  const v = l.point()
  for (const delta of [39999, 40000]) {
    l.now = start + delta
    check(
      'copie à ' + delta,
      ids(await l.timed([v], { endToEndBound: 20000, received: start })),
      delta === 39999 ? ['1'] : [],
    )
  }
})
every('Q11.6', async (l, check) => {
  for (const [id, xs] of [
    [1, [100, 160]],
    [2, [160, 100]],
  ]) {
    for (const x of xs) {
      const row = l.point(x, id)
      row.activity.position.window = [start + (x === 100 ? 0 : 5000), start + (x === 100 ? 6000 : 11000)]
      await l.poll([row])
      l.now += 10000
    }
    check(
      'fenêtres ' + id,
      Array.from(l.api.vehicleDirectionSnapshots.values()).at(-1)?.inferredDirection,
      'unknown',
    )
  }
})
every('Q13.4', async (l, check) => {
  for (const shift of [0, 180000]) {
    l.now = start + shift
    const v = await l.poll([l.point()], { departures: [start + 90000, start + 210000] })
    check('sans preuve, décalage ' + shift, ids(await l.passages(v)), [])
  }
})
integration('Q20.3', async (check) => {
  for (const defect of ['checksum', 'schema', 'mode', 'binding']) {
    const l = lab()
    l.catalog = timetable('20261211', 80000)
    l.catalog.source = { checksum: 'wrong', mode: 'TRAMWAY', binding: 23931 }
    if (defect !== 'checksum') delete l.catalog.source.checksum
    if (defect === 'schema') delete l.catalog.theoreticalTimetables.exceptions
    if (defect === 'mode') l.catalog.source.mode = 'removed'
    if (defect === 'binding') l.catalog.source.binding = null
    const r = await attempt(() => l.api.createCatalogApi('catalog', 'test').loadCatalog())
    check(defect, !!r.error || !!r.value?.blocked, true)
  }
})

integration('Q20.2', async (check) => {
  const l = lab()
  l.catalog = timetable('20261211', 80000)
  check(
    'révision r',
    (await planned(l)).map((x) => x.expectedAt),
    ['2026-12-11T21:13:20.000Z'],
  )
  l.catalog = timetable('20270101', 36000)
  check(
    'r+1 future',
    (await planned(l)).map((x) => x.expectedAt),
    ['2026-12-11T21:13:20.000Z'],
  )
  l.now = Date.parse('2027-01-01T08:30:00Z')
  check(
    'bascule',
    (await planned(l)).map((x) => x.expectedAt),
    ['2027-01-01T09:00:00.000Z'],
  )
  l.respond = () => new Response('', { status: 503 })
  l.now += 86400000
  check('import échoué, aucun report', await planned(l), [])
})
integration('Q20.4', async (check) => {
  for (const late of [false, true]) {
    const l = lab()
    const old = timetable('20261211', 80000)
    const next = timetable('20261211', 80000)
    next.stops[0].name = 'Nouveau'
    next.stops[0].id = 'N'
    let release
    l.respond = () =>
      new Promise((resolve) => {
        release = () => resolve(Response.json(old))
      })
    const outstanding = attempt(()=>l.adapter.searchStops('Parc'))
    await new Promise((resolve) => setImmediate(resolve))
    if (!late) {
      release()
      await outstanding
    }
    delete l.respond
    l.catalog = next
    l.adapter.invalidate()
    const latest = l.adapter.searchStops('Nouveau')
    if (late) release()
    const previous=await outstanding
    check('sort de la requête r',late?previous.code:previous.value?.length,late?'STALE':1)
    check(
      'r tardive=' + late,
      (await latest).map((s) => s.name),
      ['Nouveau'],
    )
    check('sélection périmée ' + late, (await l.adapter.searchStops('Parc')).length, 0)
  }
})

// Décodage expérimental du tracé v1 de la qualification, uniquement pour
// contrôler la précondition « calculé sur la forme » du rejeu B16.
function coordinates(encoded) {
  const values = []
  let total = 0,
    bits = 0,
    shift = 0
  for (const char of encoded) {
    const value = char.charCodeAt(0) - 63
    bits |= (value & 31) << shift
    if (value >= 32) {
      shift += 5
      continue
    }
    total = (values.at(-2) ?? 0) + ((bits >> 1) ^ -(bits & 1))
    values.push(total)
    bits = shift = 0
  }
  assert.equal(shift, 0)
  assert.equal(values.length % 2, 0)
  return Array.from({ length: values.length / 2 }, (_, i) => ({
    lat: values[2 * i] / 1e6,
    lon: values[2 * i + 1] / 1e6,
  }))
}
integration('B16', async (check) => {
  const l = lab()
  const shape = coordinates(read('fixtures/carte.json').path.paths.path.points)
  l.request.lineStops = shape.map((point, i) => {
    const stopId = String(i)
    l.request.stopById.set(stopId, point)
    return { stopId, sequence: i }
  })
  for (const frame of read('fixtures/t2c-suivi.json')) {
    const { latitude: lat, longitude: lon } = frame.position
    // Distance diagnostique sur toutes les occurrences. Aucune sélection de branche.
    const metres = shape.map((p) => [
      (p.lon - lon) * 111320 * Math.cos((lat * Math.PI) / 180),
      (p.lat - lat) * 111132,
    ])
    const distance = Math.min(...l.api.project(metres, 0, 0, 10).map((hit) => hit.distance))
    assert(distance < 0.2, 'écart à la forme de test ' + distance)
    l.now = Date.parse(frame.at)
    const row = l.point(0, 51532)
    row.lastSeenAt = frame.position.recordedAt
    row.activity.position = frame.position
    check(frame.at + ' COMPUTED', ids(await l.poll([row])), [])
  }
})
