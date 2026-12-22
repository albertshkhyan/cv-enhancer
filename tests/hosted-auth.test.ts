/** Google sign-in (fake Google, real openid-client checks), owner-only sessions, logout and the session endpoint. */
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { handleAi, handleCallback, handleLogin, handleLogout, handleSession } from '../server/hosted/handlers'
import { SESSION_COOKIE } from '../server/hosted/session'
import { aiBody, aiRequest, closeRedis, deps, fakeGoogle, flushRedis, lines, ORIGIN, OWNER, type Identity } from './helpers'

beforeEach(flushRedis)
afterAll(closeRedis)

const google = fakeGoogle()

const setCookies = (res: Response) => res.headers.getSetCookie()
const cookieValue = (res: Response, name: string) => {
  const c = setCookies(res).find((v) => v.startsWith(`${name}=`))
  return c ? c.slice(name.length + 1, c.indexOf(';')) : undefined
}

/** Runs login -> Google -> callback and returns the callback response. */
async function signIn(identity: Identity, env: Record<string, string> = {}, tamper?: (query: string) => string) {
  const d = await deps({ googleFetch: google.googleFetch }, env)
  const login = await handleLogin(new Request(`${ORIGIN}/api/auth/login`), d)
  expect(login.status).toBe(302)
  const location = login.headers.get('location')!
  const tx = cookieValue(login, '__Host-cvx_oauth')!
  let query = google.approve(location, identity)
  if (tamper) query = tamper(query)
  const res = await handleCallback(new Request(`${ORIGIN}/api/auth/callback${query}`, { headers: { Cookie: `__Host-cvx_oauth=${tx}` } }), d)
  return { res, d, location, tx, query }
}

