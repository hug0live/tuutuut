import { readBoard } from './btBoard'
import { object, text, Rejected, type Json } from './acquisition'
import { epochNs } from './motion'
import { boardValidity } from './boardTiming'
import type { Access, Board } from './access'
import type { Binding } from './bindings'

// Local contract for an authorized decoder, not a description of a third-party wire format.
// A decoder must not invent continuity by numbering messages in order of receipt.
type Transport = {
  open: () => WebSocket
  subscribe: (socket: WebSocket) => void
} & ({ citationArea: string } | { decode: (raw: unknown) => unknown })
type Platform = Omit<Board, 'data' | 'revision' | 'receivedAt'>

export class DevelopmentBoardSocket {
  private socket?: WebSocket | undefined
  private snapshot?: Json | undefined
  private receivedAt = 0
  private lastRead = -Infinity
  readonly access: Access

  constructor(
    private link: Binding,
    private platform: Platform,
    private transport: Transport,
    private clock: () => number = () => Date.now(),
    private changed: () => void = () => {},
  ) {
    this.access = {
      bindings: [link],
      board: (route, stopId, direction, now) => {
        if (route !== link.route || stopId !== platform.stopId || direction !== platform.direction) return
        if (
          !this.validTime(now) ||
          !this.snapshot ||
          boardValidity(this.snapshot.at, now, platform.budget, this.receivedAt).result !== 'OK'
        )
          return
        return { ...platform, data: this.snapshot, receivedAt: this.receivedAt, revision: link.revision }
      },
    }
  }

  private validTime(now: number) {
    if (!(this.link.from <= now && now < this.link.until && now >= this.lastRead)) {
      this.close()
      return false
    }
    this.lastRead = now
    return true
  }

  close() {
    const socket = this.socket
    this.socket = undefined
    this.snapshot = undefined
    socket?.close()
    if (socket) this.changed()
  }

  connect() {
    if (!import.meta.env.DEV) throw new Rejected('DEV_ONLY')
    this.close()
    this.lastRead = -Infinity
    const { link, platform } = this
    if (
      !this.validTime(this.clock()) ||
      !text(link.revision) ||
      !text(link.source) ||
      !text(platform.ref) ||
      !text(platform.destination) ||
      !text(platform.direction) ||
      !Number.isFinite(platform.budget) ||
      platform.budget <= 0
    )
      throw new Rejected('BINDING')
    const socket = this.transport.open()
    this.socket = socket
    let sequence: number | undefined
    let subscribed = false
    let greeted = false
    const withdraw = () => {
      if (this.socket === socket) this.close()
    }
    socket.onerror = socket.onclose = withdraw
    socket.onopen = () => {
      if (this.socket !== socket) return
      try {
        this.transport.subscribe(socket)
        subscribed = true
      } catch {
        withdraw()
      }
    }
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return
      try {
        const now = this.clock()
        if ('citationArea' in this.transport) {
          // Seul le message initial observé est admis, sans renouveler la fraîcheur.
          if (!greeted && !this.snapshot && data === '{"type":"hello","version":1}') {
            if (!subscribed || !this.validTime(now)) return withdraw()
            greeted = true
            return
          }
          const f = readBoard(data, platform.ref, this.transport.citationArea, link.networkId)
          if (
            !subscribed ||
            !this.validTime(now) ||
            !object(f) ||
            f.stopPointRef !== platform.ref ||
            !Array.isArray(f.departures) ||
            boardValidity(f.at, now, platform.budget).result !== 'OK'
          )
            return withdraw()
          if (this.snapshot) {
            const previous = epochNs(this.snapshot.at)!,
              current = epochNs(f.at)!
            if (
              current < previous ||
              (current === previous && JSON.stringify(f) !== JSON.stringify(this.snapshot))
            )
              return withdraw()
            if (current === previous) return
          }
          this.snapshot = f
          this.receivedAt = now
          this.changed()
          return
        }
        const f = this.transport.decode(data)
        if (
          !subscribed ||
          !this.validTime(now) ||
          !object(f) ||
          f.channel !== 'stopDepartures' ||
          f.full !== true ||
          f.revision !== link.revision ||
          f.networkId !== link.networkId ||
          f.lineId !== link.lineId ||
          typeof f.sequence !== 'number' ||
          !Number.isSafeInteger(f.sequence) ||
          f.sequence < 0 ||
          (sequence !== undefined && f.sequence !== sequence + 1) ||
          !object(f.data) ||
          f.data.stopPointRef !== platform.ref ||
          !Array.isArray(f.data.departures) ||
          boardValidity(f.data.at, now, platform.budget).result !== 'OK' ||
          (this.snapshot && epochNs(f.data.at)! < epochNs(this.snapshot.at)!)
        ) {
          withdraw()
          return
        }
        sequence = f.sequence
        if (!this.snapshot || epochNs(f.data.at) !== epochNs(this.snapshot.at)) this.receivedAt = now
        this.snapshot = f.data
        this.changed()
      } catch {
        withdraw()
      }
    }
  }
}
