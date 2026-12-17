export type Json = Record<string, unknown>
export const object = (x: unknown): x is Json => !!x && typeof x === 'object' && !Array.isArray(x)
export const text = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0
export const id = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0
export const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
export class Rejected extends Error {
  constructor(public code: string) {
    super(code)
  }
}

export type Candidate = {
  vehicleId: string
  status: 'UNKNOWN'
  marker: string
  ref: string
  networkId: number
  lineId: number
  lat: number
  lon: number
  activity: Json
  position: Json
}
const known = new Set([
  'id',
  'ref',
  'networkId',
  'type',
  'number',
  'tcId',
  'designation',
  'operatorId',
  'activity',
  'archivedAt',
  'archivedFor',
  'lastSeenAt',
  'airConditioning',
  'usbPorts',
])

// La liste établit uniquement des candidats, jamais la date d'une mesure.
export function normalize(
  rows: unknown,
  networkId: number,
  lineId: number,
  mode: string,
  operators: Set<number>,
) {
  if (!Array.isArray(rows)) throw new Rejected('SCHEMA')
  const candidates = new Map<string, Candidate>(),
    raw = new Map<string, string>()
  const markers = new Map<string, string>(),
    refusals = new Map<string, string>()
  for (const [index, row] of rows.entries()) {
    if (!object(row) || !id(row.id)) {
      refusals.set('#' + index, 'IDENTITY')
      continue
    }
    const vehicleId = String(row.id),
      a = row.activity
    for (const key of Object.keys(row)) if (!known.has(key)) console.warn('Champ BT inconnu', key)
    if (
      row.networkId !== networkId ||
      !text(row.ref) ||
      row.type !== mode ||
      row.archivedAt !== null ||
      (row.operatorId != null && (!id(row.operatorId) || !operators.has(row.operatorId))) ||
      !object(a) ||
      a.lineId !== lineId ||
      a.status !== 'online' ||
      !text(a.markerId) ||
      !object(a.position)
    ) {
      refusals.set(vehicleId, 'ASSIGNMENT')
      continue
    }
    const p = a.position,
      lat = p.latitude,
      lon = p.longitude
    if (!finite(lat) || !finite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      refusals.set(vehicleId, 'COORDINATES')
      continue
    }
    const signature = JSON.stringify(row),
      other = markers.get(a.markerId)
    if (raw.has(vehicleId) && signature !== raw.get(vehicleId)) refusals.set(vehicleId, 'CONFLICT')
    if (other && other !== vehicleId) {
      refusals.set(other, 'MARKER_COLLISION')
      refusals.set(vehicleId, 'MARKER_COLLISION')
    }
    markers.set(a.markerId, vehicleId)
    raw.set(vehicleId, signature)
    candidates.set(vehicleId, {
      vehicleId,
      status: 'UNKNOWN',
      ref: row.ref,
      marker: a.markerId,
      networkId,
      lineId,
      lat,
      lon,
      activity: a,
      position: p,
    })
  }
  for (const key of refusals.keys()) candidates.delete(key)
  return { candidates: [...candidates.values()], refusals }
}

type Entry = { controller: AbortController; users: number; expires: number; promise: Promise<unknown> }
export class Requests {
  private entries = new Map<string, Entry>()
  private receipts = new WeakMap<object, { receivedAt: string; httpDate: string | null; elapsedMs: number; headersAt: string }>()
  timing(value: unknown) {
    return value !== null && typeof value === "object" ? this.receipts.get(value) ?? null : null
  }
  receivedAt(value: unknown): string | null {
    return this.timing(value)?.receivedAt ?? null
  }
  private blocked = new Map<string, number>()
  constructor(private prefix: string) {}
  clear() {
    for (const entry of this.entries.values()) entry.controller.abort()
    this.entries.clear()
  }
  async get(path: string, scope: string, ttl: number, signal?: AbortSignal): Promise<unknown> {
    const key = scope + '|' + path
    if (signal?.aborted) throw new Rejected('CANCELLED')
    if (this.blocked.has(path) || (this.blocked.get(key) ?? 0) > Date.now()) throw new Rejected('SUSPENDED')
    this.blocked.delete(key)
    let entry = this.entries.get(key)
    if (!entry || entry.expires <= Date.now()) {
      const controller = new AbortController()
      const current: Entry = { users: 0, controller, expires: Infinity, promise: Promise.resolve() }
      current.promise = this.read(path, key, controller)
        .then((value) => {
          if (this.entries.get(key) !== current) throw new Rejected('CANCELLED')
          current.expires = Date.now() + ttl
          return value
        })
        .catch((e) => {
          if (this.entries.get(key) === current) this.entries.delete(key)
          throw e
        })
      entry = current
      this.entries.set(key, current)
    }
    const active = entry
    active.users++
    const release = () => {
      if (--active.users === 0 && active.expires === Infinity) {
        if (this.entries.get(key) === active) this.entries.delete(key)
        active.controller.abort()
      }
    }
    signal?.addEventListener('abort', release, { once: true })
    try {
      const data = await active.promise
      if (signal?.aborted) throw new Rejected('CANCELLED')
      return data
    } finally {
      signal?.removeEventListener('abort', release)
      if (!signal?.aborted) release()
    }
  }
  private async read(path: string, key: string, controller: AbortController) {
    const timeout = AbortSignal.timeout(8000)
    const abort = () => controller.abort()
    timeout.addEventListener('abort', abort)
    const started = performance.now()
    try {
      const response = await fetch(this.prefix + '/' + path, {
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      })
      const headersAt = new Date()
      const elapsedMs = Math.round(performance.now() - started)
      if (controller.signal.aborted) throw new Rejected('CANCELLED')
      if (!response.ok) {
        if ([401, 403, 429].includes(response.status)) {
          const value = response.headers.get('Retry-After')
          const until =
            value && /^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value ?? '')
          if (response.status === 429) this.blocked.set(key, Number.isFinite(until) ? until : Date.now() + 60000)
          else this.blocked.set(path, Infinity)
        }
        throw new Rejected('HTTP_' + response.status)
      }
      if (response.headers?.get('Content-Type')?.includes('html')) throw new Rejected('HTML')
      if (
        response.headers?.get('Content-Type')?.includes('text/plain') &&
        (await response.clone().text()).trimStart().startsWith('<')
      )
        throw new Rejected('HTML')
      try {
        const value: unknown = await response.json()
        if (value !== null && typeof value === "object") {
          this.receipts.set(value, {
            receivedAt: new Date().toISOString(),
            httpDate: response.headers?.get('Date') ?? null,
            elapsedMs,
            headersAt: headersAt.toISOString(),
          })
        }
        return value
      } catch {
        throw new Rejected('JSON')
      }
    } catch (error) {
      if (timeout.aborted) throw new Rejected('TIMEOUT')
      if (error instanceof Rejected) throw error
      throw new Rejected(controller.signal.aborted ? 'CANCELLED' : 'NETWORK')
    } finally {
      timeout.removeEventListener('abort', abort)
    }
  }
}

// Pages is static. Both builds use the same Bus Tracker rewrite on Vercel.
export const trackerApi = import.meta.env.PROD
  ? (import.meta.env.VITE_BT_PAGES === 'true' ? 'https://tuutuut-six.vercel.app' : '') + '/api/bus-tracker'
  : 'https://bus-tracker.fr/api'
