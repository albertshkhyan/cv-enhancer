import { useCallback, useEffect, useRef, useState } from 'react'
import { DEMO } from './demo'
import { getAccount, refreshAccount, useAccount } from './account'
import { aiResume } from '../../server/redact'

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as unknown
  if (!res.ok) throw new Error(errorOf(data) ?? `Request failed (${res.status})`)
  return data as T
}

export interface CallMeta {
  cost: number
  seconds: number
  model: string
  inputTokens: number
  outputTokens: number
}

export interface Progress {
  phase: 'thinking' | 'writing'
  agent?: string
  field?: string
  chars?: number
  startedAt: number
}

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfter: string | null = null,
  ) {
    super(message)
  }
}

/** Route -> action name of the hosted backend's allowlist (server/hosted/actions.ts). */
const ACTION_OF: Record<string, string> = {
  '/api/enhance': 'enhance',
  '/api/score': 'score',
  '/api/cover-letter': 'cover-letter',
  '/api/tighten': 'tighten',
  '/api/interview': 'interview',
  '/api/email': 'email',
}

type Obj = Record<string, unknown>
const pick = (v: unknown, keys: string[]) => {
  const o = (v && typeof v === 'object' ? v : {}) as Obj
  return Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))
}

/**
 * Only what the action needs leaves the browser, in the exact shape the backend accepts: the CV without contact
 * details, and no workspace ids or other fields from saved data.
 */
export function aiInput(body: Obj): Obj {
  const out: Obj = { ...body, resume: aiResume(body.resume) }
  if (Array.isArray(body.facts)) out.facts = body.facts.map((f) => pick(f, ['question', 'answer']))
  if (Array.isArray(body.review)) out.review = body.review.map((r) => pick(r, ['kind', 'id', 'text', 'status', 'reason']))
  if (body.application) out.application = pick(body.application, ['status', 'company', 'role', 'url', 'appliedAt', 'followedUpAt', 'notes'])
  else delete out.application
  return out
}

const requestId = () => {
  const b = crypto.getRandomValues(new Uint8Array(18))
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function minutes(retryAfter: string | null) {
  const s = Number(retryAfter)
  if (!Number.isFinite(s) || s <= 0) return ''
  if (s < 90) return ` Try again in ${Math.ceil(s)} seconds.`
  if (s < 5400) return ` Try again in ${Math.ceil(s / 60)} minutes.`
  return ` Try again in about ${Math.round(s / 3600)} hours.`
}

/** A message the person can act on, for an error from the hosted backend. */
export function hostedError(e: RequestError): string {
  if (e.status === 401) return 'Your session ended. Sign in with Google (bottom left) to use AI features.'
  if (e.status === 429) return `${e.message}${minutes(e.retryAfter)}`
  return e.message
}

/** Reads the server's NDJSON stream: progress lines, then one result or error line. */
export async function streamClaude<T>(
  url: string,
  body: unknown,
  onProgress: (p: Omit<Progress, 'startedAt'>) => void,
  signal?: AbortSignal,
  headers: Record<string, string> = {},
): Promise<{ data: T; meta: CallMeta }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    credentials: 'same-origin',
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as unknown
    throw new RequestError(res.status, errorOf(data) ?? `Request failed (${res.status})`, res.headers.get('retry-after'))
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      const msg = JSON.parse(line) as StreamLine<T>
      if (msg.type === 'progress') onProgress(msg)
      else if (msg.type === 'result') return { data: msg.data, meta: msg.meta }
      else if (msg.type === 'error') throw new Error(typeof msg.error === 'string' ? msg.error : 'The AI request failed. Please try again.')
    }
  }
  throw new Error('The connection closed before the answer finished. Please try again.')
}

type StreamLine<T> =
  | ({ type: 'progress' } & Omit<Progress, 'startedAt'>)
  | { type: 'result'; data: T; meta: CallMeta }
  | { type: 'error'; error: unknown }

/** The `error` string of a JSON error body, if it has one. */
function errorOf(data: unknown): string | undefined {
  const e = data && typeof data === 'object' ? (data as { error?: unknown }).error : undefined
  return typeof e === 'string' ? e : undefined
}

export const USAGE_EVENT = 'claude-usage-changed'

/**
 * One Claude call at a time, with live progress, cost of the last call, and cancel.
 * Results are handed to the caller, who stores them in the workspace, so switching tabs mid-call loses nothing.
 */
export function useClaude() {
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState('')
  const [meta, setMeta] = useState<CallMeta | null>(null)
  const controller = useRef<AbortController | null>(null)

  const account = useAccount()

  const run = useCallback(async <T,>(url: string, body: unknown): Promise<T | undefined> => {
    // The hosted site sends every AI request through its own backend, only for the signed-in owner; the browser holds
    // no API key. Locally, the dev server's own Anthropic login is used.
    if (DEMO) {
      const acc = getAccount()
      if (!acc.user || !acc.ai.available) {
        setError(acc.ai.reason || (acc.signIn ? 'Sign in with Google (bottom left) to use AI features.' : 'AI is not available on this site. The analysis you see is a saved sample.'))
        return undefined
      }
    }
    controller.current?.abort()
    const ac = new AbortController()
    controller.current = ac
    const startedAt = Date.now()
    const agent = 'Claude'
    setBusy(true)
    setError('')
    setMeta(null)
    setProgress({ phase: 'thinking', agent, startedAt })
    try {
      const onProgress = (p: Omit<Progress, 'startedAt'>) => setProgress({ ...p, agent, startedAt })
      const { data, meta } = DEMO
        ? await streamClaude<T>(
            '/api/ai',
            { action: ACTION_OF[url], input: aiInput(body as Obj), requestId: requestId() },
            onProgress,
            ac.signal,
            { 'X-CSRF-Token': getAccount().csrfToken },
          )
        : await streamClaude<T>(url, body, onProgress, ac.signal)
      setMeta(meta)
      return data
    } catch (e) {
      if (!ac.signal.aborted) {
        if (DEMO && e instanceof RequestError) {
          setError(hostedError(e))
          if (e.status === 401 || e.status === 403) void refreshAccount()
        } else setError(e instanceof Error ? e.message : String(e))
      }
      return undefined
    } finally {
      if (controller.current === ac) {
        setBusy(false)
        setProgress(null)
        controller.current = null
      }
      window.dispatchEvent(new Event(USAGE_EVENT))
    }
  }, [])

  // A "sign in first" message goes away once AI becomes available (e.g. after signing in).
  const aiReady = !DEMO || (!!account.user && account.ai.available)
  useEffect(() => {
    if (aiReady) setError((e) => (/sign in|not available on this site/i.test(e) ? '' : e))
  }, [aiReady])

  // Leaving (e.g. switching workspace tabs) stops a running call instead of letting its result land nowhere.
  useEffect(() => () => controller.current?.abort(), [])

  const cancel = useCallback(() => controller.current?.abort(), [])

  return { run, busy, progress, error, meta, cancel }
}
