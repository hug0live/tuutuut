import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { unit, integration, lab, catalog, cities, planned, timetable, attempt } from './lab.mjs'

const imports = JSON.parse(execFileSync('python3', ['tests/v2/gtfs.py']))
const localDate = (day) => Date.parse('2026-12-' + day + 'T06:59:00Z')
const times = (rows) => rows.map((r) => r.expectedAt)
const eachZone = async (fn) => {
  const before = process.env.TZ
  try {
    for (const tz of ['UTC', 'Europe/Paris', 'America/New_York']) {
      process.env.TZ = tz
      await fn(tz)
    }
  } finally {
    process.env.TZ = before
  }
}

unit('Q02.2', (check) => {
  const { api } = lab()
  const patterns = [
    { directionId: '0', stopIds: ['P', 'Q'] },
    { directionId: '1', stopIds: ['R', 'P'] },
  ]
  check('quai R', api.getBestPattern({ patterns }, '0', ['R'])?.stopIds, undefined)
})
integration('Q06.1', async (check) => {
  const l = lab('tcl')
  assert.equal(l.line.id, 38666)
  check('catalogue TCL', catalog('tcl').lines.filter((x) => x.shortName === 'T1').length, 0)
  check('T1', await l.adapter.getRealtimeVehicles('T1', '0'), [])
  check(
    'aucun rapprochement',
    l.requests.map((x) => x.path),
    ['catalog'],
  )
})
integration('Q06.2', async (check) => {
  const l = lab('tcl')
  l.catalog = imports.tcl.tram
  check(
    'T1 sélectionnable',
    (await l.adapter.getLinesByStop('P')).map((x) => x.id),
    ['T1'],
  )
  check('pas de position', await l.adapter.getRealtimeVehicles('T1', '0'), [])
})
integration('Q15.1', async (check) => {
  const l = lab('tbm')
  const stops = await l.adapter.searchStops('Sauternes')
  const runtime = await l.api.createCatalogApi('catalog', 'tbm').loadCatalog()
  const groups = stops
    .map((s) => l.api.resolveStopIds(runtime, s.id).filter((id) => ['1778', '7245'].includes(id)))
    .filter((g) => g.length)
  check('sites', groups.sort(), [['1778'], ['7245']])
})
unit('Q15.2', (check) => {
  const { api } = lab('tcl')
  const p = catalog('tcl')
    .lines.flatMap((x) => x.patterns)
    .find((p) => p.id === '84:0:b583091d8e')
  const end = p.stopIds.lastIndexOf('11439')
  assert(end > p.stopIds.indexOf('11439'))
  check('occurrence 2', api.truncatePatternAtAnchor(p, ['11439'], end + 1)?.stopIds.length, end + 1)
  check('sans séquence', api.truncatePatternAtAnchor(p, ['11439'])?.stopIds.length, undefined)
})
integration('Q15.3', async (check) => {
  const l = lab()
  l.catalog = timetable('20261211', 80000)
  l.catalog.stops.push({ id: 'Q', name: 'Parc', lat: 0, lon: 0.0001 })
  l.catalog.lines = [
    {
      id: 'A',
      patterns: [
        { directionId: '0', stopIds: ['O', 'P'] },
        { directionId: '1', stopIds: ['T', 'Q'] },
      ],
    },
  ]
  l.catalog.theoreticalTimetables.stopSchedules['A|0|Q'] = [[0, [80030]]]
  const [parent] = await l.adapter.searchStops('Parc')
  for (const stop of [parent.id, 'P', 'Q'])
    check(stop, times(await planned(l, stop)), stop === 'Q' ? [] : ['2026-12-11T21:13:20.000Z'])
})
unit('Q19.1', (check) => {
  const { api } = lab()
  for (const delta of [89, 90, 91]) {
    const a = { lineId: 'A', vehicleId: '1', secondsAway: 100, sourceType: 'REALTIME', tripId: 'C0' }
    const b = {
      ...a,
      sourceType: 'THEORETICAL',
      secondsAway: 100 + delta,
      tripId: 'C1',
      vehicleId: undefined,
    }
    check('écart ' + delta, api.filterOverlappingTheoreticalArrivals([a, b]).length, 2)
    check('doublon lié', api.dedupeRealtimeArrivals([a, { ...a }]).length, 1)
  }
})
integration('Q19.2', async (check) => {
  const l = lab()
  const stop = 'P'
  l.catalog = timetable('20261211', 80000)
  const requests = []
  for (let i = 0; i < 17; i++) {
    const lineId = 'L' + i
    requests.push({ lineId, directionId: '0', vehicles: [] })
    l.catalog.lines.push({
      id: lineId,
      patterns: [{ directionId: '0', stopIds: i < 15 ? ['O', 'Q'] : ['O', 'P'] }],
    })
    l.catalog.theoreticalTimetables.stopSchedules[lineId + '|0|P'] = [[0, [i < 15 ? 79900 + i : 80000]]]
  }
  const rows = await l.adapter.getRealtimePassages(stop, requests)
  check(
    'deux dessertes valides',
    rows.slice(0, 2).map((x) => x.lineId),
    ['L15', 'L16'],
  )
})
integration('Q19.3', async (check) => {
  const l = lab()
  l.catalog = timetable('20261211', 80000)
  l.catalog.lines = [{ id: 'A', patterns: [{ directionId: '0', stopIds: ['O', 'P'] }] }]
  for (const rows of [[], [l.point()]]) {
    const vehicles = rows.length ? await l.poll(rows) : []
    const cards = await l.adapter.getRealtimePassages('P', [{ lineId: 'A', directionId: '0', vehicles }])
    check(
      'GTFS / ' + rows.length,
      cards.map((r) => [r.sourceType, r.vehicleId, r.status]),
      [['THEORETICAL', undefined, 'SCHEDULED']],
    )
    check('aucun point / ' + rows.length, vehicles.length, 0)
  }
})
integration('Q20.1', async (check) => {
  for (const city of cities) {
    const l = lab(city)
    const cat = catalog(city)
    const [lineId, directionId, stop] = Object.keys(cat.theoreticalTimetables.stopSchedules)[0].split('|')
    l.respond = (path) => (path === 'catalog' ? null : new Response('', { status: 503 }))
    const result = await attempt(() => l.adapter.getRealtimePassages(stop, [{ lineId, directionId }]))
    check(city, result.code ?? result.value?.coverage, 'EXPIRED')
  }
})
integration('Q20.5', async (check) => {
  for (const complete of [true, false]) {
    const l = lab()
    l.catalog = timetable('20261211', 80000, '0000000')
    if (!complete) delete l.catalog.theoreticalTimetables
    const rows = await planned(l)
    check('complet=' + complete, rows.coverage, complete ? 'NO_DEPARTURES' : 'UNAVAILABLE')
  }
})
integration('Q21.1', (check) =>
  eachZone(async (zone) => {
    const l = lab('t2c', Date.parse('2026-05-04T22:10:00Z'))
    const t = catalog('t2c').theoreticalTimetables
    assert(t.stopSchedules['B|0|PKAUS'].some(([i, ds]) => t.services[i].id === '39' && ds.includes(88200)))
    check(zone, times(await planned(l, 'PKAUS', 'B'))[0], '2026-05-04T22:30:00.000Z')
  }),
)
unit('Q21.2', (check) =>
  eachZone((zone) => {
    for (const [date, hour] of [
      ['2026-03-29', '01'],
      ['2026-10-25', '02'],
    ]) {
      const { api } = lab()
      check(
        zone + ' ' + date,
        api.buildDateFromSeconds(new Date(date + 'T12:00:00+02:00'), 12600).toISOString(),
        date + 'T' + hour + ':30:00.000Z',
      )
    }
  }),
)
integration('Q21.3', (check) =>
  eachZone(async (zone) => {
    const l = lab('t2c', Date.parse('2026-05-05T22:50:00Z'))
    l.catalog = timetable('20260504', 49 * 3600)
    check(zone, times(await planned(l)), ['2026-05-05T23:00:00.000Z'])
  }),
)
integration('Q22.1', async (check) => {
  for (const city of ['t2c', 'tbm']) {
    const { dates, rights } = imports[city]
    if (dates.importError) check(city + ' ajout', dates.importError, 'import accepté')
    else {
      const l = lab(city, localDate(11))
      l.catalog = dates
      check(city + ' ajout', times(await planned(l)), ['2026-12-11T07:06:00.000Z'])
    }
    for (const d of [10, 11, 12]) {
      const l = lab(city, localDate(d))
      l.catalog = rights
      const rows = await planned(l)
      check(
        city + ' borne ' + d,
        times(rows).filter((x) => x.startsWith('2026-12-' + d)).length,
        d === 11 ? 0 : 1,
      )
    }
  }
})
integration('Q22.2', async (check) => {
  for (const city of ['t2c', 'tbm']) {
    const l = lab(city, localDate(10))
    l.catalog = imports[city].rights
    for (const mode of ['departures', 'arrivals']) {
      const rows = await l.adapter.getRealtimePassages('P', [
        { lineId: 'A', directionId: '0', mode, vehicles: [] },
      ])
      check(
        city + ' ' + mode,
        times(rows),
        (mode === 'arrivals' ? ['04', '05'] : ['06']).map((m) => '2026-12-10T07:' + m + ':00.000Z'),
      )
    }
    check(city + ' montée interdite', times(await planned(l, 'T')), [])
  }
})
integration('Q22.3', async (check) => {
  for (const city of ['t2c', 'tbm']) {
    const l = lab(city, localDate(10))
    l.catalog = imports[city].frequency
    for (const stop of ['O', 'P', 'T']) check(city + ' ' + stop, times(await planned(l, stop)), [])
  }
})
