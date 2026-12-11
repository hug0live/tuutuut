import assert from 'node:assert/strict'
import { read, profiles, start, iso } from './lab.mjs'
import { vector } from './contracts.mjs'

const details = read('fixtures/details.json')
const map = read('fixtures/carte.json')
const board = (city) => read('fixtures/' + city + '-quai.json').event.stopDepartures.departures
const tracks = (city) => read('fixtures/' + city + '-suivi.json')
const detail = (key, expect) => [{ op: 'detail', response: details[key] }, expect]
const none = { points: 0, forecasts: 0 }
const noPoint = { points: 0 }
const single = (id, cap, op, input, expect, networks) =>
  vector(id, cap, [[{ op, ...input }, expect]], networks)
const stream = 'détail de suivi',
  assignment = 'épisode de course',
  clock = 'temps de mesure'
const path = 'tracé orienté',
  service = 'occurrence et droits',
  departure = 'tableau de quai',
  socket = 'abonnement WS'
const clermont = ['t2c'],
  lyon = ['tcl'],
  bordeaux = ['tbm']

assert.equal(details.anonyme0.data.calls.length, 33)
assert(!details.anonyme0.data.vehicle)
assert.equal(details.anonyme1.status, 404)
vector('B01', stream, [detail('anonyme0', { ...none, observations: 0, realBadges: 0 })], clermont)
vector(
  'B02',
  stream,
  [
    [{ op: 'open', markerId: 'disparu' }],
    detail('anonyme1', { ...none, retained: false, otherProviders: 0 }),
  ],
  clermont,
)
const computed = tracks('t2c')[1]
assert.equal(computed.position.type, 'COMPUTED')
assert(Date.parse(computed.at) - Date.parse(computed.position.recordedAt) < 5000)
single('B03', stream, 'journey', { frame: computed }, { points: 0, movement: null }, clermont)
for (const type of [undefined, 'FUSED', 'UNKNOWN']) {
  single('B04', stream, 'publish', { patch: { position: { type } } }, { points: 0, quarantine: true })
}
single('B05', stream, 'markers', { upsert: [map.marker] }, none, clermont)
const t1 = 'TCL-0-20556',
  t2 = 'TCL-1-20556'
