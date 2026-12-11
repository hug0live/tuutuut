// Port de recette. Le pilote ne reçoit jamais les résultats attendus.
import assert from 'node:assert/strict'
import { cities, profiles, start, iso, permutations } from './lab.mjs'

export const vectors = new Map()
export function vector(id, capability, events, cityList = cities) {
  assert(
    events.some(([, expected]) => expected && Object.keys(expected).length),
    id,
  )
  if (!vectors.has(id)) vectors.set(id, { capability, series: [] })
  const group = vectors.get(id)
  assert.equal(group.capability, capability)
  for (const city of cityList) group.series.push({ city, events })
}
export function witness(city) {
  const [networkId, lineId, route] = profiles[city]
  return {
    networkId,
    lineId,
    route,
    revision: 'r',
    validFrom: '20261201',
    validTo: '20261231',
    now: start,
    budgetMs: 60000,
    maxGapMs: 30000,
    maxSpeed: 20,
    radius: 10,
    errorM: 10,
    shape: [
      [0, 0],
      [900, 0],
      [1000, 0],
    ],
    certified: true,
    active: true,
    archivedAt: null,
    vehicleId: 1,
    ref: 'V1',
    markerId: 'M1',
    status: 'online',
    journeyRef: 'C0',
    serviceDate: '2026-12-11',
    pathRef: 'S0',
    direction: '0',
    destination: 'T',
    position: { type: 'GPS', recordedAt: iso(start), x: 220, y: 0 },
    target: { stopRef: 'P', stopOrder: 2, x: 900 },
    calls: [
      {
        stopRef: 'P',
        stopOrder: 2,
        callStatus: 'SCHEDULED',
        realtime: true,
        expectedTime: iso(start + 90000),
        flags: [],
      },
    ],
    board: {
      at: iso(start),
      stopRef: 'P',
      tracked: true,
      realtime: true,
      journeyId: 'M1',
      expectedTime: iso(start + 90000),
    },
  }
}
export const positive = [
  [
    { op: 'publish', patch: {} },
    { directions: ['0'], points: 1, forecasts: 1, scheduled: 0 },
  ],
]
export async function execute(driver, series, check) {
  for (const [index, { city, events }] of series.entries()) {
    const ctx = await driver.open(witness(city))
    try {
      for (const [i, [event, expected]] of events.entries()) {
        const result = await ctx.step(structuredClone(event))
        if (expected)
          for (const [key, value] of Object.entries(expected)) {
            check(city + ' #' + index + ' étape ' + i + ' ' + event.op + ' ' + key, result[key], value)
          }
      }
    } finally {
      await ctx.close?.()
    }
  }
}

for (const order of permutations([1, 2, 3])) {
  const events = ['A', 'B', 'A'].map((line, i) => [{ op: 'select', line, generation: i + 1 }, { points: 0 }])
  let live = []
  for (const generation of order) {
    if (generation === 3) live = [3]
    events.push([
      { op: 'response', generation, vehicleId: generation },
      { visible: live, historyGenerations: live, cacheGenerations: live },
    ])
  }
  vector('Q03.2', 'générations et cache', events)
}
const track = (xs, final, extra = {}) =>
  xs.map((x, i) => [
    { op: 'measure', x, y: 0, at: start + i * 10000, ...extra },
    i === xs.length - 1 ? final : { points: 0 },
  ])
for (const [xs, geometric] of [
  [[100, 160, 220], '0'],
  [[220, 160, 100], '1'],
]) {
  vector(
    'Q10.2',
    'hypothèses de sens',
    track(xs, { geometric, points: 0, forecasts: 0 }, { journeyRef: null }),
  )
}
for (const order of [
  ['0', '1'],
  ['1', '0'],
]) {
  vector(
    'Q10.3',
    'affectation commerciale',
    order.map((direction) => [
      { op: 'subscribe', direction },
      { directions: direction === '0' || order[0] === '0' ? ['0'] : [] },
    ]),
  )
}
vector(
  'Q10.4',
  'conflit de sens',
  track([220, 160, 100], { points: 0, forecasts: 0, conflict: true }, { direction: '0' }).map(([e, v], i) => [
    e,
    i === 2 ? v : undefined,
  ]),
)
for (const [age, admit] of [
  [-1, 0],
  [0, 1],
  [59999, 1],
  [60000, 0],
  [60001, 0],
]) {
  vector('Q11.2', 'âge certifié', [
    [{ op: 'age', age, error: 0, targetConfirmedNow: true }, { points: admit }],
  ])
}
for (const [error, points] of [
  [1000, 0],
  [999, 1],
]) {
  vector('Q11.4', 'incertitude temporelle', [
    [{ op: 'age', age: 59000, error, targetConfirmedNow: true }, { points }],
  ])
}
vector('Q11.5', 'borne de bout en bout', [
  [
    { op: 'bound', recordedAt: null, maxAge: 20000, measurement: 'p', targetConfirmedNow: true },
    { points: 1 },
  ],
  [{ op: 'advance', ms: 39999 }, { points: 1 }],
  [{ op: 'bound', recordedAt: null, maxAge: 20000, measurement: 'p' }, { points: 1 }],
  [{ op: 'advance', ms: 1 }, { points: 0 }],
])
for (const order of [
  [0, 1],
  [1, 0],
])
  vector(
    'Q11.6',
    'fenêtres de mesure',
    order.map((i) => [
      {
        op: 'measure',
        x: 100 + i * 60,
        window: [start + 5000 * i, start + 5000 * i + 6000],
        journeyRef: null,
      },
      { geometric: null, movement: null, points: 0 },
    ]),
  )
