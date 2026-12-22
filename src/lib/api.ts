import { useCallback, useEffect, useRef, useState } from 'react'
import { DEMO, DEMO_NEEDS_KEY } from './demo'
import { activeKey, getAiSettings, openAiSettings, PROVIDERS, useAiSettings } from './ai/settings'

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`)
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
  /** Who is working: "Claude" or "GPT". */
  agent?: string
  field?: string
  chars?: number
  startedAt: number
}

/** Reads the server's NDJSON stream: progress lines, then one result or error line. */
export async function streamClaude<T>(
  url: string,
  body: unknown,
  onProgress: (p: Omit<Progress, 'startedAt'>) => void,
  signal?: AbortSignal,
): Promise<{ data: T; meta: CallMeta }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error ?? `Request failed (${res.status})`)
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
      const msg = JSON.parse(line)
      if (msg.type === 'progress') onProgress(msg)
      else if (msg.type === 'result') return { data: msg.data as T, meta: msg.meta as CallMeta }
      else if (msg.type === 'error') throw new Error(msg.error)
    }
  }
  throw new Error('The connection closed before the answer finished. Please try again.')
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

  const run = useCallback(async <T,>(url: string, body: unknown): Promise<T | undefined> => {
    // A key saved in this browser wins; without one the local server's own Anthropic login is used.
    // The online demo has no server, so there the key is the only way to run anything.
    const settings = getAiSettings()
    const byok = !!activeKey(settings)
    if (DEMO && !byok) {
      setError(DEMO_NEEDS_KEY)
      openAiSettings('Add a key to run this for real. Until then the demo shows a saved sample.')
      return undefined
    }
    controller.current?.abort()
    const ac = new AbortController()
    controller.current = ac
    const startedAt = Date.now()
    const agent = byok ? PROVIDERS[settings.provider].agent : 'Claude'
    setBusy(true)
    setError('')
    setMeta(null)
    setProgress({ phase: 'thinking', agent, startedAt })
    try {
      const onProgress = (p: Omit<Progress, 'startedAt'>) => setProgress({ ...p, agent, startedAt })
      const { data, meta } = byok
        ? await import('./ai/browser').then((m) =>
            m.callInBrowser<T>(url, body as Record<string, unknown>, settings, onProgress, ac.signal),
          )
        : await streamClaude<T>(url, body, onProgress, ac.signal)
      setMeta(meta)
      return data
    } catch (e) {
      if (!ac.signal.aborted) {
        const message = e instanceof Error ? e.message : String(e)
        // No server credentials: point to the other way of running it.
        setError(!byok && /credentials/i.test(message) ? `${message} Or add your own API key in AI settings (bottom left).` : message)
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

  // "Add a key" stops being true the moment a key is saved.
  const hasKey = !!activeKey(useAiSettings())
  useEffect(() => {
    if (hasKey) setError((e) => (e === DEMO_NEEDS_KEY ? '' : e))
  }, [hasKey])

  // Leaving (e.g. switching workspace tabs) stops a running call instead of letting its result land nowhere.
  useEffect(() => () => controller.current?.abort(), [])

  const cancel = useCallback(() => controller.current?.abort(), [])

  return { run, busy, progress, error, meta, cancel }
}
