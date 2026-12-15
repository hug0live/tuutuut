import { id, normalize, object, Rejected, Requests, text } from './acquisition'
export type Binding = {
  networkId: number
  networkRef: string
  route: string
  lineId: number
  reference: string
  aliases?: string[]
  mode: string
  revision: string
  from: number
  until: number
  source: string
}
export function resolve(network: unknown, link: Binding, now: number) {
  if (
    !object(network) ||
    network.id !== link.networkId ||
    network.ref !== link.networkRef ||
    network.timezone !== 'Europe/Paris' ||
    network.countryCode !== 'FR' ||
    !Array.isArray(network.lines) ||
    !Array.isArray(network.operators)
  )
    throw new Rejected('NETWORK')
  if (
    !id(link.lineId) ||
    !text(link.route) ||
    !text(link.reference) ||
    !text(link.source) ||
    !text(link.revision) ||
    !(link.from <= now && now < link.until)
  )
    throw new Rejected('BINDING')
  const accepted = new Set([link.reference, ...(link.aliases ?? [])])
  const matches = network.lines.filter(
    (row) =>
      object(row) &&
      row.archivedAt === null &&
      Array.isArray(row.references) &&
      row.references.some((r: unknown) => text(r) && accepted.has(r)),
  )
  if (matches.length > 1) throw new Rejected('AMBIGUOUS')
  const line = matches[0]
  if (
    !line ||
    line.id !== link.lineId ||
    line.type !== link.mode ||
    !line.references.includes(link.reference)
  )
    throw new Rejected('ABSENT')
  if (network.lines.filter((x) => object(x) && x.id === line.id).length !== 1) throw new Rejected('AMBIGUOUS')
  return new Set<number>(
    network.operators
      .filter(object)
      .map((x) => x.id)
      .filter(id),
  )
}
export class Feed {
  private http: Requests
  private generation = 0
  constructor(prefix: string) {
    this.http = new Requests(prefix)
  }
  reset() {
    this.generation++
    this.http.clear()
  }
  async list(link: Binding, signal?: AbortSignal, generation = this.generation) {
    if (generation < this.generation) throw new Rejected('STALE')
    if (generation > this.generation) {
      this.generation = generation
      this.http.clear()
    }
    const { networkId, lineId, revision, mode } = link
    const scope = JSON.stringify([networkId, revision, generation])
    const network = await this.http.get('networks/' + networkId + '?withDetails=true', scope, 30000, signal)
    if (generation !== this.generation) throw new Rejected('STALE')
    const operators = resolve(network, link, Date.now())
    const rows = await this.http.get('lines/' + lineId + '/online-vehicles', scope, 5000, signal)
    if (generation !== this.generation || signal?.aborted || Date.now() >= link.until)
      throw new Rejected('STALE')
    return normalize(rows, networkId, lineId, mode, operators)
  }
}

export function occurrence<T extends { stopRef: string; stopOrder?: number }>(
  calls: T[],
  ref: string,
  order?: number,
) {
  const matches = calls.filter((c) => c.stopRef === ref && (order === undefined || order === c.stopOrder))
  return matches.length === 1 ? matches[0] : undefined
}
export function unique<T>(values: T[]): T | undefined {
  return values.length > 0 && values.every((v) => v === values[0]) ? values[0] : undefined
}
export function branch(routes: string[][], observed: string[]) {
  const possible = routes.filter((route) => observed.every((stop, i) => route[i] === stop))
  return unique(possible.map((r) => r.at(-1)))
}

export function transitMode(routeType?: string) {
  const modes: Record<string,string> = {
    '0':'TRAMWAY','3':'BUS','4':'FERRY','11':'TROLLEY','700':'BUS','702':'BUS'
  }
  return routeType && Object.hasOwn(modes,routeType) ? modes[routeType] : undefined
}
