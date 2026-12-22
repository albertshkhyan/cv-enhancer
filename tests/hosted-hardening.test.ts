/**
 * Regression tests for the final hardening pass: owner configuration and enrollment, session expiry, Redis outages,
 * concurrent and exhausted budgets, logout, the kill switch, and what Redis and logs may contain.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { config as cfg } from './helpers'
import {
  handleAi,
  handleCallback,
  handleLogin,
  handleLogout,
  handleSession,
  KILL_SWITCH_KEY,
} from '../server/hosted/handlers'
import { createSession, SESSION_COOKIE, SESSION_TTL_S } from '../server/hosted/session'
import {
  aiBody,
  aiRequest,
  closeRedis,
  cookieValue,
  deps,
  EMAIL_RESULT,
  fakeAnthropic,
  fakeGoogle,
  flushRedis,
  lines,
  ORIGIN,
  OWNER,
  ownerSession,
  redisDump,
  redisKeys,
  RESUME,
  signInAs,
  testRedis,
} from './helpers'

beforeEach(flushRedis)
afterAll(closeRedis)

const google = fakeGoogle()
const NO_SUB = { OWNER_GOOGLE_SUB: '' }
const ENROLL = { OWNER_GOOGLE_SUB: '', OWNER_ENROLLMENT: '1' }
const sessionReq = (cookie?: string) => new Request(`${ORIGIN}/api/auth/session`, { headers: cookie ? { Cookie: cookie } : {} })

describe('owner configuration fails closed', () => {
  it('missing OWNER_EMAIL: sign-in and AI are off', async () => {
    const c = cfg({ OWNER_EMAIL: '' })
    expect(c.authOffReason).toMatch(/OWNER_EMAIL/)
    expect(c.aiOffReason).not.toBe('')
    const d = await deps({ googleFetch: google.googleFetch }, { OWNER_EMAIL: '' })
    expect((await handleLogin(new Request(`${ORIGIN}/api/auth/login`), d)).status).toBe(503)
    const s = await ownerSession()
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(503)
    expect(d.anthropic).not.toHaveBeenCalled()
  })

  it('missing OWNER_GOOGLE_SUB (no enrollment): sign-in and AI are off, even for a session with the owner email', async () => {
    expect(cfg(NO_SUB).authOffReason).toMatch(/OWNER_GOOGLE_SUB/)
    const d = await deps({ googleFetch: google.googleFetch }, NO_SUB)
    expect((await handleLogin(new Request(`${ORIGIN}/api/auth/login`), d)).status).toBe(503)
    const s = await ownerSession()
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(503)
    const info = (await (await handleSession(sessionReq(s.cookie), d)).json()) as { signIn: boolean }
    expect(info.signIn).toBe(false)
    expect(d.anthropic).not.toHaveBeenCalled()
  })

  it('an invalid OWNER_GOOGLE_SUB turns sign-in off', () => {
    expect(cfg({ OWNER_GOOGLE_SUB: 'has spaces in it' }).authOffReason).toMatch(/OWNER_GOOGLE_SUB/)
  })

  it('AI_DISABLED=1 turns AI off but keeps sign-in', async () => {
    const c = cfg({ AI_DISABLED: '1' })
    expect(c.authOffReason).toBe('')
    expect(c.aiOffReason).toMatch(/switched off/)
  })
})

describe('no first-login-wins', () => {
  it('unauthorized first login gets nothing, and no owner is stored anywhere', async () => {
    const first = await signInAs(google, { sub: '31337', email: 'attacker@example.test', email_verified: true })
    expect(first.res.status).toBe(403)
    expect(cookieValue(first.res, SESSION_COOKIE)).toBeUndefined()
    expect(await redisKeys('{cvx}:owner*')).toEqual([])
    // The real owner still gets in afterwards.
    expect((await signInAs(google, { ...OWNER, email_verified: true })).res.status).toBe(303)
  })

  it('correct email but wrong Google sub: 403, also when it signs in first', async () => {
    const wrong = await signInAs(google, { sub: '424242', email: OWNER.email, email_verified: true })
    expect(wrong.res.status).toBe(403)
    expect(cookieValue(wrong.res, SESSION_COOKIE)).toBeUndefined()
    expect((await signInAs(google, { ...OWNER, email_verified: true })).res.status).toBe(303)
  })

  it('unverified Google email: 403 even with the right sub', async () => {
    const res = (await signInAs(google, { ...OWNER, email_verified: false })).res
    expect(res.status).toBe(403)
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
  })

  it('a session made before OWNER_GOOGLE_SUB pointed at this account is refused', async () => {
    const d = await deps()
    const s = await ownerSession({ sub: '777', email: OWNER.email })
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(403)
  })
})

describe('owner enrollment (OWNER_ENROLLMENT=1, OWNER_GOOGLE_SUB unset)', () => {
  it('shows the verified owner their own sub, creates no session, stores nothing, and AI stays off', async () => {
    const { res, d } = await signInAs(google, { ...OWNER, email_verified: true }, ENROLL)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain(`<code id="sub">${OWNER.sub}</code>`)
    expect(html).not.toMatch(/style=|<script/i)
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
    expect(await redisKeys('{cvx}:sess:*')).toEqual([])
    expect(await redisKeys('{cvx}:owner*')).toEqual([])
    const s = await ownerSession()
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(403) // no sub configured: nobody is the owner
    expect(cfg(ENROLL).aiOffReason).toMatch(/enrollment/i)
  })

  it('refuses other accounts and the owner email when unverified, showing no sub', async () => {
    for (const who of [
      { sub: '31337', email: 'attacker@example.test', email_verified: true },
      { sub: '31338', email: OWNER.email, email_verified: false },
    ]) {
      const res = (await signInAs(google, who, ENROLL)).res
      expect(res.status).toBe(403)
      expect(await res.text()).not.toContain(who.sub)
    }
  })

  it('escapes the id it prints', async () => {
    const res = (await signInAs(google, { sub: '<b>1</b>', email: OWNER.email, email_verified: true }, ENROLL)).res
    expect(await res.text()).not.toContain('<b>1</b>')
  })

  it('is ignored once OWNER_GOOGLE_SUB is set', async () => {
    expect(cfg({ OWNER_ENROLLMENT: '1' }).enrollment).toBe(false)
    expect((await signInAs(google, { ...OWNER, email_verified: true }, { OWNER_ENROLLMENT: '1' })).res.status).toBe(303)
  })
})

describe('sessions', () => {
  it('an expired session is refused even if Redis still holds it', async () => {
    const redis = await testRedis()
    const { id, session } = await createSession(redis, OWNER, Date.now() - (SESSION_TTL_S + 60) * 1000)
    const d = await deps()
    const res = await handleAi(aiRequest(aiBody(), { cookie: `${SESSION_COOKIE}=${id}`, csrf: session.csrf }), d)
    expect(res.status).toBe(401)
    const info = (await (await handleSession(sessionReq(`${SESSION_COOKIE}=${id}`), d)).json()) as { user: unknown }
    expect(info.user).toBeNull()
  })

  it('sessions expire in Redis too', async () => {
    const s = await ownerSession()
    const [key] = await redisKeys('{cvx}:sess:*')
    const redis = (await testRedis()) as unknown as { ttl(k: string): Promise<number> }
    const ttl = await redis.ttl(key)
    expect(ttl).toBeGreaterThan(SESSION_TTL_S - 10)
    expect(ttl).toBeLessThanOrEqual(SESSION_TTL_S)
    expect(s.id).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('invalid sessions are refused: malformed, unknown, and corrupted in Redis', async () => {
    const d = await deps()
    const redis = await testRedis()
    for (const cookie of [`${SESSION_COOKIE}=not-a-session`, `${SESSION_COOKIE}=${'B'.repeat(43)}`, `${SESSION_COOKIE}=%E0%A4%A`]) {
      expect((await handleAi(aiRequest(aiBody(), { cookie, csrf: 'x'.repeat(43) }), d)).status).toBe(401)
    }
    const s = await ownerSession()
    const [key] = await redisKeys('{cvx}:sess:*')
    await redis.set(key, '{not json')
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(401)
    await redis.set(key, JSON.stringify({ sub: OWNER.sub, email: OWNER.email, createdAt: Date.now() })) // no CSRF token
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(401)
  })

  it('logout ends the session: the cookie, the CSRF token and the session endpoint all stop working', async () => {
    const d = await deps()
    const s = await ownerSession()
    const out = await handleLogout(
      new Request(`${ORIGIN}/api/auth/logout`, { method: 'POST', headers: { Cookie: s.cookie, Origin: ORIGIN, 'X-CSRF-Token': s.csrf } }),
      d,
    )
    expect(out.status).toBe(200)
    expect(await redisKeys('{cvx}:sess:*')).toEqual([])
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(401)
    const info = (await (await handleSession(sessionReq(s.cookie), d)).json()) as { user: unknown; csrfToken?: string }
    expect(info.user).toBeNull()
    expect(info.csrfToken).toBeUndefined()
    // Signing in again gives a new session id and a new CSRF token.
    const again = await ownerSession()
    expect(again.id).not.toBe(s.id)
    expect(again.csrf).not.toBe(s.csrf)
  })
})

describe('Redis outage', () => {
  const down = { redis: () => Promise.reject(new Error('ECONNREFUSED')) }

  it('every auth route fails closed with no session handed out', async () => {
    const d = await deps({ ...down, googleFetch: google.googleFetch })
    expect((await handleLogin(new Request(`${ORIGIN}/api/auth/login`), d)).status).toBe(503)
    expect((await handleCallback(new Request(`${ORIGIN}/api/auth/callback?code=x&state=y`), d)).status).toBe(503)
    expect(
      (await handleLogout(new Request(`${ORIGIN}/api/auth/logout`, { method: 'POST', headers: { Origin: ORIGIN } }), d)).status,
    ).toBe(503)
    const info = (await (await handleSession(sessionReq(), d)).json()) as { user: unknown; ai: { available: boolean } }
    expect(info).toMatchObject({ user: null, ai: { available: false } })
  })

  it('AI fails closed when Redis breaks after the session check (quota unavailable)', async () => {
    const redis = await testRedis()
    const s = await ownerSession()
    const flaky = { ...redis, get: redis.get.bind(redis), set: redis.set.bind(redis), getDel: redis.getDel.bind(redis), del: redis.del.bind(redis), eval: () => Promise.reject(new Error('READONLY')) }
    const d = await deps({ redis: async () => flaky })
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(503)
    expect(d.anthropic).not.toHaveBeenCalled()
  })
})

describe('budget', () => {
  // One email call reserves ~$0.12 (4,096 output tokens at $25/M plus input); a $0.2 budget fits exactly one.
  const ONE_FITS = { AI_MONTHLY_BUDGET_USD: '0.2', AI_MAX_CONCURRENT: '10', AI_REQUESTS_PER_MINUTE: '60' }

  it('concurrent requests cannot overspend: exactly one reservation succeeds', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const d = await deps(
      { anthropic: fakeAnthropic(async () => (await gate, { parsed: EMAIL_RESULT, stopReason: 'end_turn', model: 'claude-opus-5-6', usage: { input_tokens: 1, output_tokens: 1 } })) },
      ONE_FITS,
    )
    const s = await ownerSession()
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => handleAi(aiRequest(aiBody({}, { notes: `parallel ${i}` }), s), d)))
    const statuses = results.map((r) => r.status)
    expect(statuses.filter((x) => x === 200)).toHaveLength(1)
    expect(statuses.filter((x) => x === 429)).toHaveLength(7)
    for (const r of results.filter((r) => r.status === 429)) expect(((await r.json()) as { code: string }).code).toBe('budget')
    release()
    await Promise.all(results.filter((r) => r.status === 200).map(lines))
    expect(d.anthropic).toHaveBeenCalledTimes(1)
  })

  it('an exhausted monthly budget blocks calls until the next month', async () => {
    const june = Date.UTC(2027, 5, 15, 12)
    const expensive = fakeAnthropic(async () => ({ parsed: EMAIL_RESULT, stopReason: 'end_turn', model: 'claude-opus-5-6', usage: { input_tokens: 1000, output_tokens: 4000 } }))
    const d = await deps({ anthropic: expensive, now: () => june }, { AI_MONTHLY_BUDGET_USD: '0.2' })
    const s = await ownerSession(OWNER, june - 3_600_000)
    // 1,000 in + 4,000 out on Opus 5.6 = $0.084 per call: two fit after settling, the third doesn't.
    for (const n of ['a', 'b']) {
      const r = await handleAi(aiRequest(aiBody({}, { notes: n }), s), d)
      expect(r.status).toBe(200)
      await lines(r)
    }
    const blocked = await handleAi(aiRequest(aiBody({}, { notes: 'c' }), s), d)
    expect(blocked.status).toBe(429)
    expect(((await blocked.json()) as { code: string }).code).toBe('budget')
    const secondsToJuly = (Date.UTC(2027, 6, 1) - june) / 1000
    expect(Number(blocked.headers.get('retry-after'))).toBe(secondsToJuly)
    expect(expensive).toHaveBeenCalledTimes(2)

    const july = await deps({ anthropic: expensive, now: () => Date.UTC(2027, 6, 1, 0, 5) }, { AI_MONTHLY_BUDGET_USD: '0.2' })
    const r = await handleAi(aiRequest(aiBody({}, { notes: 'd' }), s), july) // the session is 16 days old: refused
    expect(r.status).toBe(401)
    const s2 = await ownerSession(OWNER, Date.UTC(2027, 6, 1))
    const r2 = await handleAi(aiRequest(aiBody({}, { notes: 'd' }), s2), july)
    expect(r2.status).toBe(200)
    await lines(r2)
  })
})

describe('kill switch', () => {
  it('SET {cvx}:ai:disabled stops AI at once without a redeploy, and the UI is told', async () => {
    const d = await deps()
    const s = await ownerSession()
    await (await testRedis()).set(KILL_SWITCH_KEY, '1')
    expect((await handleAi(aiRequest(aiBody(), s), d)).status).toBe(503)
    expect(d.anthropic).not.toHaveBeenCalled()
    const info = (await (await handleSession(sessionReq(s.cookie), d)).json()) as { ai: { available: boolean; reason: string } }
    expect(info.ai).toMatchObject({ available: false, reason: 'AI is switched off on this site.' })
    await (await testRedis()).del(KILL_SWITCH_KEY)
    const ok = await handleAi(aiRequest(aiBody(), s), d)
    expect(ok.status).toBe(200)
    await lines(ok)
  })
})

describe('privacy of stored and logged data', () => {
  const CANARIES = {
    name: 'Zebulon Canary-Quill',
    summary: 'CANARY-SUMMARY-7f3a builds things',
    bullet: 'CANARY-BULLET-91c2 shipped a thing',
    job: 'CANARY-JOB-55e1 at Contoso',
    notes: 'CANARY-NOTES-0b9d',
  }

  it('after sign-in, an AI call and a denied call, Redis and logs hold no CV, job text, notes, email or Google id', async () => {
    const logged: unknown[] = []
    const { res, d } = await signInAs(google, { ...OWNER, email_verified: true }, {}, { log: (e) => logged.push(e) })
    const cookie = `${SESSION_COOKIE}=${cookieValue(res, SESSION_COOKIE)}`
    const info = (await (await handleSession(sessionReq(cookie), d)).json()) as { csrfToken: string }
    const resume = { ...RESUME, name: CANARIES.name, summary: CANARIES.summary, experience: [{ ...RESUME.experience[0], bullets: [CANARIES.bullet] }] }
    const body = aiBody({}, { resume, jobDescription: CANARIES.job, notes: CANARIES.notes })
    const ok = await handleAi(aiRequest(body, { cookie, csrf: info.csrfToken }), d)
    expect(ok.status).toBe(200)
    await lines(ok)
    expect((await handleAi(aiRequest(body, { cookie, csrf: info.csrfToken }), d)).status).toBe(409)

    const dump = await redisDump()
    for (const c of Object.values(CANARIES)) expect(dump).not.toContain(c)
    // Sessions hold the owner's email and Google id (needed to re-check the owner); nothing else personal.
    const nonSession = dump.split('\n').filter((l) => !l.startsWith('{cvx}:sess:')).join('\n')
    expect(nonSession).not.toContain(OWNER.email)

    const log = JSON.stringify(logged)
    for (const c of [...Object.values(CANARIES), OWNER.email, OWNER.sub, info.csrfToken, cookie.split('=')[1]]) expect(log).not.toContain(c)
    expect(logged.length).toBeGreaterThan(0)
  })
})

describe('unexpected failures', () => {
  it('a Redis error in the middle of a request becomes a generic 503 with a log line that carries no details', async () => {
    const { guarded, handleSession: hs } = await import('../server/hosted/handlers')
    const logged: unknown[] = []
    const broken = {
      get: () => Promise.reject(new Error(`connection lost while reading {cvx}:sess:abc for ${OWNER.email}`)),
      set: () => Promise.reject(new Error('x')),
      getDel: () => Promise.reject(new Error('x')),
      del: () => Promise.reject(new Error('x')),
      eval: () => Promise.reject(new Error('x')),
    }
    const d = await deps({ redis: async () => broken, log: (e) => logged.push(e) })
    const s = await ownerSession()
    const ai = await guarded(handleAi)(aiRequest(aiBody(), s), d)
    expect(ai.status).toBe(503)
    const body = await ai.text()
    expect(body).not.toMatch(/connection lost|cvx|example\.test|stack/i)
    expect(JSON.stringify(logged)).not.toMatch(/connection lost|cvx:sess|example\.test/)
    expect(logged).toContainEqual({ event: 'handler_error', kind: 'Error' })
    // The session endpoint degrades to "signed out" instead of failing.
    const info = await guarded(hs)(sessionReq(s.cookie), d)
    expect(info.status).toBe(200)
    expect(d.anthropic).not.toHaveBeenCalled()
  })
})
