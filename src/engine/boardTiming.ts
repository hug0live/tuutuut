import { windowOf } from './motion'

export const boardFutureToleranceMs = 2000

export function boardValidity(at: unknown, now: number, budget: number, receivedAt = now) {
  const window = windowOf(at)
  const futureByMs = window ? Math.max(0, window[1] - now) : null
  // The skew allowance only affects admission. A future publication cannot
  // expire later than reception plus the existing budget.
  const expiresAt = window ? Math.min(window[0], now, receivedAt) + budget : null
  const result = !window ? 'INVALID_TIMESTAMP'
    : futureByMs! > boardFutureToleranceMs ? 'FUTURE'
    : !Number.isFinite(expiresAt) || now >= expiresAt! ? 'STALE' : 'OK'
  return { result, futureByMs, expiresAt, ageMs: window ? now - window[0] : null }
}

type Timing = { receivedAt: string; headersAt: string; httpDate: string | null; elapsedMs: number }

export function describeBoardTiming(at: unknown, now: number, budget: number, timing: Timing | null) {
  const receivedAt = Date.parse(timing?.receivedAt ?? '')
  const serverDate = Date.parse(timing?.httpDate ?? '')
  // HTTP Date has one-second resolution and may come from the relay. The
  // request duration bounds transport uncertainty, not the age of a cached Date.
  const clock = timing && Number.isFinite(serverDate) ? {
    clientMinusHttpDateMs: Date.parse(timing.headersAt) - Math.round(timing.elapsedMs / 2) - serverDate - 500,
    uncertaintyMs: Math.ceil(timing.elapsedMs / 2) + 500,
  } : null
  return {
    ...boardValidity(at, now, budget, Number.isFinite(receivedAt) ? receivedAt : now),
    futureToleranceMs: boardFutureToleranceMs,
    at: typeof at === 'string' ? at.slice(0, 100) : null,
    checkedAt: new Date(now).toISOString(),
    budgetMs: budget,
    response: timing,
    clock,
  }
}