assert.equal(details[t1].data.id, details[t2].data.id)
assert.deepEqual([details[t1].data.lineId, details[t2].data.lineId], [38666, 38656])
vector(
  'B06',
  assignment,
  [
    detail(t1, { lineId: 38666 }),
    detail(t2, { lineId: 38656, oldPoints: 0, inherited: 0, revalidate: true }),
  ],
  lyon,
)
const pair = (i) => [20545, 20865].map((id) => details['TCL-' + i + '-' + id])
assert.deepEqual(
  pair(1).map((d) => d.data.journeyRef),
  pair(2)
    .map((d) => d.data.journeyRef)
    .reverse(),
)
assert.notEqual(pair(1)[0].data.journeyRef, pair(1)[1].data.journeyRef)
vector(
  'B07',
  assignment,
  [
    [{ op: 'details', responses: pair(1) }],
    [
      { op: 'details', responses: pair(2) },
      { closed: [20545, 20865], inherited: 0 },
    ],
  ],
  lyon,
)
vector('B08', assignment, [
  [{ op: 'publish', patch: { serviceDate: '2026-12-11', at: '2026-12-11T23:59:59+01:00' } }, { episodes: 1 }],
  [
    { op: 'publish', patch: { serviceDate: '2026-12-12', at: '2026-12-12T00:00:01+01:00' } },
    { episodes: 2, inherited: 0 },
  ],
])
vector('B09', assignment, [
  [{ op: 'publish', patch: {} }, { points: 1 }],
  [
    { op: 'publish', patch: { pathRef: 'S2' } },
    { points: 0, inherited: 0, abscissa: null },
  ],
])
const repeated = tracks('tcl').slice(0, 5)
assert.equal(new Set(repeated.map((f) => f.position.recordedAt)).size, 1)
assert.equal(new Set(repeated.map((f) => f.at)).size, 5)
vector(
  'B10',
  clock,
  repeated.map((frame) => [
    { op: 'journey', frame },
    {
      observations: 1,
      expiresAt: Date.parse('2026-12-11T21:35:40Z'),
      points: 0,
    },
  ]),
  lyon,
)
const delayed = details['T2C-0-51558'].data
assert.equal(Date.parse(delayed.updatedAt) - Date.parse(delayed.position.recordedAt), 30000)
vector(
  'B11',
  clock,
  [detail('T2C-0-51558', { points: 0, sourceTime: delayed.position.recordedAt })],
  clermont,
)
single(
  'B12',
  clock,
  'publish',
  {
    patch: {
      position: { recordedAt: null },
      lastSeenAt: iso(start),
      since: iso(start),
      updatedAt: iso(start),
      at: iso(start),
      maxAge: null,
    },
  },
  { points: 0, age: null },
)
vector(
  'B13',
  clock,
  ['2026-12-11T20:56:35.123456789Z', '2026-12-11T21:56:35.123456789+01:00'].map((recordedAt) => [
    { op: 'time', recordedAt, since: '2026-12-11T21:56:35.999999999+01:00[Europe/Paris]', now: start + 1000 },
    { epochNs: '1797022595123456789', observations: 1, ageSource: 'recordedAt' },
  ]),
)
const stale = details['TBM-0-9370']
const age = Math.round(stale.t - Date.parse(stale.data.position.recordedAt) / 1000)
assert(Math.abs(age - 517) < 2)
vector('B14', clock, [detail('TBM-0-9370', { points: 0, expired: true, ageSeconds: age })], bordeaux)
const jump = tracks('tbm').slice(-2)
const [a, b] = jump.map((f) => f.position)
assert.equal(Date.parse(b.recordedAt) - Date.parse(a.recordedAt), 25000)
const metres = Math.hypot(
  (b.latitude - a.latitude) * 111132,
  (b.longitude - a.longitude) * 111320 * Math.cos((a.latitude * Math.PI) / 180),
)
assert(metres > 5450 && metres < 5550)
vector(
  'B15',
  path,
  [
    [{ op: 'journey', frame: jump[0] }],
    [
      { op: 'journey', frame: jump[1] },
      { ...none, suspended: true },
    ],
  ],
  bordeaux,
)
assert.equal(map.path.pathRef, computed.pathRef)
vector(
  'B16',
  path,
  [
    [{ op: 'path', value: map.path }],
    ...tracks('t2c').map((frame) => [
      { op: 'journey', frame },
      { points: 0, gps: false, nearPath: true },
    ]),
  ],
  clermont,
)
for (const patch of [
  { version: 'unknown' },
  {
    points: [
      [0, 0],
      [900, 0],
    ],
    distances: [0, 1],
  },
]) {
  single('B17', path, 'path', { value: patch }, { points: 0, selected: null })
}
vector(
  'B18',
  path,
  [null, 0, 180].map((bearing) => [
    { op: 'publish', patch: { bearing, direction: null } },
    { directions: [], points: 0 },
  ]),
)
for (const labels of [
  ['aller', 'retour'],
  ['retour', 'aller'],
]) {
  for (const [city, target] of [
    ['tcl', '1'],
    ['tbm', '0'],
  ]) {
    single(
      'B19',
      path,
      'resolve',
      { direction: 'OUTBOUND', labels, bindings: { S0: target } },
      { directions: [target] },
      [city],
    )
  }
}
single(
  'B20',
  service,
  'publish',
  { patch: { destination: null, partial: true, calls: [{ stopName: 'Dernier visible' }] } },
  { branch: null, destination: null, points: 0 },
)
const passed = details['TCL-1-20531']
assert(
  passed.data.calls.length > 0 &&
    passed.data.calls.every((c) => !c.expectedTime || Date.parse(c.expectedTime) < passed.t * 1000),
)
vector('B21', service, [detail('TCL-1-20531', { ...none, future: 0 })], lyon)
vector('B22', service, [
  [
    { op: 'loop', orders: [2, 8], stopRef: 'P', boardOrder: 8 },
    { joined: true, occurrence: 8 },
  ],
  [
    { op: 'loop', orders: [2, 8], stopRef: 'P', boardOrder: null },
    { joined: false, points: 0 },
  ],
])
for (const [restriction, arrival] of [
  ['SKIPPED', false],
  ['NO_PICKUP', true],
  ['ALERT_CONFLICT', false],
]) {
  for (const mode of ['departure', 'arrival'])
    single(
      'B23',
      service,
      'call',
      { restriction, mode, dropOff: true },
      { served: mode === 'arrival' && arrival },
    )
}
single(
  'B24',
  service,
  'call',
  { atStop: true, stopRef: null, requested: 'voisin' },
  { atPlatform: false, points: 0 },
)
const macu = read('fixtures/macu.json')
assert.deepEqual(macu.stopPoints.map((p) => p.ref.split(':').at(-1)).sort(), ['MACUB', 'MACUS'])
single(
  'B25',
  service,
  'link',
  { area: macu, requested: 'MACUA', mode: 'TRAMWAY' },
  { joined: false, points: 0 },
  clermont,
)

