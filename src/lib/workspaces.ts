import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { initialResume } from '../data/resume'
import type { Resume } from '../data/types'
import { DEMO } from './demo'
import { uid } from './rich'
import { STORAGE_KEY, whenSaved, workspaceSeed } from './workspace'

/*
 * Workspace tabs: up to MAX_OPEN workspaces open as tabs, each with its own Master CV, job versions, analyses,
 * letters and applications. Closing a tab keeps the workspace saved; it can be reopened or deleted later.
 *
 * Storage: the list (names, which are open) is `cv-enhancer:workspaces` in the browser and data/workspaces/index.json
 * on disk. The main workspace keeps its original keys (`cv-enhancer:workspace`, data/workspace.json), so existing
 * data and the demo seed need no migration; others use `cv-enhancer:workspace:<id>` and data/workspaces/<id>.json.
 */

export const MAX_OPEN = 5
export const MAIN_ID = 'main'
const INDEX_KEY = 'cv-enhancer:workspaces'

export interface WorkspaceMeta {
  id: string
  name: string
  createdAt: number
}

export interface WorkspaceIndex {
  list: WorkspaceMeta[]
  open: string[]
  activeId: string
  updatedAt: number
}

export const storageKeyFor = (id: string) => (id === MAIN_ID ? STORAGE_KEY : `${STORAGE_KEY}:${id}`)
export const apiUrlFor = (id: string) => (id === MAIN_ID ? '/api/workspace' : `/api/workspace?id=${encodeURIComponent(id)}`)

const defaultIndex = (): WorkspaceIndex => ({
  list: [{ id: MAIN_ID, name: 'Main', createdAt: 0 }],
  open: [MAIN_ID],
  activeId: MAIN_ID,
  updatedAt: 0,
})

/** Repairs anything inconsistent (unknown open ids, too many open, a missing main) instead of failing. */
function normalizeIndex(raw: unknown): WorkspaceIndex | null {
  const r = raw as Partial<WorkspaceIndex> | null
  if (!r || !Array.isArray(r.list)) return null
  const list = r.list.filter(
    (w): w is WorkspaceMeta => !!w && typeof w.id === 'string' && (w.id === MAIN_ID || /^ws-[a-z0-9-]{1,40}$/.test(w.id)) && typeof w.name === 'string',
  )
  if (!list.some((w) => w.id === MAIN_ID)) list.unshift(defaultIndex().list[0])
  const known = new Set(list.map((w) => w.id))
  let open = [...new Set((Array.isArray(r.open) ? r.open : []).filter((id) => known.has(id)))].slice(0, MAX_OPEN)
  if (open.length === 0) open = [MAIN_ID]
  const activeId = r.activeId && open.includes(r.activeId) ? r.activeId : open[0]
  return { list, open, activeId, updatedAt: Number(r.updatedAt) || 0 }
}

function readIndex(): WorkspaceIndex {
  try {
    return normalizeIndex(JSON.parse(localStorage.getItem(INDEX_KEY) ?? 'null')) ?? defaultIndex()
  } catch {
    return defaultIndex()
  }
}

/** The Master CV of a saved workspace, read from this browser's copy. */
function masterOf(id: string): Resume | null {
  try {
    const data = JSON.parse(localStorage.getItem(storageKeyFor(id)) ?? 'null')
    const resume = data?.versions?.[0]?.resume
    return resume ? { ...initialResume, ...resume } : null
  } catch {
    return null
  }
}

/** A free name: "Workspace 2", "Workspace 3", … */
function nextName(list: WorkspaceMeta[]) {
  const names = new Set(list.map((w) => w.name))
  for (let n = 2; ; n++) if (!names.has(`Workspace ${n}`)) return `Workspace ${n}`
}

export type NewFrom = 'master' | 'sample'

