// Exécuté avant React, dans un profil jetable. Aucune requête HTTP métier.
function install({ city, selections, catalog, network, rows, fault, hold, second, certified, board }) {
  delete Navigator.prototype.serviceWorker
  const key = 'tuutuut::watch-selections::' + city
  if (city) {
    localStorage.setItem('tuutuut::selected-city-id', city)
    localStorage.setItem(key, fault === 'json' ? '[' : JSON.stringify(selections))
    localStorage.setItem(
      'tuutuut::selected-lines-by-city',
      JSON.stringify({
        cities: {
          [city]: { selectedLineIds: [catalog.lines[0].id] },
        },
      }),
    )
  }
  if (fault === 'denied')
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('refus', 'SecurityError')
      },
    })
  if (fault === 'quota')
    Storage.prototype.setItem = () => {
      throw new DOMException('quota', 'QuotaExceededError')
    }
  const net = (window.net = {
    rows,
    second,
    hold,
    mode: 200,
    calls: [],
    pending: [],
    renders: [],
    unknown: [],
  })
  // Horloge de mesure fixe. Une relecture ne rajeunit jamais le témoin.
  const at = Date.now()
  const bindings = [
    ['A', 101, 'T2C', 23931, 'T2C:Line:A'],
    ['Y', network.id, city === 'bordeaux' ? 'TBM' : 'T2C', 99000, 'test:Line:Y'],
    ['59', 4, 'TBM', 42, 'TBM:Line:59'],
  ].map(([route, networkId, networkRef, lineId, reference]) => ({
    route,
    networkId,
    networkRef,
    lineId,
    reference,
    mode: 'TRAMWAY',
    revision: 'r',
    source: 'R14',
    from: at - 86400000,
    until: at + 86400000,
  }))
  const measures = new Map(
    certified
      ? [...rows, ...second].map((r) => [
          r.activity.lineId + ":" + r.id,
          {
            vehicleId: r.id,
            markerId: r.activity.markerId,
            ref: r.ref,
            lineId: r.activity.lineId,
            networkId: r.networkId,
            journeyRef: 'C' + r.id,
            serviceDate: '2026-12-11',
            pathRef: 'S',
            direction: '0',
            status: 'online',
            active: true,
            certified: true,
            window: [at, at],
            served: true,
            position: { type: 'GPS', x: r.id === 98765 ? 380 : 220, y: 0 },
            destination: city === 'bordeaux' ? 'Le Haillan Rostand' : 'La Pardieu Gare',
            confirmedAt: at,
            expires: at + 60000,
          },
        ])
      : [],
  )
  window.testAccess = {
    bindings,
    board: () => board,
    proof(row, stops) {
      const m = measures.get(row.lineId + ":" + row.vehicleId)
      const stopRef = city === 'bordeaux' ? '7337' : 'PAGAA'
      if (!m || stops.at(-1)?.stopId !== stopRef || stops.length < 3) return
      const target = { stopRef, stopOrder: stops.length, x: 900 }
      const distances = stops.map((_, i) => (i === 0 ? 0 : 300 + (600 * (i - 1)) / (stops.length - 2)))
      const limits = { budgetMs: 60000, maxGapMs: 30000, maxSpeed: 20, radius: 10, errorM: 10 }
      const route = {
        networkId: m.networkId,
        lineId: m.lineId,
        pathRef: 'S',
        shape: [
          [0, 0],
          [900, 0],
          [1000, 0],
        ],
        direction: '0',
        limits,
      }
      return { proof: { ...m, target }, route, distances }
    },
  }
  const all = (selector) => Array.from(document.querySelectorAll(selector))
  window.snapshot = () => ({
    markers: all('.combined-diagram .vehicle-marker title').map((x) =>
      x.textContent.split(' ')[0].split(':').at(-1),
    ),
    real: all('.next-arrival-card__source--realtime').length,
    cards: all('.next-arrival-card,.mobile-arrivals-card__item')
      .map((x) => x.textContent)
      .join(' '),
    meta: all('.line-diagram__meta')
      .filter((x) => !x.textContent.includes('En attente'))
      .map((x) => x.textContent)
      .join(' '),
    warning: all('.inline-warning').filter((x) => x.getClientRects().length > 0).length,
    dirs: all('.direction-caption').map((x) => x.textContent),
    loading: all('.combined-diagram--loading').length,
  })
  new MutationObserver(() => {
    const s = snapshot()
    const frame = JSON.stringify([s.loading, s.meta, s.real, s.markers, s.dirs])
    if (net.renders.at(-1) !== frame) net.renders.push(frame)
  }).observe(document, { subtree: true, childList: true, characterData: true })
  AbortSignal.timeout = (ms) => {
    const ctrl = new AbortController()
    setTimeout(() => ctrl.abort(new DOMException('expiration', 'TimeoutError')), ms)
    return ctrl.signal
  }
  net.release = (kind = null) =>
    net.pending.filter((x) => !kind || x.kind === kind).forEach((x) => x.finish())
  window.fetch = (url, options = {}) => {
    const path = new URL(url, location.href).pathname
    const kind = path.includes('BusCatalog')
      ? 'catalog'
      : path.includes('/networks/')
        ? 'network'
        : path.endsWith('/online-vehicles')
          ? path.includes('/99000/')
            ? 'Y'
            : 'X'
          : 'unknown'
    if (kind === 'unknown') net.unknown.push(path)
    const call = { kind, at: Date.now(), path, aborted: false }
    net.calls.push(call)
    const data = { catalog, network, X: net.rows, Y: net.second }[kind]
    const mode = kind === 'X' || kind === 'Y' ? net.mode : 200
    return new Promise((resolve, reject) => {
      const finish = () => {
        net.pending = net.pending.filter((x) => x.finish !== finish)
        if (mode === 'html' || mode === 'json') resolve(new Response(mode === 'html' ? '<html/>' : '['))
        else
          resolve(
            Response.json(data, {
              status: mode === 'timeout' ? 200 : mode,
              headers: { 'Retry-After': '60' },
            }),
          )
      }
      if (net.hold.includes(kind) || mode === 'timeout') {
        net.pending.push({ kind, finish })
        options.signal?.addEventListener(
          'abort',
          () => {
            call.aborted = true
            reject(options.signal.reason)
          },
          { once: true },
        )
      } else finish()
    })
  }
}
