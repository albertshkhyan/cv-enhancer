/**
 * Test doubles for the hosted backend: a real local Redis, a fake Google (OpenID discovery, token endpoint, signed
 * ID tokens) and a fake Anthropic caller. No test touches the network or a paid API.
 */
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { createClient } from 'redis'
import { inject, vi } from 'vitest'
import { readConfig, type Config } from '../server/hosted/config'
import type { AnthropicCaller, CallParams, CallResult } from '../server/hosted/anthropic'
import type { Deps } from '../server/hosted/handlers'
import type { RedisLike } from '../server/hosted/redis'
import { createSession, SESSION_COOKIE } from '../server/hosted/session'

export const ORIGIN = 'https://cv.example.test'
export const OWNER = { sub: '100000000000000000001', email: 'owner@example.test' }
export const GOOGLE_ID = 'test-client.apps.googleusercontent.com'
/** A made-up value in the shape of a real key, to prove it never reaches a response or a log line. */
export const FAKE_KEY = 'sk-ant-api03-TEST-ONLY-not-a-real-key-000000000000'

export const ENV: Record<string, string> = {
  ANTHROPIC_API_KEY: FAKE_KEY,
  AUTH_GOOGLE_ID: GOOGLE_ID,
  AUTH_GOOGLE_SECRET: 'test-secret',
  OWNER_EMAIL: OWNER.email,
  OWNER_GOOGLE_SUB: OWNER.sub,
  APP_ORIGIN: ORIGIN,
  REDIS_URL: 'redis://placeholder',
}

export const config = (env: Record<string, string | undefined> = {}): Config => readConfig({ ...ENV, ...env })

let client: ReturnType<typeof createClient> | null = null
export async function testRedis(): Promise<RedisLike> {
  if (!client) {
    client = createClient({ url: inject('redisUrl') })
    client.on('error', () => {})
    await client.connect()
  }
  return client
}
export async function flushRedis() {
  await testRedis()
  await client!.flushDb()
}
export async function closeRedis() {
  await client?.quit()
  client = null
}

// ------------------------------------------------------------------------------------------------ fake Google

const ISSUER = 'https://accounts.google.com'
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' }
const b64url = (v: object | Buffer) => (Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v))).toString('base64url')

export interface Identity {
  sub: string
  email: string
  email_verified: boolean
}

