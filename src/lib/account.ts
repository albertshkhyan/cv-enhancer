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

/** Fetches the session again (after sign-in, a 401, or an AI call that changed the month's usage). */
export function refreshAccount(): Promise<void> {
  if (!DEMO) return Promise.resolve()
  inflight ??= fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((d) =>
      set({
        loaded: true,
        signIn: !!d.signIn,
        user: d.user && typeof d.user.email === 'string' ? { email: d.user.email } : null,
        csrfToken: typeof d.csrfToken === 'string' ? d.csrfToken : '',
        ai: { available: !!d.ai?.available, reason: String(d.ai?.reason ?? ''), model: d.ai?.model },
        usage: d.usage ?? null,
      }),
    )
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
  } finally {
    await refreshAccount()
  }
}
