import { fresh, windowOf } from './motion'

type Timing = { receivedAt: string; headersAt: string; httpDate: string | null; elapsedMs: number }

export function describeBoardTiming(at: unknown, now: number, budget: number, timing: Timing | null) {
  const window = windowOf(at)
  const serverDate = Date.parse(timing?.httpDate ?? '')
  // HTTP Date has one-second resolution and may come from the relay. The
  // request duration bounds transport uncertainty, not the age of a cached Date.
  const clock = timing && Number.isFinite(serverDate) ? {
    clientMinusHttpDateMs: Date.parse(timing.headersAt) - Math.round(timing.elapsedMs / 2) - serverDate - 500,
    uncertaintyMs: Math.ceil(timing.elapsedMs / 2) + 500,
  } : null
  return {
    result: fresh(window, now, budget) ? 'OK'
      : !window ? 'INVALID_TIMESTAMP' : now < window[1] ? 'FUTURE' : 'STALE',
    at: typeof at === 'string' ? at.slice(0, 100) : null,
    checkedAt: new Date(now).toISOString(),
    ageMs: window ? now - window[0] : null,
    futureByMs: window ? Math.max(0, window[1] - now) : null,
    budgetMs: budget,
    response: timing,
    clock,
  }
}