for (const [id, city, total, forecasts, tracked] of [
  ['B26', 'tcl', 8, 5, 2],
  ['B27', 'tbm', 6, 5, 2],
  ['B28', 't2c', 4, 1, 1],
]) {
  const value = board(city),
    lineId = profiles[city][1]
  const rows = value.departures.filter((d) => d.lineId === lineId)
  assert.deepEqual(
    [
      rows.length,
      rows.filter((x) => x.realtime && x.expectedTime).length,
      rows.filter((x) => x.tracked).length,
    ],
    [total, forecasts, tracked],
  )
  single(
    id,
    departure,
    'board',
    { value, lineId, now: Date.parse(value.at) },
    { forecasts, tracked, scheduled: total - forecasts, points: 0, foreign: 0 },
    [city],
  )
}
const row = board('t2c').departures[0]
for (const field of ['realtime', 'expectedTime', 'both']) {
  const value = { ...row }
  if (field !== 'realtime') delete value.expectedTime
  if (field !== 'expectedTime') delete value.realtime
  single(
    'B29',
    departure,
    'entry',
    { value },
    { forecasts: 0, plannedTime: row.aimedTime, points: 0 },
    clermont,
  )
}
const independent = board('tbm').departures.find(
  (x) => x.lineId === 42 && x.realtime && !x.tracked && !x.journeyId,
)
assert(independent?.expectedTime)
single(
  'B30',
  departure,
  'entry',
  { value: independent },
  { forecasts: 1, points: 0, joined: false },
  bordeaux,
)
const call = Object.values(details)
  .flatMap((d) => d.data?.calls ?? [])
  .find((c) => c.expectedArrivalTime && c.expectedArrivalTime !== c.expectedTime)
assert(call)
for (const [mode, expected] of [
  ['arrival', call.expectedArrivalTime],
  ['departure', call.expectedTime],
]) {
  single('B31', service, 'extractTime', { call, mode }, { time: expected }, bordeaux)
}
const d = details['TBM-2-9446']
const announced = board('tbm').departures.find((x) => x.journeyId === d.data.id)
const actual = d.data.calls.find((x) => x.stopRef === announced.stopRef)
assert.equal(Date.parse(actual.expectedTime) - Date.parse(announced.expectedTime), 25000)
vector(
  'B32',
  departure,
  [
    [{ op: 'board', value: board('tbm') }],
    detail('TBM-2-9446', {
      boardTime: announced.expectedTime,
      callTime: actual.expectedTime,
      joined: false,
      cardsForOccurrence: 1,
    }),
  ],
  bordeaux,
)
single(
  'B33',
  departure,
  'entries',
  {
    values: [
      independent,
      { ...independent, expectedTime: independent.expectedTime.replace(/:\d\d\+/, ':50+') },
    ],
  },
  { forecasts: 2, joined: false, points: 0 },
  bordeaux,
)
vector('B34', socket, [
  [{ op: 'sync', generation: 1 }, { points: 1 }],
  [{ op: 'disconnect' }, none],
  [{ op: 'connect', generation: 2 }, none],
  [{ op: 'upsert', generation: 1, markerId: 'M1' }, none],
  [{ op: 'sync', generation: 2 }, { points: 1 }],
])
vector('B35', socket, [
  [{ op: 'view', seq: 1, upsert: ['M1'] }, { visible: ['M1'] }],
  [
    { op: 'view', seq: 2, remove: ['M1'] },
    { visible: [], ended: false },
  ],
  [{ op: 'delta', seq: 1, upsert: ['M1'] }, { visible: [] }],
  [{ op: 'delta', seq: 2, upsert: ['M2'] }, { visible: ['M2'] }],
  [{ op: 'delta', seq: 1, remove: ['M2'] }, { visible: ['M2'] }],
])
vector('B36', socket, [
  [{ op: 'sync', generation: 1 }, { points: 1 }],
  [{ op: 'delta', at: start + 10000 }, { expiresAt: start + 60000 }],
  [{ op: 'revoke', markerId: 'M1' }, { points: 0 }],
])
vector('B37', socket, [
  [
    { op: 'sync', generation: 1 },
    { points: 1, forecasts: 1 },
  ],
  [
    { op: 'disconnect', channel: 'journey' },
    { points: 0, forecasts: 1 },
  ],
  [{ op: 'advance', ms: 60000 }, none],
])
vector(
  'B38',
  socket,
  [
    [{ op: 'board', value: board('t2c'), now: Date.parse(board('t2c').at) }, { forecasts: 1 }],
    [{ op: 'advance', ms: 59999 }, { forecasts: 1 }],
    [{ op: 'board', value: board('t2c') }, { forecasts: 1 }],
    [{ op: 'advance', ms: 1 }, none],
  ],
  clermont,
)
for (const surface of ['desktop', 'mobile', 'accessibility']) {
  single(
    'B39',
    'rendu multicanal',
    'render',
    { surface, positions: [computed, jump[1]], board: independent, scheduled: iso(start + 180000) },
    { realBadges: 0, points: 0, sources: ['BT', 'GTFS'], contextualTime: true },
  )
}
for (const channel of ['ws', 'relay'])
  for (const status of [401, 403, 429]) {
    for (const valid of [true, false])
      single(
        'B40',
        'autorisation des flux',
        'denied',
        { channel, status, valid, retryAfter: 60 },
        { ...none, otherProviders: 0, retriesBeforeDeadline: 0, scheduled: valid ? 1 : 0 },
      )
  }