export function fakeGoogle() {
  const codes = new Map<string, { identity: Identity; nonce: string }>()
  const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  const googleFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.href === `${ISSUER}/.well-known/openid-configuration`) {
      return jsonRes({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/o/oauth2/v2/auth`,
        token_endpoint: 'https://oauth2.googleapis.com/token',
        jwks_uri: 'https://www.googleapis.com/oauth2/v3/certs',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['plain', 'S256'],
      })
    }
    if (url.href === 'https://www.googleapis.com/oauth2/v3/certs') return jsonRes({ keys: [jwk] })
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : init?.body instanceof URLSearchParams ? init.body : '')
      const grant = codes.get(body.get('code') ?? '')
      if (!grant || !body.get('code_verifier')) return jsonRes({ error: 'invalid_grant' }, 400)
      codes.delete(body.get('code')!)
      const now = Math.floor(Date.now() / 1000)
      const header = b64url({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })
      const payload = b64url({ iss: ISSUER, aud: GOOGLE_ID, iat: now, exp: now + 3600, nonce: grant.nonce, ...grant.identity })
      const signature = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url')
      return jsonRes({ access_token: 'test-access', token_type: 'Bearer', expires_in: 3600, scope: 'openid email', id_token: `${header}.${payload}.${signature}` })
    }
    return jsonRes({ error: 'not found' }, 404)
  }) as typeof fetch

  /** Google approving the sign-in at `authUrl` as `identity`: returns the callback query Google would send. */
  function approve(authUrl: string, identity: Identity) {
    const u = new URL(authUrl)
    const code = randomBytes(12).toString('hex')
    codes.set(code, { identity, nonce: u.searchParams.get('nonce') ?? '' })
    return `?code=${code}&state=${encodeURIComponent(u.searchParams.get('state') ?? '')}`
  }

  return { googleFetch, approve }
}

// ------------------------------------------------------------------------------------------------ fake Anthropic

export const EMAIL_RESULT = { subject: 'Following up on my application', body: 'Hello, I am following up. Alex Morgan' }

export function fakeAnthropic(
  impl: (p: CallParams) => Promise<CallResult> = async () => ({
    parsed: EMAIL_RESULT,
    stopReason: 'end_turn',
    model: 'claude-opus-5-6',
    usage: { input_tokens: 1200, output_tokens: 300 },
  }),
) {
  return vi.fn<AnthropicCaller>(impl)
}

// ------------------------------------------------------------------------------------------------ requests

export async function deps(over: Partial<Deps> = {}, env: Record<string, string | undefined> = {}): Promise<Deps> {
  const redis = await testRedis()
  return { config: config(env), redis: async () => redis, anthropic: fakeAnthropic(), log: () => {}, ...over }
}

export async function ownerSession(who: { sub: string; email: string } = OWNER, now = Date.now()) {
  const { id, session } = await createSession(await testRedis(), who, now)
  return { cookie: `${SESSION_COOKIE}=${id}`, csrf: session.csrf, id }
}

export const RESUME = {
  name: 'Alex Morgan',
  title: 'Frontend Engineer',
  location: 'Lisbon',
  summary: 'Builds fast, accessible web apps.',
  experience: [{ id: 'e1', role: 'Engineer', company: 'Northwind', start: '2021', end: 'Present', location: 'Remote', bullets: ['Shipped things.'] }],
  projects: [],
  skills: ['React', 'TypeScript'],
  achievements: [],
  sections: [],
}

let n = 0
export const rid = () => `test-request-${++n}-${randomBytes(4).toString('hex')}`

export function aiBody(over: Record<string, unknown> = {}, input: Record<string, unknown> = {}) {
  return {
    action: 'email',
    requestId: rid(),
    input: { resume: RESUME, jobDescription: 'Frontend role at Contoso.', kind: 'follow-up', ...input },
    ...over,
  }
}

export function aiRequest(
  body: unknown,
  s: { cookie?: string; csrf?: string } = {},
  headers: Record<string, string> = {},
): Request {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  return new Request(`${ORIGIN}/api/ai`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      'Sec-Fetch-Site': 'same-origin',
      ...(s.cookie ? { Cookie: s.cookie } : {}),
      ...(s.csrf ? { 'X-CSRF-Token': s.csrf } : {}),
      ...headers,
    },
    body: raw,
  })
}

/** Reads an NDJSON response to its end and returns the parsed lines. */
export async function lines(res: Response): Promise<Array<Record<string, unknown>>> {
  const text = await res.text()
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
}

// ------------------------------------------------------------------------------------------------ sign-in flow

export const cookieValue = (res: Response, name: string) => {
  const c = res.headers.getSetCookie().find((v) => v.startsWith(`${name}=`))
  return c ? c.slice(name.length + 1, c.indexOf(';')) : undefined
}

/** login -> (fake) Google approves as `identity` -> callback. Returns the callback response and the deps used. */
export async function signInAs(google: ReturnType<typeof fakeGoogle>, identity: Identity, env: Record<string, string | undefined> = {}, over: Partial<Deps> = {}) {
  const { handleCallback, handleLogin } = await import('../server/hosted/handlers')
  const d = await deps({ googleFetch: google.googleFetch, ...over }, env)
  const login = await handleLogin(new Request(`${ORIGIN}/api/auth/login`), d)
  if (login.status !== 302) return { res: login, d }
  const tx = cookieValue(login, '__Host-cvx_oauth')!
  const query = google.approve(login.headers.get('location')!, identity)
  const res = await handleCallback(new Request(`${ORIGIN}/api/auth/callback${query}`, { headers: { Cookie: `__Host-cvx_oauth=${tx}` } }), d)
  return { res, d }
}

/** Every key and value in the test Redis, as one string (to prove what is and isn't stored). */
export async function redisDump(): Promise<string> {
  await testRedis()
  const out: string[] = []
  for await (const batch of client!.scanIterator({ COUNT: 100 })) {
    for (const key of ([] as string[]).concat(batch)) {
      const type = await client!.type(key)
      const value =
        type === 'string' ? await client!.get(key)
        : type === 'hash' ? JSON.stringify(await client!.hGetAll(key))
        : type === 'zset' ? JSON.stringify(await client!.zRange(key, 0, -1))
        : `<${type}>`
      out.push(`${key} = ${value}`)
    }
  }
  return out.join('\n')
}

export async function redisKeys(pattern: string) {
  await testRedis()
  return client!.keys(pattern)
}
