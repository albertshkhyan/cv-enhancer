import { useSyncExternalStore } from 'react'
import { DEMO } from './demo'

/**
 * Who is signed in on the hosted site, and whether AI is available to them. The session itself is an HttpOnly cookie
 * the page never sees; the CSRF token returned here lives in memory only (never in storage) and goes with every
 * state-changing request. In local builds there is no account: the dev server's own Anthropic login is used.
 */
export interface Account {
  loaded: boolean
  /** Sign-in is configured on this deployment (false on previews and when setup is incomplete). */
  signIn: boolean
  user: { email: string } | null
  csrfToken: string
  ai: { available: boolean; reason: string; model?: string }
  usage: { monthUsd: number; calls: number; budgetUsd: number } | null
}

const INITIAL: Account = { loaded: false, signIn: false, user: null, csrfToken: '', ai: { available: false, reason: '' }, usage: null }

let state: Account = INITIAL
const listeners = new Set<() => void>()
const set = (next: Account) => {
  state = next
  listeners.forEach((l) => l())
}

let inflight: Promise<void> | null = null
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/** Fetches the session again (after sign-in, a 401, or an AI call that changed the month's usage). */
export function refreshAccount(): Promise<void> {
  if (!DEMO) return Promise.resolve()
  inflight ??= fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<unknown>) : Promise.reject(new Error(String(r.status)))))
    .then((raw) => {
      // Read field by field: the response shapes what the page shows, so nothing unexpected is passed through.
      const d = obj(raw)
      const user = obj(d.user)
      const ai = obj(d.ai)
      const usage = obj(d.usage)
      set({
        loaded: true,
        signIn: d.signIn === true,
        user: typeof user.email === 'string' ? { email: user.email } : null,
        csrfToken: typeof d.csrfToken === 'string' ? d.csrfToken : '',
        ai: { available: ai.available === true, reason: typeof ai.reason === 'string' ? ai.reason : '', model: typeof ai.model === 'string' ? ai.model : undefined },
        usage:
          typeof usage.monthUsd === 'number' && typeof usage.calls === 'number' && typeof usage.budgetUsd === 'number'
            ? { monthUsd: usage.monthUsd, calls: usage.calls, budgetUsd: usage.budgetUsd }
            : null,
      })
    })
    .catch(() => set({ ...INITIAL, loaded: true, ai: { available: false, reason: 'AI status could not be loaded. Reload to try again.' } }))
    .finally(() => {
      inflight = null
    })
  return inflight
}

export const getAccount = () => state

export function useAccount(): Account {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      if (!state.loaded && !inflight) void refreshAccount()
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export async function signOut() {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': state.csrfToken } })
  } catch {
    /* offline: the session endpoint below decides what the page shows */
  } finally {
    await refreshAccount()
  }
}