vector('Q13.2', 'branches', [
  [
    {
      op: 'branches',
      target: 'Y',
      routes: [
        ['O', 'P', 'Y'],
        ['O', 'P', 'Z'],
      ],
      observed: ['O', 'P'],
    },
    { branch: null, points: 0, forecasts: 0 },
  ],
  [
    { op: 'visit', stopRef: 'Z' },
    { branch: 'Z', points: 0, forecasts: 0 },
  ],
])
for (const patch of [{ terminus: 'O' }, { cancelled: true }, { callStatus: 'SKIPPED' }]) {
  vector('Q13.3', 'desserte commerciale', [
    [
      { op: 'publish', patch },
      { points: 0, forecasts: 0 },
    ],
  ])
}
vector(
  'Q13.4',
  'preuve de course',
  [0, 180000].map((shift) => [
    { op: 'match', journeyRef: null, departures: [start + 90000, start + 210000], shift },
    { journey: null, points: 0 },
  ]),
)
vector('Q13.5', 'franchissement possible', [
  [
    { op: 'measure', x: 100, targetX: 300, age: 10000, errorM: 0, confirmationAge: 10000 },
    { points: 0, upcoming: false },
  ],
])
for (const lanes of [
  [0, 12],
  [12, 0],
])
  vector('Q14.1', 'formes concurrentes', [
    [
      { op: 'project', lanes, x: 100, y: 6 },
      { candidates: 2, selected: null, points: 0 },
    ],
  ])
for (const [y, candidates] of [
  [11, 0],
  [10, 1],
])
  vector('Q14.2', 'corridor', [
    [
      { op: 'project', lanes: [0], x: 100, y },
      { candidates, points: 0 },
    ],
  ])
vector('Q14.4', 'continuité GPS', [
  [
    {
      op: 'project',
      shape: [
        [0, 0],
        [0, 0],
        [1000, 0],
      ],
      x: 10,
      y: 0,
    },
    { candidates: 1 },
  ],
])
vector('Q14.4', 'continuité GPS', track([100, 600], { points: 0, conflict: true }, { journeyRef: null }))
vector('Q14.4', 'continuité GPS', [
  [
    {
      op: 'project',
      shape: [
        [0, 0],
        [100, 100],
        [0, 100],
        [100, 0],
      ],
      x: 50,
      y: 50,
    },
    { candidates: 2 },
  ],
])
vector('Q18.3', 'prévision indépendante', [
  [
    { op: 'forecast', source: 'BT', expectedTime: iso(start + 90000), tracked: false },
    { points: 0, forecasts: 1, label: 'BT' },
  ],
  [
    { op: 'forecast', source: 'local', expectedTime: iso(start + 90000) },
    { points: 0, forecasts: 0, label: null },
  ],
])
vector('Q20.2', 'activation datée', [
  [{ op: 'stage', revision: 'r+1', from: '20270101', to: '20270131' }, { active: 'r' }],
  [{ op: 'clock', at: '2027-01-01T00:00:00+01:00' }, { active: 'r+1' }],
  [{ op: 'import', revision: 'r+2', error: 'IO' }, { active: 'r+1' }],
  [
    { op: 'clock', at: '2027-02-01T00:00:00+01:00' },
    { active: null, scheduled: 0 },
  ],
])
for (const defect of ['checksum', 'schema', 'mode', 'binding']) {
  vector('Q20.3', 'validation de catalogue', [
    [
      { op: 'import', revision: 'r+1', defect },
      { active: 'r', blocked: true },
    ],
  ])
}
for (const late of [false, true]) {
  const publish = [
    { op: 'activate', revision: 'r+1', removed: ['P'] },
    { active: 'r+1', points: 0, selectionValid: false },
  ]
  const reply = [
    { op: 'response', revision: 'r' },
    late ? { active: 'r+1', points: 0, history: 0 } : { active: 'r' },
  ]
  vector('Q20.4', 'révision atomique', [
    [{ op: 'request', revision: 'r' }],
    ...(late ? [publish, reply] : [reply, publish]),
  ])
}
