import { createHash } from 'node:crypto'
import { lab, iso, timetable, planned, attempt } from './lab.mjs'

// Adaptateur du vocabulaire des scénarios vers les API métier. Aucune lecture des
// identifiants de recette, des oracles, ou du rapport de référence.
export function open(profile) {
  const city = profile.networkId === 91 ? 'tcl' : profile.networkId === 101 ? 't2c' : 'tbm'
  const l = lab(city),
    api = l.api
  const route = { ...profile, reverseDirection: '1', limits: { ...profile } }
  const session = new api.LiveSession(route)
  const registry = new api.Registry(['TRAMWAY'], [profile.lineId])
  const { lineId, networkId, markerId, target } = profile
  const selected = new Set()
  let now = profile.now,
    revision = profile.revision,
    request,
    visibleMap = false,
    blocked = false
  let routes = [],
    observed = [],
    diagnostic = {},
    scheduled = [],
    citations = [],
    previousMarker,
    joined
  const samples = new Set()
  function stage(name, from, to, removed = [], defect) {
    const data = {
      name,
      from,
      to,
      stops: [target.stopRef].filter((s) => !removed.includes(s)),
      modes: ['TRAMWAY'],
      lines: [lineId],
    }
    if (defect === 'mode') data.modes = []
    if (defect === 'binding') data.lines = []
    if (defect === 'schema') delete data.stops
    const hash = createHash('sha256').update(JSON.stringify(data)).digest('hex')
    return registry.stage({ ...data, digest: defect === 'checksum' ? '' : hash }, hash)
  }
  stage(revision, profile.validFrom, profile.validTo)
  function row(patch = {}, window) {
    const value = { ...profile, ...patch, position: { ...profile.position, ...patch.position } }
    const calls = value.calls.map((c) => ({
      ...c,
      callStatus: value.callStatus ?? c.callStatus,
      cancelled: value.cancelled,
    }))
    const served = api.serves(calls, value.target, now, value)
    return {
      ...value,
      served,
      confirmedAt: value.confirmedAt ?? profile.now,
      expires: profile.now + profile.budgetMs,
      window: window === undefined ? api.windowOf(value.position.recordedAt) : window,
    }
  }
  function entries(list, at = iso(now)) {
    const ref = list[0]?.stopRef
    session.updateBoard({ at, stopPointRef: ref, departures: list }, ref, now)
  }
  function publish(proof, withBoard = false) {
    diagnostic = session.accept(proof, now)
    if (withBoard)
      session.updateLinkedBoard(
        proof,
        diagnostic,
        {
          at: profile.board.at,
          stopPointRef: profile.board.stopRef,
          departures: [{ ...profile.board, lineId, lineNetworkId: networkId, callStatus: 'SCHEDULED' }],
        },
        now,
      )
  }
  function ingest(data) {
    const info = session.details.observe(data, now)
    if (info.changed || info.suspended) session.revoke(data.id)
    const matching = session.current(now).board.filter((x) => x.marker === data.id)
    const match = matching.length === 1 ? api.compareCall(matching[0], data) : undefined
    joined = match?.joined
    return {
      ...info,
      ...match,
      cardsForOccurrence: matching.length,
      revalidate: info.changed,
      oldPoints: session.current(now).points.filter((p) => p.proof.lineId !== info.lineId).length,
    }
  }
  function snapshot() {
    const state = session.current(now)
    const forecasts = state.board.filter((x) => x.source === 'BT')
    const ids = state.points.map((x) => x.proof.vehicleId)
    const active = registry.current(now)
    const proof = state.points[0]?.proof
    const view = api.presentation([...forecasts, ...citations, ...scheduled], now)
    return {
      active: active?.name ?? null,
      blocked,
      selectionValid: !!active?.stops.includes(target.stopRef),
      points: state.points.length,
      forecasts: forecasts.length,
      tracked: forecasts.filter((x) => x.marker).length,
      scheduled: scheduled.length + state.board.filter((x) => x.source === 'PLANNED').length,
      directions: [...new Set(state.points.map((p) => p.proof.direction))],
      visible: visibleMap ? [...session.view.markers] : ids,
      ended: session.view.ended.size > 0,
      historyGenerations: [...session.events.history.keys()],
      cacheGenerations: [...session.events.cache.keys()],
      history: session.tracks.snapshots.size,
      episodes: session.episodeCount,
      foreign: state.board.filter((x) => x.lineId !== lineId).length,
      plannedTime: state.board[0]?.plannedTime,
      joined: !!joined,
      realBadges: state.points.length,
      expiresAt: state.points[0]?.expires,
      movement: diagnostic.geometric ?? null,
      branch: api.branch(routes, observed) ?? null,
      destination: proof?.destination ?? null,
      journey: proof?.journeyRef ?? null,
      quarantine: diagnostic.reasons?.includes('gps'),
      retained: session.view.markers.has(previousMarker),
      otherProviders: l.requests.filter(
        (x) =>
          x.path !== 'catalog' &&
          !x.path.startsWith('networks/') &&
          !x.path.startsWith('lines/') &&
          x.path !== 'ws',
      ).length,
      sources: view.map((x) => x.source),
      contextualTime: view.length > 0 && view.every((x) => x.time && x.context),
      label: forecasts[0]?.source ?? null,
      ...diagnostic,
    }
  }
  return {
    async step(e) {
      switch (e.op) {
        case 'select':
        case 'connect':
          session.connect(revision)
          break
        case 'sync':
        case 'upsert': {
          const full = e.op === 'sync'
          if (full && session.events.generation === 0) session.connect(revision)
          session.receive(e.generation, revision, [row({ markerId: e.markerId ?? markerId })], now, full)
          if (full && e.generation === session.events.generation)
            entries([{ ...profile.board, lineId, lineNetworkId: networkId, callStatus: 'SCHEDULED' }])
          break
        }
        case 'response':
          session.receive(
            e.generation ?? request,
            e.revision ?? revision,
            [row({ vehicleId: e.vehicleId ?? profile.vehicleId })],
            now,
            true,
          )
          break
        case 'request':
          request = session.connect(e.revision)
          break
        case 'subscribe':
          selected.add(e.direction)
          if (selected.has(profile.direction)) publish(row())
          break
        case 'publish':
          publish(row(e.patch), true)
          break
        case 'measure': {
          if (e.at !== undefined) now = e.at
          if (e.window) now = Math.max(now, e.window[1])
          if (e.errorM !== undefined) route.limits.errorM = e.errorM
          const when = now - (e.age ?? 0)
          const proof = row(
            {
              position: { x: e.x, y: e.y ?? 0, recordedAt: iso(when) },
              target: { ...target, x: e.targetX ?? target.x },
              confirmedAt: now - (e.confirmationAge ?? 0),
              journeyRef: 'journeyRef' in e ? e.journeyRef : profile.journeyRef,
              direction: e.direction ?? profile.direction,
            },
            e.window,
          )
          publish(proof)
          break
        }
        case 'age':
          publish(
            row({ confirmedAt: now, position: { recordedAt: iso(now - e.age) } }, [
              now - e.age - e.error,
              now - e.age + e.error,
            ]),
          )
          break
        case 'bound':
          publish(
            row(
              { position: { recordedAt: null }, confirmedAt: now },
              session.bounded(e.measurement, now, e.maxAge),
            ),
          )
          break
        case 'time': {
          const stamp = api.epochNs(e.recordedAt)
          if (stamp !== null) samples.add(stamp)
          diagnostic = {
            epochNs: String(stamp),
            observations: samples.size,
            ageSource: stamp === null ? null : 'recordedAt',
          }
          break
        }
        case 'advance':
          now += e.ms
          break
        case 'branches':
          routes = e.routes
          observed = e.observed
          break
        case 'visit':
          observed.push(e.stopRef)
          break
        case 'match':
          publish(row({ journeyRef: e.journeyRef }))
          break
        case 'project': {
          const shapes = e.lanes
            ? e.lanes.map((y) => [
                [0, y],
                [1000, y],
              ])
            : [e.shape]
          const hits = shapes.flatMap((s) => api.project(s, e.x, e.y, profile.radius))
          diagnostic = { candidates: hits.length, selected: api.unique(hits) ?? null }
          break
        }
        case 'stage':
          blocked = !stage(e.revision, e.from, e.to)
          break
        case 'clock':
          now = Date.parse(e.at)
          break
        case 'import':
          blocked = !!e.error || !stage(e.revision, profile.validFrom, profile.validTo, [], e.defect)
          break
        case 'activate':
          if (stage(e.revision, profile.validFrom, profile.validTo, e.removed)) {
            revision = e.revision
            session.connect(revision)
          }
          break
        case 'markers':
          session.view.update(
            0,
            e.upsert.map((x) => x.id),
            [],
            true,
          )
          break
        case 'open':
          previousMarker = e.markerId
          session.view.update(0, [previousMarker], [], true)
          break
        case 'detail': {
          const r = e.response
          now = Math.round(r.t * 1000)
          if (r.status !== 200) session.revoke(previousMarker)
          else diagnostic = ingest(r.data)
          break
        }
        case 'details': {
          const infos = e.responses.map((r) => {
            now = Math.round(r.t * 1000)
            return ingest(r.data)
          })
          diagnostic = {
            closed: infos.filter((x) => x.changed).map((x) => x.vehicle),
            inherited: infos.reduce((n, x) => n + x.inherited, 0),
          }
          break
        }
        case 'journey':
          now = Date.parse(e.frame.at)
          diagnostic = ingest(e.frame)
          break
        case 'path':
          diagnostic = { selected: session.details.pathUpdate(e.value) ? e.value.pathRef : null }
          break
        case 'resolve': {
          const binding = api.linkedDirection(
            new Map(Object.entries(e.bindings)),
            profile.pathRef,
            e.direction,
          )
          diagnostic = { directions: binding ? [binding] : [] }
          break
        }
        case 'loop': {
          const occurrence = api.occurrence(
            e.orders.map((stopOrder) => ({ stopOrder, stopRef: e.stopRef })),
            e.stopRef,
            e.boardOrder ?? undefined,
          )
          joined = !!occurrence
          diagnostic = { occurrence: occurrence?.stopOrder }
          break
        }
        case 'call': {
          const call = {
            stopRef: target.stopRef,
            ...e,
            callStatus: e.restriction === 'SKIPPED' ? 'SKIPPED' : 'SCHEDULED',
            flags: e.restriction === 'NO_PICKUP' ? ['NO_PICKUP'] : [],
            alertConflict: e.restriction === 'ALERT_CONFLICT',
          }
          diagnostic = api.entitlement(call, e.mode ?? 'departure', e.requested ?? target.stopRef)
          break
        }
        case 'link':
          joined = api.linkPlatform(e.area, e.requested, e.mode)
          break
        case 'forecast':
          entries([
            {
              ...profile.board,
              lineId,
              lineNetworkId: networkId,
              expectedTime: e.expectedTime,
              tracked: e.tracked,
              realtime: e.source === 'BT',
              callStatus: 'SCHEDULED',
            },
          ])
          break
        case 'board':
          if (e.now !== undefined || now === profile.now) now = e.now ?? Date.parse(e.value.at)
          session.updateBoard(e.value, e.value.stopPointRef, now)
          break
        case 'entry':
          entries([e.value])
          break
        case 'entries':
          entries(e.values)
          break
        case 'extractTime':
          diagnostic = { time: api.eventTime(e.call, e.mode) }
          break
        case 'disconnect':
          session.disconnect(e.channel)
          break
        case 'view':
        case 'delta':
          if (e.seq !== undefined) {
            visibleMap = true
            session.view.update(e.seq, e.upsert, e.remove, e.op === 'view')
          }
          if (e.at) now = e.at
          break
        case 'revoke':
          session.revoke(e.markerId)
          break
        case 'render':
          for (const frame of e.positions) ingest(frame)
          // Le vecteur de rendu combine plusieurs réseaux. Chaque source reste
          // attachée à son propre contexte, sans jointure interréseaux.
          const board = e.board
          const independent = new api.LiveSession({
            ...route,
            networkId: board.lineNetworkId,
            lineId: board.lineId,
          })
          independent.updateBoard(
            { at: iso(now), stopPointRef: board.stopRef, departures: [board] },
            board.stopRef,
            now,
            profile.budgetMs,
          )
          citations = independent.current(now).board
          scheduled = [{ source: 'GTFS', time: e.scheduled }]
          break
        case 'denied': {
          const path = e.channel === 'ws' ? 'ws' : 'networks/' + networkId + '?withDetails=true'
          const http = new api.Requests('/api/bus-tracker')
          l.respond = (p) =>
            p === 'catalog'
              ? null
              : new Response('', { status: e.status, headers: { 'Retry-After': String(e.retryAfter) } })
          const first = await attempt(() => http.get(path, revision, 0))
          if (first.code !== 'HTTP_' + e.status) throw Error('refus HTTP non reproduit')
          l.now += 10000
          await attempt(() => http.get(path, revision, 0))
          l.catalog = timetable(e.valid ? '20261211' : '20251211', 80000)
          scheduled = (await planned(l)).map((x) => ({ source: 'GTFS', time: x.expectedAt }))
          diagnostic = { retriesBeforeDeadline: l.requests.filter((x) => x.path === path).length - 1 }
          break
        }
        default:
          throw Error('Entrée inconnue ' + e.op)
      }
      return snapshot()
    },
  }
}
