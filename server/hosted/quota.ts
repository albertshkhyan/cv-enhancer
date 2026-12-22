/**
 * Rate limits, concurrency, duplicate submits and the monthly budget, each checked and taken in ONE Redis script, so
 * two requests can never both pass a limit that only one fits under (no check-then-act race across instances).
 *
 * Money is kept in integer micro-dollars. Before a call, the most it could cost is reserved; afterwards the reservation
 * is replaced by the cost of the tokens actually used. A call that is cut off without usage keeps its full reservation.
 * This is the app's own accounting: it can't be an absolute cap (see SECURITY.md for the provider-side limit).
 */
import type { Limits } from './config.js'
import type { RedisLike } from './redis.js'

export const toMicros = (usd: number) => Math.ceil(usd * 1_000_000)

const RESERVE = `
redis.call('ZREMRANGEBYSCORE', KEYS[5], '-inf', ARGV[10])
if redis.call('EXISTS', KEYS[7]) == 1 then return {'duplicate', 0} end
if redis.call('EXISTS', KEYS[8]) == 1 then return {'duplicate', 0} end
if tonumber(redis.call('GET', KEYS[1]) or '0') >= tonumber(ARGV[2]) then return {'minute', ARGV[15]} end
if tonumber(redis.call('GET', KEYS[2]) or '0') >= tonumber(ARGV[3]) then return {'hour', ARGV[16]} end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[4]) then return {'day', ARGV[17]} end
if tonumber(redis.call('GET', KEYS[4]) or '0') >= tonumber(ARGV[5]) then return {'global', ARGV[17]} end
if redis.call('ZCARD', KEYS[5]) >= tonumber(ARGV[6]) then return {'concurrency', 5} end
local spent = tonumber(redis.call('HGET', KEYS[6], 'micros') or '0')
if spent + tonumber(ARGV[8]) > tonumber(ARGV[7]) then return {'budget', ARGV[18]} end
redis.call('INCR', KEYS[1]) redis.call('EXPIRE', KEYS[1], ARGV[11])
redis.call('INCR', KEYS[2]) redis.call('EXPIRE', KEYS[2], ARGV[12])
redis.call('INCR', KEYS[3]) redis.call('EXPIRE', KEYS[3], ARGV[13])
redis.call('INCR', KEYS[4]) redis.call('EXPIRE', KEYS[4], ARGV[13])
redis.call('ZADD', KEYS[5], ARGV[1], ARGV[9])
redis.call('EXPIRE', KEYS[5], 3600)
redis.call('HINCRBY', KEYS[6], 'micros', ARGV[8])
redis.call('HINCRBY', KEYS[6], 'calls', 1)
redis.call('EXPIRE', KEYS[6], 3456000)
redis.call('SET', KEYS[7], '1', 'EX', 86400)
redis.call('SET', KEYS[8], '1', 'EX', ARGV[14])
return {'ok', 0}
`

const FINISH = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('DEL', KEYS[3])
local adjust = tonumber(ARGV[2])
if adjust ~= 0 then redis.call('HINCRBY', KEYS[2], 'micros', adjust) end
return tonumber(redis.call('HGET', KEYS[2], 'micros') or '0')
`

export type Denied = 'duplicate' | 'minute' | 'hour' | 'day' | 'global' | 'concurrency' | 'budget'

export interface Reservation {
  requestId: string
  reservedMicros: number
  keys: { inflight: string; budget: string; content: string }
}

const monthKey = (now: number) => new Date(now).toISOString().slice(0, 7)

/** Seconds until the next UTC month starts. */
const toNextMonth = (now: number) => {
  const d = new Date(now)
  return Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - now) / 1000)
}

export async function reserve(
  redis: RedisLike,
  o: { user: string; requestId: string; contentHash: string; reserveUsd: number; limits: Limits; maxCallMs: number; now: number },
): Promise<{ ok: true; reservation: Reservation } | { ok: false; reason: Denied; retryAfter: number }> {
  const { user, now, limits } = o
  const m = Math.floor(now / 60_000)
  const h = Math.floor(now / 3_600_000)
  const d = Math.floor(now / 86_400_000)
  const keys = {
    minute: `{cvx}:rl:${user}:m:${m}`,
    hour: `{cvx}:rl:${user}:h:${h}`,
    day: `{cvx}:rl:${user}:d:${d}`,
    global: `{cvx}:rl:global:d:${d}`,
    inflight: `{cvx}:inflight:${user}`,
    budget: `{cvx}:budget:${monthKey(now)}`,
    request: `{cvx}:req:${user}:${o.requestId}`,
    content: `{cvx}:same:${user}:${o.contentHash}`,
  }
  const reservedMicros = toMicros(o.reserveUsd)
  const result = (await redis.eval(RESERVE, {
    keys: [keys.minute, keys.hour, keys.day, keys.global, keys.inflight, keys.budget, keys.request, keys.content],
    arguments: [
      String(now),
      String(limits.perMinute),
      String(limits.perHour),
      String(limits.perDay),
      String(limits.globalPerDay),
      String(limits.concurrent),
      String(toMicros(limits.monthlyBudgetUsd)),
      String(reservedMicros),
      o.requestId,
      // A call still listed after its time limit (plus margin) belonged to a crashed instance: stop counting it.
      String(now - o.maxCallMs - 60_000),
      '120',
      '7200',
      '172800',
      String(Math.ceil(o.maxCallMs / 1000) + 60),
      String(Math.ceil(((m + 1) * 60_000 - now) / 1000)),
      String(Math.ceil(((h + 1) * 3_600_000 - now) / 1000)),
      String(Math.ceil(((d + 1) * 86_400_000 - now) / 1000)),
      String(toNextMonth(now)),
    ],
  })) as [string, number | string]
  const [status, retry] = result
  if (status !== 'ok') return { ok: false, reason: status as Denied, retryAfter: Math.max(1, Number(retry) || 1) }
  return {
    ok: true,
    reservation: { requestId: o.requestId, reservedMicros, keys: { inflight: keys.inflight, budget: keys.budget, content: keys.content } },
  }
}

/**
 * Ends a reserved call. `actualUsd` is the cost of the tokens used; `null` means unknown (the call was cut off after it
 * may have started generating), and the whole reservation is kept as spent.
 */
export async function finish(redis: RedisLike, r: Reservation, actualUsd: number | null): Promise<void> {
  const adjust = actualUsd === null ? 0 : toMicros(actualUsd) - r.reservedMicros
  await redis.eval(FINISH, { keys: [r.keys.inflight, r.keys.budget, r.keys.content], arguments: [r.requestId, String(adjust)] })
}

export async function monthUsage(redis: RedisLike, now: number): Promise<{ usd: number; calls: number }> {
  const raw = (await redis.eval(`return {redis.call('HGET', KEYS[1], 'micros') or '0', redis.call('HGET', KEYS[1], 'calls') or '0'}`, {
    keys: [`{cvx}:budget:${monthKey(now)}`],
    arguments: [],
  })) as [string, string]
  return { usd: Number(raw[0]) / 1_000_000, calls: Number(raw[1]) }
}