describe('login', () => {
  it('redirects to Google with PKCE S256, state, nonce and the exact redirect URI; the cookie is HttpOnly, Secure, SameSite=Lax, __Host-', async () => {
    const d = await deps({ googleFetch: google.googleFetch })
    const res = await handleLogin(new Request(`${ORIGIN}/api/auth/login`), d)
    const url = new URL(res.headers.get('location')!)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('code_challenge')).toBeTruthy()
    expect(url.searchParams.get('state')).toBeTruthy()
    expect(url.searchParams.get('nonce')).toBeTruthy()
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback`)
    expect(url.searchParams.get('scope')).toBe('openid email')
    const c = setCookies(res)[0]
    expect(c).toMatch(/^__Host-cvx_oauth=/)
    expect(c).toMatch(/HttpOnly/)
    expect(c).toMatch(/Secure/)
    expect(c).toMatch(/SameSite=Lax/)
    expect(c).toMatch(/Path=\//)
  })

  it('is off on preview deployments', async () => {
    const d = await deps({ googleFetch: google.googleFetch }, { VERCEL: '1', VERCEL_ENV: 'preview' })
    expect((await handleLogin(new Request(`${ORIGIN}/api/auth/login`), d)).status).toBe(503)
  })
})

describe('callback', () => {
  it('the verified owner gets a session cookie and can call AI', async () => {
    const { res, d } = await signIn({ ...OWNER, email_verified: true })
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/')
    const session = cookieValue(res, SESSION_COOKIE)!
    expect(session).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(setCookies(res).find((c) => c.startsWith(SESSION_COOKIE))).toMatch(/HttpOnly; Secure; SameSite=Lax/)
    const info = (await (await handleSession(new Request(`${ORIGIN}/api/auth/session`, { headers: { Cookie: `${SESSION_COOKIE}=${session}` } }), d)).json()) as {
      user: { email: string }
      csrfToken: string
      ai: { available: boolean }
    }
    expect(info.user.email).toBe(OWNER.email)
    expect(info.ai.available).toBe(true)
    const ai = await handleAi(aiRequest(aiBody(), { cookie: `${SESSION_COOKIE}=${session}`, csrf: info.csrfToken }), d)
    expect(ai.status).toBe(200)
    await lines(ai)
  })

  it('403 and no session for another Google account', async () => {
    const { res } = await signIn({ sub: '42', email: 'intruder@example.test', email_verified: true })
    expect(res.status).toBe(403)
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
  })

  it('403 for the owner email when Google has not verified it', async () => {
    const { res } = await signIn({ ...OWNER, email_verified: false })
    expect(res.status).toBe(403)
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
  })

  it('403 for the owner email on a different Google account than OWNER_GOOGLE_SUB', async () => {
    const { res } = await signIn({ sub: '7', email: OWNER.email, email_verified: true }, { OWNER_GOOGLE_SUB: OWNER.sub })
    expect(res.status).toBe(403)
  })

  it('without OWNER_GOOGLE_SUB, the first owner sign-in pins the account id; a later different id is refused', async () => {
    expect((await signIn({ ...OWNER, email_verified: true })).res.status).toBe(303)
    expect((await signIn({ sub: '8', email: OWNER.email, email_verified: true })).res.status).toBe(403)
  })

  it('rejects a wrong state, a missing transaction cookie, and a replayed transaction', async () => {
    const bad = await signIn({ ...OWNER, email_verified: true }, {}, (q) => q.replace(/state=[^&]+/, 'state=forged'))
    expect(bad.res.status).toBe(400)
    expect(cookieValue(bad.res, SESSION_COOKIE)).toBeUndefined()

    const d = await deps({ googleFetch: google.googleFetch })
    const login = await handleLogin(new Request(`${ORIGIN}/api/auth/login`), d)
    const query = google.approve(login.headers.get('location')!, { ...OWNER, email_verified: true })
    expect((await handleCallback(new Request(`${ORIGIN}/api/auth/callback${query}`), d)).status).toBe(400)

    const ok = await signIn({ ...OWNER, email_verified: true })
    expect(ok.res.status).toBe(303)
    const replay = await handleCallback(new Request(`${ORIGIN}/api/auth/callback${ok.query}`, { headers: { Cookie: `__Host-cvx_oauth=${ok.tx}` } }), ok.d)
    expect(replay.status).toBe(400)
  })
})

describe('logout', () => {
  it('deletes the session server-side: the old cookie stops working at once', async () => {
    const { res, d } = await signIn({ ...OWNER, email_verified: true })
    const cookie = `${SESSION_COOKIE}=${cookieValue(res, SESSION_COOKIE)}`
    const info = (await (await handleSession(new Request(`${ORIGIN}/api/auth/session`, { headers: { Cookie: cookie } }), d)).json()) as { csrfToken: string }
    const out = await handleLogout(
      new Request(`${ORIGIN}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie, Origin: ORIGIN, 'X-CSRF-Token': info.csrfToken } }),
      d,
    )
    expect(out.status).toBe(200)
    expect(setCookies(out).find((c) => c.startsWith(SESSION_COOKIE))).toMatch(/Max-Age=0/)
    const after = await handleAi(aiRequest(aiBody(), { cookie, csrf: info.csrfToken }), d)
    expect(after.status).toBe(401)
  })

  it('refuses a cross-site logout and one without the CSRF token', async () => {
    const { res, d } = await signIn({ ...OWNER, email_verified: true })
    const cookie = `${SESSION_COOKIE}=${cookieValue(res, SESSION_COOKIE)}`
    const cross = await handleLogout(new Request(`${ORIGIN}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie, Origin: 'https://evil.example' } }), d)
    expect(cross.status).toBe(403)
    const noToken = await handleLogout(new Request(`${ORIGIN}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie, Origin: ORIGIN } }), d)
    expect(noToken.status).toBe(403)
  })
})

describe('session endpoint', () => {
  it('signed out: no user, no CSRF token, AI unavailable; responses are no-store', async () => {
    const d = await deps()
    const res = await handleSession(new Request(`${ORIGIN}/api/auth/session`), d)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toMatchObject({ signIn: true, user: null, ai: { available: false } })
    expect(body.csrfToken).toBeUndefined()
  })

  it('preview deployments report sign-in off and never reveal why in detail', async () => {
    const d = await deps({}, { VERCEL: '1', VERCEL_ENV: 'preview' })
    const body = (await (await handleSession(new Request(`${ORIGIN}/api/auth/session`), d)).json()) as Record<string, unknown>
    expect(body).toMatchObject({ signIn: false, user: null, ai: { available: false } })
    expect(JSON.stringify(body)).not.toMatch(/REDIS|GOOGLE|ANTHROPIC|secret/i)
  })
})
