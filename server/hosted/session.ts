/**
 * Server-side sessions. The cookie holds only a random id; Redis holds the session under the id's SHA-256, so neither
 * a copy of Redis nor a log line can be turned back into a working cookie. Logout deletes the session, so the cookie
 * stops working at once (not merely when it expires).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { RedisLike } from './redis.js'

export const SESSION_COOKIE = '__Host-cvx_session'
export const OAUTH_COOKIE = '__Host-cvx_oauth'
export const SESSION_TTL_S = 7 * 24 * 3600
export const OAUTH_TTL_S = 600

export interface Session {
  sub: string
  email: string
  csrf: string
  createdAt: number
}

export interface OAuthTx {
  verifier: string
  state: string
  nonce: string
}

const random = () => randomBytes(32).toString('base64url')
const hash = (id: string) => createHash('sha256').update(id).digest('base64url')
const sessionKey = (id: string) => `{cvx}:sess:${hash(id)}`
const oauthKey = (id: string) => `{cvx}:oauth:${hash(id)}`
const validId = (id: string | undefined): id is string => !!id && /^[A-Za-z0-9_-]{43}$/.test(id)

export async function createSession(redis: RedisLike, who: { sub: string; email: string }, now: number) {
  const id = random()
  const session: Session = { sub: who.sub, email: who.email, csrf: random(), createdAt: now }
  await redis.set(sessionKey(id), JSON.stringify(session), { EX: SESSION_TTL_S })
  return { id, session }
}

/** The session for a cookie id, or null if unknown, malformed or older than SESSION_TTL_S (checked here too, not only by Redis expiry). */
export async function readSession(redis: RedisLike, id: string | undefined, now: number = Date.now()): Promise<Session | null> {
  if (!validId(id)) return null
  const raw = await redis.get(sessionKey(id))
  if (!raw) return null
  try {
    const s = JSON.parse(raw) as Session
    const fresh = typeof s.createdAt === 'number' && now - s.createdAt < SESSION_TTL_S * 1000 && s.createdAt <= now + 60_000
    const shaped = typeof s.sub === 'string' && typeof s.email === 'string' && typeof s.csrf === 'string' && s.csrf.length >= 32
    return fresh && shaped ? s : null
  } catch {
    return null
  }
}

export const deleteSession = async (redis: RedisLike, id: string | undefined) => {
  if (validId(id)) await redis.del(sessionKey(id))
}

/** One sign-in attempt: PKCE verifier, state and nonce, kept server-side for 10 minutes and usable once. */
export async function startOAuth(redis: RedisLike, tx: OAuthTx) {
  const id = random()
  await redis.set(oauthKey(id), JSON.stringify(tx), { EX: OAUTH_TTL_S })
  return id
}

export async function takeOAuth(redis: RedisLike, id: string | undefined): Promise<OAuthTx | null> {
  if (!validId(id)) return null
  const raw = await redis.getDel(oauthKey(id))
  return raw ? (JSON.parse(raw) as OAuthTx) : null
}

/**
 * The owner is fixed by configuration only: OWNER_EMAIL and OWNER_GOOGLE_SUB must both be set and both match.
 * Nothing is ever learned from a sign-in, so no visitor can make themselves the owner.
 */
export const isOwner = (c: { ownerEmail: string; ownerSub: string }, who: { sub: string; email: string }) =>
  !!c.ownerEmail && !!c.ownerSub && who.email === c.ownerEmail && who.sub === c.ownerSub

export const sameToken = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