export function useWorkspaces() {
  const [index, setIndex] = useState<WorkspaceIndex>(readIndex)
  const diskReady = useRef(false)
  const first = useRef(index)
  /** The latest list, read by actions and async callbacks (state may lag a render behind). */
  const current = useRef(index)
  current.current = index
  /** A list adopted from another window: already saved there, so not written back (that would ping-pong). */
  const external = useRef<WorkspaceIndex | null>(null)
  /** Set by create(): the new tab opens with its name selected for renaming. */
  const [renaming, setRenaming] = useState<string | null>(null)

  // Local app: the list on disk wins if it is newer (e.g. this browser's storage was cleared).
  useEffect(() => {
    if (DEMO) return
    let cancelled = false
    fetch('/api/workspaces')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(({ index: disk }) => {
        if (cancelled) return
        diskReady.current = true
        const d = normalizeIndex(disk)
        // Compare with the list as it is now, not as it was at startup: tabs opened meanwhile must not be lost.
        const now = current.current
        if (d && d.updatedAt > now.updatedAt) {
          current.current = d
          setIndex(d)
        } else if (now.updatedAt > 0) void putIndex(now)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Another window of the app changed the list: take it over, but stay on this window's tab if it is still open.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== INDEX_KEY || !e.newValue) return
      let other: WorkspaceIndex | null = null
      try {
        other = normalizeIndex(JSON.parse(e.newValue))
      } catch {
        return
      }
      if (!other) return
      const mine = current.current.activeId
      const merged = { ...other, activeId: other.open.includes(mine) ? mine : other.activeId }
      external.current = merged
      current.current = merged
      setIndex(merged)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    if (index === first.current || index === external.current) return
    try {
      localStorage.setItem(INDEX_KEY, JSON.stringify(index))
    } catch {
      /* full: the tabs still work for this session */
    }
    if (!diskReady.current) return
    const t = setTimeout(() => void putIndex(index), 400)
    return () => clearTimeout(t)
  }, [index])

  // Actions read the latest list from a ref and commit once: their side effects (storage, disk) must not run twice
  // the way a state updater can under StrictMode.
  const change = useCallback((fn: (i: WorkspaceIndex) => WorkspaceIndex) => {
    const i = current.current
    const next = fn(i)
    if (next === i) return
    current.current = { ...next, updatedAt: Date.now() }
    setIndex(current.current)
  }, [])

  const actions = useMemo(
    () => ({
      switchTo: (id: string) => change((i) => (i.open.includes(id) && i.activeId !== id ? { ...i, activeId: id } : i)),

      create: (from: NewFrom) =>
        change((i) => {
          if (i.open.length >= MAX_OPEN) return i
          const id = uid('ws').toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40)
          const resume = from === 'master' ? (masterOf(i.activeId) ?? initialResume) : initialResume
          try {
            localStorage.setItem(storageKeyFor(id), JSON.stringify({ ...workspaceSeed(resume), updatedAt: Date.now() }))
          } catch {
            return i // no room to save it: don't open a tab that would lose its work
          }
          setRenaming(id)
          const meta = { id, name: nextName(i.list), createdAt: Date.now() }
          return { ...i, list: [...i.list, meta], open: [...i.open, id], activeId: id }
        }),

      close: (id: string) =>
        change((i) => {
          if (!i.open.includes(id) || i.open.length === 1) return i
          const at = i.open.indexOf(id)
          const open = i.open.filter((o) => o !== id)
          return { ...i, open, activeId: i.activeId === id ? open[Math.max(0, at - 1)] : i.activeId }
        }),

      reopen: (id: string) =>
        change((i) => {
          if (i.open.includes(id)) return { ...i, activeId: id }
          if (i.open.length >= MAX_OPEN || !i.list.some((w) => w.id === id)) return i
          return { ...i, open: [...i.open, id], activeId: id }
        }),

      rename: (id: string, name: string) =>
        change((i) => {
          const n = name.trim().slice(0, 60)
          if (!n || i.list.find((w) => w.id === id)?.name === n) return i
          return { ...i, list: i.list.map((w) => (w.id === id ? { ...w, name: n } : w)) }
        }),

      /** Closed workspaces only; the main workspace stays. The disk copy moves to data/backups/. */
      remove: (id: string) =>
        change((i) => {
          if (id === MAIN_ID || i.open.includes(id)) return i
          try {
            localStorage.removeItem(storageKeyFor(id))
          } catch {
            /* ignore */
          }
          // Wait for a save still on its way, or it would land after the delete and bring the file back.
          if (!DEMO) void whenSaved(id).then(() => fetch(apiUrlFor(id), { method: 'DELETE' })).catch(() => {})
          return { ...i, list: i.list.filter((w) => w.id !== id) }
        }),
    }),
    [change],
  )

  const byId = (id: string) => index.list.find((w) => w.id === id)!
  return {
    open: index.open.map(byId),
    closed: index.list.filter((w) => !index.open.includes(w.id)),
    activeId: index.activeId,
    active: byId(index.activeId),
    renaming,
    doneRenaming: () => setRenaming(null),
    ...actions,
  }
}

async function putIndex(index: WorkspaceIndex) {
  await fetch('/api/workspaces', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(index),
  }).catch(() => {})
}
