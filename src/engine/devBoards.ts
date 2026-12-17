import { boardValidity } from './boardTiming'
import { DevelopmentBoardSocket } from './devBoardSocket'
import { QualifiedProvider } from './provider'
import type { RealtimePassage } from '../domain/types'
import type { CatalogRuntime } from '../services/api/catalogRuntime'
import { dateKey } from './schedule'

// Périmètres vérifiés en développement. Une nouvelle archive exige une revalidation.
const profiles = [
  {
    networkId: 4,
    networkRef: 'TBM',
    route: '59',
    lineId: 42,
    station: 'TCDELM1',
    point: '4585',
    terminal: '7337',
    revision: '04f6cc70fc4987703695992fea4ca57b0e4f228014af51deb2edcec27b3e4c24',
  },
  {
    networkId: 101,
    networkRef: 'T2C',
    route: 'A',
    lineId: 23931,
    station: 'UCAC',
    point: 'UCACA',
    terminal: 'PAGAA',
    revision: '1e88ce6cc4ac7771bb6e8cf98f6faf4deca63dea31e17ab9a014ad2f11522516',
  },
]
const endpoint = 'wss://bus-tracker.fr/api/ws'
let suspended = false
export function subscribeBoard(
  runtime: CatalogRuntime,
  networkId: number,
  route: string,
  stopId: string,
  direction: string,
  notify: (rows: RealtimePassage[]) => void,
) {
  const day = import.meta.env.VITE_BT_DEV_BOARDS
  const budget = Number(import.meta.env.VITE_BT_BOARD_BUDGET_MS)
  const start = Date.now(),
    origin = performance.now()
  if (
    !import.meta.env.DEV ||
    suspended ||
    !day ||
    dateKey(start) !== day.replaceAll('-', '') ||
    !Number.isSafeInteger(budget) ||
    budget <= 0
  )
    return
  const profile = profiles.find(
    (p) =>
      p.networkId === networkId &&
      p.route === route &&
      runtime.archiveSha256 === p.revision &&
      stopId === 'stop-group:parent:' + p.station,
  )
  if (!profile || !runtime.logicalStopMemberIdsById.get(stopId)?.includes(profile.point)) return
  const { networkRef, point, station, terminal, revision, lineId } = profile
  const paths = runtime.lineById.get(route)?.patterns.filter((p) => p.stopIds.includes(point)) ?? []
  if (
    !paths.length ||
    paths.some((p) => p.directionId !== direction || p.stopIds.filter((id) => id === point).length !== 1)
  )
    return
  const names = [...new Set(paths.filter((p) => p.stopIds.at(-1) === terminal).map((p) => p.headsign))]
  const destination = names[0]
  if (!destination || names.some((n) => paths.some((p) => p.headsign === n && p.stopIds.at(-1) !== terminal)))
    return
  // Première milliseconde du prochain jour à Paris, même au changement d'heure.
  let from = start,
    until = start + 26 * 3600000
  while (until - from > 1) {
    const mid = Math.floor((from + until) / 2)
    if (dateKey(mid) === dateKey(start)) from = mid
    else until = mid
  }
  const link = {
    networkId,
    networkRef,
    route,
    lineId,
    revision,
    from: start,
    until,
    reference: networkRef + ':Line:' + route,
    source: 'BT · développement',
    mode: 'TRAMWAY',
  }
  const ref = networkRef + ':StopPoint:' + point
  const platform = { stopId, direction, destination, ref, budget }
  let stopped = false
  let timeout: number
  let expire: number
  const stream = new DevelopmentBoardSocket(
    link,
    platform,
    {
      citationArea: networkRef + ':StopArea:' + station,
      open: () => new WebSocket(endpoint),
      subscribe: (socket) =>
        socket.send(JSON.stringify({ type: 'watch-stop', stop: { ref, direction: 'departures' } })),
    },
    Date.now,
    () => {
      if (stopped) return
      window.clearTimeout(timeout)
      const now = Date.now()
      const board = stream.access.board?.(route, stopId, direction, now)
      if (!board || Math.abs(now - start - (performance.now() - origin)) > 1000) {
        suspended = true
        close()
        notify([])
        return
      }
      const rows = names.flatMap((name) =>
        provider.getPassages(route, stopId, now, { ...board, destination: name }, direction),
      )
      window.clearTimeout(expire)
      expire = window.setTimeout(
        () => notify([]),
        Math.min(until, boardValidity(board.data.at, now, budget, board.receivedAt).expiresAt ?? now) - now,
      )
      notify(rows.sort((a, b) => Date.parse(a.expectedAt) - Date.parse(b.expectedAt)))
      timeout = window.setTimeout(() => {
        close()
        notify([])
      }, until - now)
    },
  )
  const provider = new QualifiedProvider(networkId, stream.access)
  function close() {
    stopped = true
    window.clearTimeout(expire)
    window.clearTimeout(timeout)
    stream.close()
  }
  timeout = window.setTimeout(() => stream.close(), 8000)
  try {
    stream.connect()
  } catch {
    close()
    suspended = true
  }
  return close
}
