/**
 * The hosted backend's request handlers (Web Request -> Response). api/*.ts only wire them to Vercel; tests call them
 * directly with fakes for Redis's absence, Google and Anthropic.
 *
 * Order of checks for paid AI, cheapest and most decisive first, all before anything reaches Anthropic:
 * method -> configured -> same origin -> JSON -> signed in (401) -> owner (403) -> CSRF -> size (413) -> schema (400)
 * -> AI available (503) -> limits and budget, taken atomically (429/409) -> call -> validate -> settle the budget.
 */
import { createHash } from 'node:crypto'
import type { Config } from './config.js'
import { ACTIONS, RequestBody } from './actions.js'
import { CallError, type AnthropicCaller } from './anthropic.js'
import { authorizationUrl, completeSignIn, googleConfig } from './oidc.js'
import { finish, monthUsage, reserve, type Denied } from './quota.js'
import type { RedisLike } from './redis.js'
import {
  createSession,
  deleteSession,
  OAUTH_COOKIE,
  OAUTH_TTL_S,
  isOwner,
  readSession,
  sameToken,
  SESSION_COOKIE,
  SESSION_TTL_S,
  startOAuth,
  takeOAuth,
  type Session,
} from './session.js'
import { buildSpec, fieldOf } from '../prompts.js'
import { estimateCost, MAX_PRICE } from '../pricing.js'

export interface Deps {
  config: Config
  redis: () => Promise<RedisLike>
  anthropic: AnthropicCaller
  /** Stand-in for Google in tests; production uses the network. */
  googleFetch?: typeof fetch
  now?: () => number
  log?: (event: Record<string, string | number | boolean>) => void
}

export const MAX_BODY_BYTES = 100 * 1024

const SECURITY_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...SECURITY_HEADERS, ...headers } })

const fail = (status: number, code: string, error: string, headers: Record<string, string> = {}) => json(status, { code, error }, headers)

function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
    } catch {
      /* a malformed cookie is ignored, as if absent */
    }
  }
  return out
}

const setCookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`

/** A state-changing request must come from this site: exact Origin match, and not a cross-site fetch. */
function sameOrigin(req: Request, c: Config) {
  const origin = req.headers.get('origin')
  const site = req.headers.get('sec-fetch-site')
  return origin === c.origin && (site === null || site === 'same-origin')
}

const log = (d: Deps, e: Record<string, string | number | boolean>) => (d.log ?? ((x) => console.log(JSON.stringify(x))))(e)

async function redisOr503(d: Deps): Promise<RedisLike | Response> {
  try {
    return await d.redis()
  } catch {
    log(d, { event: 'redis_unavailable' })
    return fail(503, 'unavailable', 'AI is temporarily unavailable. Please try again later.')
  }
}

/** The signed-in owner, or the response to send instead (401 not signed in, 403 not the owner). */
async function owner(req: Request, d: Deps, redis: RedisLike): Promise<{ session: Session; id: string } | Response> {
  const id = cookies(req)[SESSION_COOKIE]
  const session = await readSession(redis, id, (d.now ?? Date.now)())
  if (!session || !id) return fail(401, 'unauthenticated', 'Sign in to use AI features.')
  if (!isOwner(d.config, session)) return fail(403, 'forbidden', 'This account is not allowed to use AI features.')
  return { session, id }
}

/** The instant kill switch: `SET {cvx}:ai:disabled 1` in Redis stops all AI calls without a redeploy. */
export const KILL_SWITCH_KEY = '{cvx}:ai:disabled'
const killed = async (redis: RedisLike) => (await redis.get(KILL_SWITCH_KEY)) !== null

/** Reads at most MAX_BODY_BYTES; null when the body is larger. */
async function readBody(req: Request): Promise<string | null> {
  const declared = Number(req.headers.get('content-length'))
  if (declared > MAX_BODY_BYTES) return null
  if (!req.body) return ''
  const reader = (req.body as ReadableStream<Uint8Array>).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const DENIED: Record<Denied, string> = {
  duplicate: 'This request is already running.',
  minute: 'Too many AI requests in a minute.',
  hour: 'Too many AI requests this hour.',
  day: 'Daily AI limit reached.',
  global: 'Daily AI limit reached.',
  concurrency: 'Two AI requests are already running. Wait for one to finish.',
  budget: 'This month’s AI budget is used up.',
}

// ------------------------------------------------------------------------------------------------ POST /api/ai

export async function handleAi(req: Request, d: Deps): Promise<Response> {
  const c = d.config
  const now = (d.now ?? Date.now)()
  if (req.method !== 'POST') return fail(405, 'method', 'Method not allowed.', { Allow: 'POST' })
  if (c.authOffReason) return fail(503, 'unavailable', 'AI is not available on this deployment.')
  if (!sameOrigin(req, c)) return fail(403, 'origin', 'Request blocked.')
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return fail(415, 'content_type', 'Send JSON.')

  const redis = await redisOr503(d)
  if (redis instanceof Response) return redis
  const who = await owner(req, d, redis)
  if (who instanceof Response) return who
  if (!sameToken(req.headers.get('x-csrf-token') ?? '', who.session.csrf)) return fail(403, 'csrf', 'Request blocked. Reload the page and try again.')

  const raw = await readBody(req)
  if (raw === null) return fail(413, 'too_large', 'This request is too large.')
  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(raw)
  } catch {
    return fail(400, 'invalid', 'Invalid request.')
  }
  const body = RequestBody.safeParse(parsedBody)
  if (!body.success) return fail(400, 'invalid', 'Invalid request.')
  const action = ACTIONS[body.data.action]
  const input = action.input.safeParse(body.data.input)
  if (!input.success) return fail(400, 'invalid', 'Some of the CV or job details are missing or too long.')
  const spec = buildSpec(action.route, input.data)
  if ('error' in spec) return fail(400, 'invalid', 'Some of the CV or job details are missing.')

  if (c.aiOffReason) return fail(503, 'unavailable', 'AI is not available right now.')
  try {
    if (await killed(redis)) return fail(503, 'unavailable', 'AI is switched off on this site.')
  } catch {
    return fail(503, 'unavailable', 'AI is temporarily unavailable. Please try again later.')
  }

  // The most this call could cost: every input character as a token (an overestimate) plus the full output cap,
  // at the highest listed price, since a refusal fallback may answer with another model.
  const reserveUsd = ((spec.system.length + spec.content.length) * MAX_PRICE.input + action.maxTokens * MAX_PRICE.output) / 1_000_000
  // Same action and same documents (whatever the requestId): a double click, refused while the first is running.
  const contentHash = createHash('sha256').update(body.data.action).update('\0').update(JSON.stringify(input.data)).digest('base64url')
  let held
  try {
    held = await reserve(redis, {
      user: who.session.sub,
      requestId: body.data.requestId,
      contentHash,
      reserveUsd,
      limits: c.limits,
      maxCallMs: action.timeoutMs,
      now,
    })
  } catch {
    log(d, { event: 'quota_unavailable' })
    return fail(503, 'unavailable', 'AI is temporarily unavailable. Please try again later.')
  }
  if (!held.ok) {
    log(d, { event: 'ai_denied', action: body.data.action, reason: held.reason })
    const status = held.reason === 'duplicate' ? 409 : 429
    return fail(status, held.reason, DENIED[held.reason], status === 429 ? { 'Retry-After': String(held.retryAfter) } : {})
  }
  const reservation = held.reservation

  // Stream progress as NDJSON (same format as the local dev server), then one result or error line.
  const encoder = new TextEncoder()
  const abort = new AbortController()
  const onClientGone = () => abort.abort()
  req.signal?.addEventListener('abort', onClientGone)
  const fields = Object.keys(spec.schema.shape)
  const started = Date.now()

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (line: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
        } catch {
          /* the client went away */
        }
      }
      write({ type: 'progress', phase: 'thinking' })
      let lastSent = 0
      let actualUsd: number | null = null
      let outcome = 'error'
      try {
        const result = await d.anthropic({
          apiKey: c.anthropicKey,
          model: c.model,
          maxTokens: action.maxTokens,
          effort: action.effort,
          timeoutMs: action.timeoutMs,
          spec,
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(action.timeoutMs)]),
          onText: (snapshot) => {
            const t = Date.now()
            if (t - lastSent < 300) return
            lastSent = t
            write({ type: 'progress', phase: 'writing', field: fieldOf(snapshot, fields), chars: snapshot.length })
          },
        })
        actualUsd = estimateCost(result.model, result.usage)
        const seconds = Math.round((Date.now() - started) / 1000)
        // The SDK validated `parsed` against the action's schema; check again that it is the right shape.
        const valid = spec.schema.safeParse(result.parsed)
        if (result.stopReason === 'refusal') {
          outcome = 'refusal'
          write({ type: 'error', error: 'Claude declined this request. Try editing the job description.' })
        } else if (result.stopReason === 'max_tokens' || !valid.success) {
          outcome = 'incomplete'
          write({ type: 'error', error: 'The response was incomplete. Please try again.' })
        } else {
          outcome = 'ok'
          write({
            type: 'result',
            data: valid.data,
            meta: { cost: actualUsd, seconds, model: result.model, inputTokens: result.usage.input_tokens, outputTokens: result.usage.output_tokens },
          })
        }
      } catch (error) {
        const e = error instanceof CallError ? error : new CallError('interrupted')
        // Refused before generating: nothing billed, give the reservation back. Otherwise keep it all (unknown usage).
        if (e.kind === 'rejected-before-generation') actualUsd = 0
        outcome = abort.signal.aborted ? 'cancelled' : e.kind
        write({
          type: 'error',
          error:
            e.kind === 'format'
              ? 'Claude’s answer didn’t match the expected format. Please try again.'
              : e.status === 429 || e.status === 529
                ? 'Anthropic is busy right now. Please try again in a minute.'
                : 'The AI request failed. Please try again.',
        })
      } finally {
        req.signal?.removeEventListener('abort', onClientGone)
        await finish(redis, reservation, actualUsd).catch(() => log(d, { event: 'settle_failed' }))
        log(d, {
          event: 'ai_call',
          action: body.data.action,
          outcome,
          ms: Date.now() - started,
          usd: actualUsd === null ? -1 : Math.round(actualUsd * 10000) / 10000,
        })
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      abort.abort()
    },
  })
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson', ...SECURITY_HEADERS } })
}

// ------------------------------------------------------------------------------------------------ auth

export async function handleSession(req: Request, d: Deps): Promise<Response> {
  if (req.method !== 'GET') return fail(405, 'method', 'Method not allowed.', { Allow: 'GET' })
  const c = d.config
  if (c.authOffReason) return json(200, { signIn: false, user: null, ai: { available: false, reason: 'AI is not available on this deployment.' } })
  const redis = await redisOr503(d)
  if (redis instanceof Response) return json(200, { signIn: true, user: null, ai: { available: false, reason: 'AI is temporarily unavailable.' } })
  const id = cookies(req)[SESSION_COOKIE]
  const session = await readSession(redis, id, (d.now ?? Date.now)()).catch(() => null)
  if (!session) {
    const reason = c.enrollment ? 'Owner enrollment: sign in to see your Google account id.' : 'Sign in to use AI features.'
    return json(200, { signIn: true, user: null, ai: { available: false, reason } })
  }
  if (!isOwner(c, session)) return json(200, { signIn: true, user: { email: session.email }, csrfToken: session.csrf, ai: { available: false, reason: 'This account is not allowed to use AI features.' } })
  const usage = await monthUsage(redis, (d.now ?? Date.now)()).catch(() => null)
  const off = c.aiOffReason || ((await killed(redis).catch(() => true)) ? 'AI is switched off on this site.' : '')
  return json(200, {
    signIn: true,
    user: { email: session.email },
    csrfToken: session.csrf,
    ai: { available: !off, reason: off, model: c.model },
    usage: usage && { monthUsd: usage.usd, calls: usage.calls, budgetUsd: c.limits.monthlyBudgetUsd },
    limits: { perMinute: c.limits.perMinute, perHour: c.limits.perHour, perDay: c.limits.perDay },
  })
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

/** A plain status page for the sign-in redirects. No inline styles or scripts, so the site's CSP needs no exceptions. */
const page = (status: number, title: string, text: string, headers: Record<string, string> = {}) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${title}</title>` +
      `<h1>${title}</h1><p>${text}</p><p><a href="/">Back to CV Enhancer</a></p>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS, ...headers } },
  )

/** GET /api/auth/login: start Google sign-in. */
export async function handleLogin(req: Request, d: Deps): Promise<Response> {
  if (req.method !== 'GET') return fail(405, 'method', 'Method not allowed.', { Allow: 'GET' })
  if (d.config.authOffReason) return page(503, 'Sign-in unavailable', 'Sign-in is not available on this deployment.')
  const redis = await redisOr503(d)
  if (redis instanceof Response) return page(503, 'Sign-in unavailable', 'Please try again later.')
  try {
    const cfg = await googleConfig(d.config, d.googleFetch)
    const { url, tx } = await authorizationUrl(cfg, d.config)
    const txId = await startOAuth(redis, tx)
    return new Response(null, { status: 302, headers: { Location: url.href, 'Set-Cookie': setCookie(OAUTH_COOKIE, txId, OAUTH_TTL_S), ...SECURITY_HEADERS } })
  } catch {
    log(d, { event: 'login_start_failed' })
    return page(503, 'Sign-in unavailable', 'Google sign-in could not start. Please try again later.')
  }
}

/** GET /api/auth/callback: finish Google sign-in; only the verified owner gets a session. */
export async function handleCallback(req: Request, d: Deps): Promise<Response> {
  const c = d.config
  if (req.method !== 'GET') return fail(405, 'method', 'Method not allowed.', { Allow: 'GET' })
  if (c.authOffReason) return page(503, 'Sign-in unavailable', 'Sign-in is not available on this deployment.')
  const redis = await redisOr503(d)
  if (redis instanceof Response) return page(503, 'Sign-in unavailable', 'Please try again later.')
  const clearTx = setCookie(OAUTH_COOKIE, '', 0)
  const tx = await takeOAuth(redis, cookies(req)[OAUTH_COOKIE])
  if (!tx) return page(400, 'Sign-in expired', 'That sign-in link is no longer valid. Please sign in again.', { 'Set-Cookie': clearTx })

  // Rebuild the callback URL on the configured origin, so the check never depends on proxy-supplied host headers.
  const incoming = new URL(req.url)
  const callbackUrl = new URL(`/api/auth/callback${incoming.search}`, c.origin)
  let who
  try {
    who = await completeSignIn(await googleConfig(c, d.googleFetch), callbackUrl, tx)
  } catch {
    log(d, { event: 'login_failed' })
    return page(400, 'Sign-in failed', 'Google sign-in could not be completed. Please try again.', { 'Set-Cookie': clearTx })
  }
  // Enrollment: the verified owner email is shown its own Google account id to copy into OWNER_GOOGLE_SUB.
  // No session is created and nothing is stored, so enrollment can never make anyone the owner by itself.
  if (c.enrollment) {
    if (!who.emailVerified || who.email !== c.ownerEmail) {
      log(d, { event: 'enroll_denied' })
      return page(403, 'Not allowed', 'This Google account can’t enroll as the owner of this site.', { 'Set-Cookie': clearTx })
    }
    log(d, { event: 'enroll_shown' })
    return page(
      200,
      'Owner enrollment',
      `Your Google account id is <code id="sub">${escapeHtml(who.sub)}</code>. Add it in Vercel as OWNER_GOOGLE_SUB (Production), remove OWNER_ENROLLMENT, and redeploy. AI stays off until then.`,
      { 'Set-Cookie': clearTx },
    )
  }
  const allowed = who.emailVerified && isOwner(c, who)
  if (!allowed) {
    log(d, { event: 'login_denied' })
    return page(403, 'Not allowed', 'This Google account can’t use CV Enhancer’s AI features. Your CVs stay in your browser.', { 'Set-Cookie': clearTx })
  }
  const { id } = await createSession(redis, who, (d.now ?? Date.now)())
  log(d, { event: 'login_ok' })
  const headers = new Headers({ Location: '/', ...SECURITY_HEADERS })
  headers.append('Set-Cookie', clearTx)
  headers.append('Set-Cookie', setCookie(SESSION_COOKIE, id, SESSION_TTL_S))
  return new Response(null, { status: 303, headers })
}

/** POST /api/auth/logout: delete the session server-side and clear the cookie. */
export async function handleLogout(req: Request, d: Deps): Promise<Response> {
  if (req.method !== 'POST') return fail(405, 'method', 'Method not allowed.', { Allow: 'POST' })
  if (!sameOrigin(req, d.config)) return fail(403, 'origin', 'Request blocked.')
  const redis = await redisOr503(d)
  if (redis instanceof Response) return redis
  const id = cookies(req)[SESSION_COOKIE]
  const session = await readSession(redis, id)
  if (session && !sameToken(req.headers.get('x-csrf-token') ?? '', session.csrf)) return fail(403, 'csrf', 'Request blocked.')
  await deleteSession(redis, id)
  return json(200, { ok: true }, { 'Set-Cookie': setCookie(SESSION_COOKIE, '', 0) })
}

// ------------------------------------------------------------------------------------------------ last line of defence

/**
 * Wraps a route so an unexpected failure (e.g. Redis dropping mid-request) becomes a generic 503 and one log line with
 * the error's class name only: no message, stack, request data or secrets reach the client or the platform logs.
 */
export function guarded(handler: (req: Request, d: Deps) => Promise<Response>) {
  return async (req: Request, d: Deps): Promise<Response> => {
    try {
      return await handler(req, d)
    } catch (error) {
      log(d, { event: 'handler_error', kind: error instanceof Error ? error.constructor.name : typeof error })
      return fail(503, 'unavailable', 'Something went wrong. Please try again later.')
    }
  }
}
