// Exécute les modules du dépôt dans une VM neuve par expérience (caches compris).
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { build } from 'esbuild'
import { isDeepStrictEqual } from 'node:util'
import assert from 'node:assert/strict'
import { witness } from './witness.mjs'

export const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url)))
export const cities = ['tcl', 't2c', 'tbm']
export const capture = Object.fromEntries(cities.map((c) => [c, read('fixtures/' + c + '.json')]))
const catalogs = new Map()
export function catalog(city) {
  if (!catalogs.has(city)) catalogs.set(city, read('../../src/' + city + 'BusCatalog.json'))
  return catalogs.get(city)
}
export const start = Date.parse('2026-12-11T20:56:35Z')
export const iso = (ms) => new Date(ms).toISOString()
export const profiles = { tcl: [91, 38666, 'T1'], t2c: [101, 23931, 'A'], tbm: [4, 42, '59'] }
export const cases = new Map()
export function register(id, level, run) {
  assert(!cases.has(id), 'doublon ' + id)
  cases.set(id, { level, run })
}
export const unit = (id, run) => register(id, 'Unitaire', run)
export const integration = (id, run) => register(id, 'Intégration', run)

// Une violation ne doit jamais empêcher l'exécution des autres variantes.
export function checks() {
  const failures = []
  let count = 0
  function equal(label, actual, expected) {
    count++
    const plain = (x) =>
      Array.isArray(x)
        ? Array.from(x, plain)
        : x && typeof x === 'object'
          ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]))
          : x
    if (!isDeepStrictEqual(plain(actual), plain(expected))) {
      failures.push({ label, actual: actual ?? String(actual), expected: expected ?? String(expected) })
    }
  }
  return {
    equal,
    failures,
    get count() {
      return count
    },
  }
}
export function permutations(xs) {
  return xs.length
    ? xs.flatMap((x) => permutations(xs.filter((y) => y !== x)).map((rest) => [x, ...rest]))
    : [[]]
}
export async function attempt(fn) {
  try {
    return { value: await fn() }
  } catch (error) {
    return { error: error.message, code: error.code }
  }
}

