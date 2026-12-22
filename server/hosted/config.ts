/**
 * Configuration of the hosted (Vercel) backend, read only on the server. Nothing here has a VITE_ prefix, so Vite never
 * puts it in the browser bundle.
 *
 * Paid AI runs only when everything it needs is present: Anthropic credentials, the owner's email AND Google account id,
 * an exact origin and Redis for sessions, limits and the budget. Anything missing turns AI off (fail closed) instead of
 * running without it. AI_DISABLED=1 is the redeploy-based kill switch; the Redis key {cvx}:ai:disabled is the instant one.
 */
import { PRICES } from '../pricing.js'

export interface Limits {
  perMinute: number
  perHour: number
  perDay: number
  globalPerDay: number
  concurrent: number
  monthlyBudgetUsd: number
}

export interface Config {
  anthropicKey: string
  model: string
  googleId: string
  googleSecret: string
  ownerEmail: string
  /** Google account id ("sub") of the owner. Required: without it AI is off (see `enrollment`). */
  ownerSub: string
  /**
   * OWNER_ENROLLMENT=1 while OWNER_GOOGLE_SUB is unset: sign-in shows the verified owner their own Google account id
   * to copy into OWNER_GOOGLE_SUB, and creates no session. AI stays off.
   */
  enrollment: boolean
  origin: string
  redisUrl: string
  limits: Limits
  /** Why AI is off, or '' when it can run. Shown to the signed-in owner, never secrets. */
  aiOffReason: string
  /** Why sign-in is off, or ''. */
  authOffReason: string
}

const DEFAULT_MODEL = 'claude-opus-5-6'

const num = (value: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(value)
  return Number.isFinite(n) && value !== undefined && value !== '' ? Math.min(max, Math.max(min, n)) : fallback
}

export function readConfig(env: Record<string, string | undefined> = process.env): Config {
  const origin = (env.APP_ORIGIN ?? '').replace(/\/+$/, '')
  const model = env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL
  const c: Config = {
    anthropicKey: env.ANTHROPIC_API_KEY ?? '',
    model,
    googleId: env.AUTH_GOOGLE_ID ?? '',
    googleSecret: env.AUTH_GOOGLE_SECRET ?? '',
    ownerEmail: (env.OWNER_EMAIL ?? '').trim().toLowerCase(),
    ownerSub: (env.OWNER_GOOGLE_SUB ?? '').trim(),
    origin,
    redisUrl: env.REDIS_URL ?? '',
    limits: {
      perMinute: num(env.AI_REQUESTS_PER_MINUTE, 5, 1, 60),
      perHour: num(env.AI_REQUESTS_PER_HOUR, 30, 1, 600),
      perDay: num(env.AI_REQUESTS_PER_DAY, 100, 1, 2000),
      globalPerDay: num(env.AI_GLOBAL_REQUESTS_PER_DAY, 150, 1, 5000),
      concurrent: num(env.AI_MAX_CONCURRENT, 2, 1, 10),
      monthlyBudgetUsd: num(env.AI_MONTHLY_BUDGET_USD, 5, 0, 1000),
    },
    enrollment: false,
    aiOffReason: '',
    authOffReason: '',
  }

  // On Vercel, only the Production environment may run paid AI. Preview deployments get no AI even if someone adds
  // keys there by mistake, and no development bypass exists.
  const onVercel = env.VERCEL === '1'
  const vercelEnv = env.VERCEL_ENV ?? ''
  let originOk: boolean
  try {
    const u = new URL(origin)
    originOk = u.origin === origin && (u.protocol === 'https:' || (!onVercel && u.hostname === 'localhost'))
  } catch {
    originOk = false
  }

  if (!originOk) c.authOffReason = 'APP_ORIGIN is missing or not an https origin.'
  else if (!c.googleId || !c.googleSecret) c.authOffReason = 'Google sign-in is not configured.'
  else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.ownerEmail)) c.authOffReason = 'OWNER_EMAIL is not set.'
  else if (!c.redisUrl) c.authOffReason = 'REDIS_URL is not set.'
  else if (onVercel && vercelEnv !== 'production') c.authOffReason = 'Sign-in and AI are off on preview deployments.'
  else if (c.ownerSub && !/^[\x21-\x7e]{1,255}$/.test(c.ownerSub)) c.authOffReason = 'OWNER_GOOGLE_SUB is not a valid Google account id.'
  else if (!c.ownerSub) {
    if (env.OWNER_ENROLLMENT === '1') c.enrollment = true
    else c.authOffReason = 'OWNER_GOOGLE_SUB is not set.'
  }

  if (c.authOffReason) c.aiOffReason = c.authOffReason
  else if (c.enrollment) c.aiOffReason = 'Owner enrollment is on: AI stays off until OWNER_GOOGLE_SUB is set.'
  else if (env.AI_DISABLED === '1') c.aiOffReason = 'AI is switched off on this site.'
  else if (!c.anthropicKey) c.aiOffReason = 'The server has no Anthropic API key.'
  else if (!PRICES[model]) c.aiOffReason = 'ANTHROPIC_MODEL is not a supported model.'
  else if (c.limits.monthlyBudgetUsd <= 0) c.aiOffReason = 'The monthly AI budget is 0.'
  return c
}
