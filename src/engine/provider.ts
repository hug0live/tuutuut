import { Feed } from './bindings'
import { Tracks } from './motion'
import { assess } from './verification'
import type { Access, Board } from './access'
import type { LineStop, VehiclePosition, RealtimePassage } from '../domain/types'
import { departures } from './forecasts'
import { text } from './acquisition'
export class QualifiedProvider {
  private feed: Feed
  private tracks = new Map<string, Tracks>()
  constructor(
    private network: number,
    private access?: Access,
  ) {
    const prefix = import.meta.env.VITE_BUS_TRACKER_PROXY_PATH?.trim() || '/api/bus-tracker'
    this.feed = new Feed(prefix.startsWith('/') ? prefix : '/' + prefix)
  }
  reset() {
    this.feed.reset()
    this.tracks.clear()
  }
  async getVehicles(
    lineId: string,
    direction: string | undefined,
    stops: LineStop[],
    signal?: AbortSignal,
  ): Promise<VehiclePosition[]> {
    const now = Date.now()
    const links = this.access?.bindings.filter(
      (x) => x.networkId === this.network && x.route === lineId && x.from <= now && now < x.until,
    )
    const link = links?.[0]
    if (!link || links?.length !== 1) return []
    const key = JSON.stringify([link.networkId, lineId, link.revision, direction, stops.map((s) => s.stopId)])
    try {
      const { candidates } = await this.feed.list(link, signal)
      const at = Date.now()
      const live = new Set<string>()
      const result: VehiclePosition[] = []
      for (const row of candidates) {
        const info = this.access?.proof?.(row, stops, at)
        if (!info || !direction || !stops.length) continue
        const { proof, route, distances } = info
        if (
          proof.direction !== direction ||
          proof.markerId !== row.marker ||
          proof.ref !== row.ref ||
          proof.vehicleId !== Number(row.vehicleId) ||
          proof.networkId !== row.networkId ||
          proof.lineId !== row.lineId ||
          proof.target.stopRef !== stops.at(-1)?.stopId ||
          proof.target.stopOrder !== stops.at(-1)?.sequence ||
          distances.length !== stops.length ||
          proof.target.x !== distances.at(-1) ||
          distances.some((d, i) => !Number.isFinite(d) || d < 0 || (i > 0 && d <= distances[i - 1]!))
        )
          continue
        const tracks = this.tracks.get(key) ?? new Tracks(route.limits)
        this.tracks.set(key, tracks)
        live.add(row.networkId + ':' + row.vehicleId)
        const decision = assess(proof, route, tracks, at)
        const s = decision.abscissa
        if (!decision.admitted || s === null || !proof.window || !decision.visibleUntil) continue
        const i = distances.findIndex((d) => d > s)
        if (i < 1) continue
        const a = distances[i - 1]!,
          b = distances[i]!
        result.push({
          vehicleId: row.vehicleId,
          markerId: row.marker,
          lineId,
          directionId: direction,
          stopIdPrevious: stops[i - 1]!.stopId,
          stopIdNext: stops[i]!.stopId,
          progressBetweenStops: (s - a) / (b - a),
          timestamp: new Date(proof.window[0]).toISOString(),
          expiresAt: Math.min(link.until, decision.visibleUntil),
          status: decision.geometric ? 'IN_TRANSIT' : 'UNKNOWN',
        })
      }
      const history = this.tracks.get(key)?.snapshots
      if (history) for (const id of history.keys()) if (!live.has(id)) history.delete(id)
      return result
    } catch (e) {
      this.tracks.delete(key)
      throw e
    }
  }
  getPassages(
    lineId: string,
    stopId: string,
    now: number,
    board?: Board,
    direction?: string,
  ): RealtimePassage[] {
    const active = this.access?.bindings.filter(
      (x) => x.networkId === this.network && x.route === lineId && x.from <= now && now < x.until,
    )
    const link = active?.[0]
    if (
      !board ||
      !link ||
      active?.length !== 1 ||
      board.revision !== link.revision ||
      !direction ||
      board.direction !== direction ||
      board.stopId !== stopId ||
      !text(board.destination)
    )
      return []
    return departures(board.data, this.network, link.lineId, board.ref, now, board.budget, board.destination, undefined, board.receivedAt)
      .filter((x) => x.source === 'BT')
      .map((x) => ({
        lineId,
        stopId,
        expectedAt: x.time,
        expiresAt: Math.min(x.expires, link.until),
        status: 'SCHEDULED',
        sourceType: 'BOARD',
        publishedAt: x.at,
        destination: board.destination,
        directionId: direction,
        minutesAway: Math.round((Date.parse(x.time) - now) / 60000),
      }))
  }
}
