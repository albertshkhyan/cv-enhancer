import { useCallback, useRef, useState } from 'react'
import { DEMO, DEMO_CLAUDE_MESSAGE } from './demo'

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
  throw new Error('The connection closed before Claude finished. Please try again.')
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
    if (DEMO) {
      setError(DEMO_CLAUDE_MESSAGE)
      return undefined
    }
    controller.current?.abort()
    const ac = new AbortController()
    controller.current = ac
    const startedAt = Date.now()
    setBusy(true)
    setError('')
    setMeta(null)
    setProgress({ phase: 'thinking', startedAt })
    try {
      const { data, meta } = await streamClaude<T>(url, body, (p) => setProgress({ ...p, startedAt }), ac.signal)
      setMeta(meta)
      return data
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e))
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

  const cancel = useCallback(() => controller.current?.abort(), [])

  return { run, busy, progress, error, meta, cancel }
}