// Seuls les exports de fonctions privées sont ajoutés en mémoire.
const bundle = await build({
  stdin: {
    contents: `
    export * from './src/services/api/adapters/transportAdapter'
    export * from './src/services/api/catalogRuntime'
    export * from './src/engine/provider'
    export { busTrackerProvider as historical } from './src/services/realtime/busTrackerProvider'
    export * from './src/components/CombinedStopDiagram'
    export * from './src/domain/arrivalEstimation'
    export * from './src/domain/vehiclePositioning'
    export * from './src/engine/acquisition'
    export * from './src/engine/bindings'
    export * from './src/engine/motion'
    export * from './src/engine/verification'
    export * from './src/engine/forecasts'
    export * from './src/engine/schedule'
    export * from './src/engine/lifecycle'
  `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'cjs',
  jsx: 'automatic',
  define: {
    'import.meta.env': '{}',
    'import.meta.url': '"http://localhost/"',
    'process.env.NODE_ENV': '"production"',
    __APP_LAST_UPDATED_AT__: '"2026-12-11T20:56:35Z"',
  },
  plugins: [
    {
      name: 'inspect',
      setup(b) {
        const exports = {
          CombinedStopDiagram:
            'filterOverlappingTheoreticalArrivals,dedupeRealtimeArrivals,toEstimatedArrival,buildCanonicalStops',
        }
        b.onLoad({ filter: /\/(CombinedStopDiagram)\.tsx?$/ }, ({ path }) => {
          const key = path.split('/').pop().split('.')[0]
          return {
            contents: readFileSync(path, 'utf8') + '\nexport { ' + exports[key] + ' }',
            loader: 'tsx',
          }
        })
      },
    },
  ],
})
const script = new Script(bundle.outputFiles[0].text)
export function lab(city = 't2c', time = start) {
  const [networkId, lineId, route] = profiles[city]
  const original = capture[city]
  const state = {
    now: time,
    requests: [],
    rows: [],
    network: structuredClone(original.network.data),
    logs: [],
    setLot(i) {
      const lot = original.lots[i]
      state.now = lot.ms
      state.rows = structuredClone(lot.data)
    },
  }
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [state.now]))
    }
    static now() {
      return state.now
    }
  }
  const module = { exports: {} }
  const console = Object.fromEntries(
    ['log', 'info', 'warn', 'error', 'debug'].map((k) => [k, (...x) => state.logs.push(x)]),
  )
  async function fetch(url, options = {}) {
    const path = url.replace(/^\/api\/bus-tracker\//, '')
    state.requests.push({ path, at: state.now, options })
    if (state.respond) {
      const result = await state.respond(path, options)
      if (result) return result
    }
    let data
    if (path === 'catalog') data = state.catalog ?? catalog(city)
    else if (/^networks\/\d+\?withDetails=true$/.test(path)) data = state.network
    else if (/^lines\/\d+\/online-vehicles$/.test(path)) data = state.rows
    else throw Error('Accès interdit ' + url)
    // Pas de sérialisation des valeurs non finies des tests internes.
    return { ok: true, status: 200, json: async () => data }
  }
  script.runInNewContext({
    module,
    exports: module.exports,
    Date: Clock,
    performance,
    fetch,
    console,
    URL,
    AbortController,
    AbortSignal: {
      timeout: (ms) => {
        assert.equal(ms, 8000)
        return new AbortController().signal
      },
    },
    Map,
    Set,
  })
  const api = { ...module.exports }
  const normalizeLineReference =
    api['normalize' + city[0].toUpperCase() + city.slice(1) + 'RealtimeLineReference']
  const line = state.network.lines.find((l) => l.id === lineId)
  const request = {
    networkId,
    line: { id: route, shortName: line.number },
    directionId: '0',
    normalizeLineReference,
    lineStops: [],
    stopById: new Map(),
  }
  function shape(points) {
    request.lineStops = points.map(([x, y = 0], sequence) => {
      const stopId = String(sequence)
      request.stopById.set(stopId, { id: stopId, lat: y / 111132, lon: x / 111320, name: stopId })
      return { stopId, stopName: stopId, sequence }
    })
  }
  shape([[0], [900], [1000]])
  function point(x = 220, id = 1, y = 0) {
    const timestamp = iso(state.now)
    return {
      id,
      networkId,
      ref: city + ':Vehicle:' + id,
      archivedAt: null,
      type: 'TRAMWAY',
      operatorId: null,
      lastSeenAt: timestamp,
      activity: {
        status: 'online',
        since: timestamp,
        lineId,
        markerId: city + ':Marker:' + id,
        position: { latitude: y / 111132, longitude: x / 111320 },
      },
    }
  }
  // Liaisons du profil de recette uniquement. Aucune découverte par numéro.
  const feed = new api.Feed('/api/bus-tracker')
  const bindings = original.network.data.lines.map((x) => ({
    networkId,
    networkRef: city.toUpperCase(),
    lineId: x.id,
    reference: x.references[0],
    route: x.type === 'SUBWAY' ? 'MA' : x.references[0].split(':').at(-1),
    mode: x.type,
    source: 'R14',
    from: start - 86400000,
    until: start + 86400000,
    revision: 'r',
  }))
  bindings.push({
    ...bindings.find((b) => b.route === route),
    route: 'X',
    lineId: 9000,
    reference: 'test:Line:X',
  })
  const adapter = api.createTransportAdapter({
    networkId,
    catalogUrl: 'catalog',
    catalogLabel: city,
    normalizeLineReference,
    source: {},
    access: { bindings },
  })
  async function acquire(rows, extra) {
    state.rows = rows
    const key = extra.line?.id ?? route
    const binding = { ...bindings.find((b) => b.route === key), ...extra }
    if (extra.networkId)
      binding.networkRef = Object.keys(profiles)
        .find((c) => profiles[c][0] === extra.networkId)
        .toUpperCase()
    return feed.list(binding, undefined, extra.generation).catch((e) => {
      if (e.code === 'CANCELLED' || e.code === 'STALE') return { candidates: [], stale: true }
      throw e
    })
  }
  async function candidates(rows = state.rows, extra = {}) {
    const { candidates } = await acquire(rows, extra)
    return candidates
  }
  const profile = witness(city)
  const tracks = new api.Tracks(profile)
  api.vehicleDirectionSnapshots = tracks.snapshots
  api.estimateVehicleDirection = (key, x, time) => {
    const t = api.windowOf(time)
    const result = tracks.observe(key, { episode: key, x: x * 1000, y: 0, s: x * 1000, window: t })
    return { ...result, status: result.inferredDirection === 'unknown' ? 'UNKNOWN' : 'IN_TRANSIT' }
  }
  async function track(rows, extra = {}) {
    const data = await acquire(rows, extra)
    if (data.stale) return []
    return api.follow(
      tracks,
      data.candidates,
      data.candidates[0]?.lineId ?? lineId,
      request.lineStops,
      request.stopById,
      (c) => c.position.window ?? api.windowOf(c.position.recordedAt ?? iso(state.now)),
      profile.radius,
    )
  }
  async function poll(rows = state.rows, extra = {}) {
    const observed = await track(rows, extra)
    return observed.filter((c) => {
      const a = c.activity,
        p = c.position
      const proof = {
        ...profile,
        vehicleId: Number(c.vehicleId),
        ref: c.ref,
        markerId: c.marker,
        networkId: c.networkId,
        lineId: extra.details?.lineId ?? c.lineId,
        direction: a.directionId ?? null,
        journeyRef: a.journeyRef ?? null,
        pathRef: a.pathRef ?? profile.pathRef,
        position: { type: p.type, x: observed.length ? c.scalar : NaN, y: 0 },
        window: api.windowOf(p.recordedAt),
        expires: state.now + profile.budgetMs,
        confirmedAt: state.now,
        served: a.confirmed === true,
      }
      const route = { ...profile, limits: profile }
      return (
        api.assess(proof, route, new api.Tracks(profile), state.now).admitted &&
        proof.direction === (extra.directionId ?? request.directionId)
      )
    })
  }
  async function timed(rows, extra) {
    const observed = await track(rows, extra)
    return observed.filter(() =>
      api.fresh([extra.received - extra.endToEndBound, extra.received], state.now, profile.budgetMs),
    )
  }
  function passages(vehicles, target = '1') {
    return adapter.getRealtimePassages(target, [
      { lineId: route, directionId: request.directionId, vehicles },
    ])
  }
  return Object.assign(state, {
    bindings,
    api,
    adapter,
    request,
    line,
    shape,
    point,
    candidates,
    track,
    timed,
    poll,
    passages,
  })
}

export function timetable(date, seconds, days = '1111111') {
  return {
    stops: [{ id: 'P', name: 'Parc', lat: 0, lon: 0 }],
    lines: [],
    theoreticalTimetables: {
      services: [{ id: '39', startDate: date, endDate: date, days }],
      exceptions: {},
      stopSchedules: { 'A|0|P': [[0, [seconds]]] },
    },
  }
}
export const planned = (l, stop = 'P', lineId = 'A') =>
  l.adapter.getRealtimePassages(stop, [{ lineId, directionId: '0', vehicles: [] }])
