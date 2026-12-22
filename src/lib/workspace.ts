import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { CoverLetter, Email, Enhancement, Interview } from '../../server/schema'
import { initialResume } from '../data/resume'
import { DEMO } from './demo'
import { apiUrlFor, MAIN_ID, storageKeyFor } from './workspaces'
import type { Resume } from '../data/types'
import { uid } from './rich'

export interface Fact {
  question: string
  answer: string
}

export interface Analysis {
  jobDescription: string
  result: Enhancement | null
  /** JSON of the CV and the job description the result was computed for (to detect stale results). */
  analyzedResume: string | null
  analyzedJob: string | null
  /** First score for this job description, kept across re-analyses to show progress. */
  baselineScore: number | null
  /** Latest quick re-score after edits. */
  rescore: { score: number; note: string; resume: string } | null
  /** Answers the candidate confirmed, sent with every analysis of this version. */
  facts: Fact[]
  /** Draft answers to the current result's questions, keyed by question text. */
  answers: Record<string, string>
  /** Suggestion text edited before applying, keyed by suggestion key. */
  edits: Record<string, string>
  /** Review highlight keys the user dismissed. */
  dismissed: string[]
}

export interface CoverState {
  tone: string
  notes: string
  letter: CoverLetter | null
}

export type AppStatus = 'draft' | 'applied' | 'interview' | 'offer' | 'rejected'

export interface Application {
  status: AppStatus
  company: string
  role: string
  url: string
  /** YYYY-MM-DD */
  appliedAt: string
  /** YYYY-MM-DD of the last follow-up sent; hides the follow-up reminder for a week. */
  followedUpAt: string
  notes: string
}

export type EmailKind = 'follow-up' | 'thank-you' | 'check-in'

export interface EmailDraft extends Email {
  notes: string
}

export interface CvVersion {
  id: string
  name: string
  resume: Resume
  analysis: Analysis
  cover: CoverState
  application: Application
  /** The Master CV as of this version's creation or last sync, for three-way "sync from Master". */
  syncBase: Resume | null
  interview: Interview | null
  emails: Partial<Record<EmailKind, EmailDraft>>
  createdAt: number
}

export type SaveStatus = 'loading' | 'saving' | 'saved' | 'error' | 'offline' | 'browser'

/** `resume` is the state before (past) or after (future) the labelled change. */
export interface Snapshot {
  resume: Resume
  label: string
  at: number
}

interface History {
  past: Snapshot[]
  future: Snapshot[]
  lastLabel: string
  lastAt: number
}

interface State {
  versions: CvVersion[]
  activeId: string
  history: Record<string, History>
}

type Action =
  | { type: 'update'; patch: Partial<Resume>; label: string; at: number }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'jump'; steps: number }
  | { type: 'analysis'; id: string; fn: (a: Analysis) => Analysis }
  | { type: 'cover'; id: string; fn: (c: CoverState) => CoverState }
  | { type: 'patchVersion'; id: string; fn: (v: CvVersion) => CvVersion }
  | { type: 'create'; name: string; at: number }
  | { type: 'rename'; id: string; name: string }
  | { type: 'delete'; id: string }
  | { type: 'switch'; id: string }
  | { type: 'application'; id: string; fn: (a: Application) => Application }
  | { type: 'load'; versions: CvVersion[]; activeId: string }

export const STORAGE_KEY = 'cv-enhancer:workspace'
const MAX_HISTORY = 100
/** Edits with the same label closer together than this become one history entry (one typing burst). */
const COALESCE_MS = 1200

const emptyHistory = (): History => ({ past: [], future: [], lastLabel: '', lastAt: 0 })
export const emptyAnalysis = (): Analysis => ({
  jobDescription: '',
  result: null,
  analyzedResume: null,
  analyzedJob: null,
  baselineScore: null,
  rescore: null,
  facts: [],
  answers: {},
  edits: {},
  dismissed: [],
})
export const emptyCover = (): CoverState => ({ tone: 'professional', notes: '', letter: null })
export const emptyApplication = (): Application => ({
  status: 'draft', company: '', role: '', url: '', appliedAt: '', followedUpAt: '', notes: '',
})

const FIELD_LABELS: Record<keyof Resume, string> = {
  name: 'name', title: 'headline', phone: 'phone', email: 'email', portfolioLabel: 'link',
  portfolioUrl: 'link', location: 'location', summary: 'summary', experience: 'experience',
  projects: 'projects', skills: 'skills', achievements: 'achievements', sections: 'sections', accent: 'accent color',
}

export const labelFor = (patch: Partial<Resume>) =>
  `Edited ${[...new Set(Object.keys(patch).map((k) => FIELD_LABELS[k as keyof Resume] ?? k))].join(', ')}`

function mapActive(state: State, fn: (v: CvVersion) => CvVersion): CvVersion[] {
  return mapById(state, state.activeId, fn)
}

function mapById(state: State, id: string, fn: (v: CvVersion) => CvVersion): CvVersion[] {
  return state.versions.map((v) => (v.id === id ? fn(v) : v))
}

function reducer(state: State, action: Action): State {
  const active = state.versions.find((v) => v.id === state.activeId)!
  const h = state.history[state.activeId] ?? emptyHistory()
  const withHistory = (history: History, resume: Resume): State => ({
    ...state,
    versions: mapActive(state, (v) => ({ ...v, resume })),
    history: { ...state.history, [state.activeId]: history },
  })

  switch (action.type) {
    case 'update': {
      const resume = { ...active.resume, ...action.patch }
      const coalesce = h.past.length > 0 && action.label === h.lastLabel && action.at - h.lastAt < COALESCE_MS
      const past = coalesce
        ? h.past
        : [...h.past, { resume: active.resume, label: action.label, at: action.at }].slice(-MAX_HISTORY)
      return withHistory({ past, future: [], lastLabel: action.label, lastAt: action.at }, resume)
    }
    case 'undo':
    case 'redo':
    case 'jump': {
      const steps = action.type === 'jump' ? action.steps : 1
      let { past, future } = h
      let resume = active.resume
      for (let i = 0; i < steps; i++) {
        if (action.type === 'redo') {
          const f = future[future.length - 1]
          if (!f) break
          future = future.slice(0, -1)
          past = [...past, { resume, label: f.label, at: f.at }]
          resume = f.resume
        } else {
          const p = past[past.length - 1]
          if (!p) break
          past = past.slice(0, -1)
          future = [...future, { resume, label: p.label, at: p.at }]
          resume = p.resume
        }
      }
      return withHistory({ past, future, lastLabel: '', lastAt: 0 }, resume)
    }
    case 'analysis':
      return { ...state, versions: mapById(state, action.id, (v) => ({ ...v, analysis: action.fn(v.analysis) })) }
    case 'cover':
      return { ...state, versions: mapById(state, action.id, (v) => ({ ...v, cover: action.fn(v.cover) })) }
    case 'patchVersion':
      return { ...state, versions: mapById(state, action.id, action.fn) }
    case 'create': {
      const version: CvVersion = {
        id: uid('ver'),
        name: action.name,
        resume: structuredClone(active.resume),
        analysis: emptyAnalysis(),
        cover: emptyCover(),
        application: emptyApplication(),
        // Copying the Master: remember it as the sync base. Copying a job version: inherit its base.
        syncBase: structuredClone(active.id === state.versions[0].id ? active.resume : active.syncBase),
        interview: null,
        emails: {},
        createdAt: action.at,
      }
      return { ...state, versions: [...state.versions, version], activeId: version.id }
    }
    case 'rename':
      return { ...state, versions: state.versions.map((v) => (v.id === action.id ? { ...v, name: action.name } : v)) }
    case 'delete': {
      if (action.id === state.versions[0].id) return state // the master version stays
      const versions = state.versions.filter((v) => v.id !== action.id)
      const { [action.id]: _removed, ...history } = state.history
      return { versions, history, activeId: state.activeId === action.id ? versions[0].id : state.activeId }
    }
    case 'switch':
      return state.versions.some((v) => v.id === action.id) ? { ...state, activeId: action.id } : state
    case 'application':
      return {
        ...state,
        versions: state.versions.map((v) => (v.id === action.id ? { ...v, application: action.fn(v.application) } : v)),
      }
    case 'load':
      return { versions: action.versions, activeId: action.activeId, history: {} }
  }
}

interface Persisted {
  versions: CvVersion[]
  activeId: string
  updatedAt?: number
}

/** Fills in fields added by later versions of the app; returns null if the data is unusable. */
function normalize(raw: unknown): Persisted | null {
  const p = raw as Partial<Persisted> | null
  if (!p || !Array.isArray(p.versions) || p.versions.length === 0) return null
  const versions = p.versions.map((v) => ({
    ...v,
    resume: { ...initialResume, ...v.resume },
    analysis: { ...emptyAnalysis(), ...v.analysis },
    cover: { ...emptyCover(), ...v.cover },
    application: { ...emptyApplication(), ...v.application },
    syncBase: v.syncBase ? { ...initialResume, ...v.syncBase } : null,
    interview: v.interview ?? null,
    emails: v.emails ?? {},
  }))
  const activeId = versions.some((v) => v.id === p.activeId) ? p.activeId! : versions[0].id
  return { versions, activeId, updatedAt: p.updatedAt ?? 0 }
}

function readLocal(id: string): Persisted | null {
  try {
    return normalize(JSON.parse(localStorage.getItem(storageKeyFor(id)) ?? 'null'))
  } catch {
    return null
  }
}

const masterVersion = (resume: Resume, analysis = emptyAnalysis()): CvVersion => ({
  id: 'master',
  name: 'Master CV',
  resume,
  analysis,
  cover: emptyCover(),
  application: emptyApplication(),
  syncBase: null,
  interview: null,
  emails: {},
  createdAt: 0,
})

/** The saved shape of a fresh workspace whose Master CV is `resume`. */
export const workspaceSeed = (resume: Resume): Persisted => ({ versions: [masterVersion(structuredClone(resume))], activeId: 'master' })

function load(id: string): State {
  const local = readLocal(id)
  if (local) return { versions: local.versions, activeId: local.activeId, history: {} }
  if (id !== MAIN_ID) return { versions: [masterVersion(initialResume)], activeId: 'master', history: {} }

  // First run of v2: carry over the v1 single-CV data if present.
  let resume = initialResume
  let analysis = emptyAnalysis()
  try {
    const oldResume = localStorage.getItem('cv-enhancer:resume')
    if (oldResume) resume = { ...initialResume, ...JSON.parse(oldResume) }
    const oldEnhancer = localStorage.getItem('cv-enhancer:enhancer')
    if (oldEnhancer) {
      const { jobDescription = '', result = null } = JSON.parse(oldEnhancer)
      analysis = { ...emptyAnalysis(), jobDescription, result }
    }
  } catch {
    /* ignore */
  }
  return { versions: [masterVersion(resume, analysis)], activeId: 'master', history: {} }
}

/** The last disk save started for each workspace, so a delete can wait for it and saves land in order. */
const inFlight = new Map<string, Promise<unknown>>()

/** Resolves once every disk save started for this workspace has finished (or failed). */
export const whenSaved = (id: string) => inFlight.get(id) ?? Promise.resolve()

function saveToDisk(id: string, data: Persisted) {
  const run = whenSaved(id).then(async () => {
    const res = await fetch(apiUrlFor(id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (!res.ok) throw new Error(`Save failed (${res.status})`)
  })
  const settled = run.catch(() => undefined)
  inFlight.set(id, settled)
  void settled.then(() => inFlight.get(id) === settled && inFlight.delete(id))
  return run
}

/**
 * Keeps the workspace in localStorage and on disk (data/workspace.json, or data/workspaces/<id>.json, via the dev server).
 * On startup the newer of the two wins; afterwards every change is saved to both.
 */
function usePersistence(id: string, state: State, dispatch: (a: Action) => void) {
  const [status, setStatus] = useState<SaveStatus>(DEMO ? 'browser' : 'loading')
  const diskReady = useRef(false)
  const initial = useRef({ versions: state.versions, activeId: state.activeId })
  const localUpdatedAt = useRef(readLocal(id)?.updatedAt ?? 0)
  const pending = useRef<Persisted | null>(null)

  // Switching tabs unmounts this workspace: write a change still waiting for its debounce instead of dropping it.
  useEffect(
    () => () => {
      if (pending.current) void saveToDisk(id, pending.current).catch(() => undefined)
      pending.current = null
    },
    [id],
  )

  useEffect(() => {
    if (DEMO) return // online demo: no server, the browser copy is the only copy
    let cancelled = false
    fetch(apiUrlFor(id))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(async ({ workspace }) => {
        if (cancelled) return
        const disk = normalize(workspace)
        diskReady.current = true
        if (disk && (disk.updatedAt ?? 0) >= localUpdatedAt.current) {
          dispatch({ type: 'load', versions: disk.versions, activeId: disk.activeId })
          setStatus('saved')
        } else {
          // Nothing on disk yet, or the browser copy is newer: write the browser copy to disk.
          setStatus('saving')
          await saveToDisk(id, { ...initial.current, updatedAt: localUpdatedAt.current || Date.now() })
          if (!cancelled) setStatus('saved')
        }
      })
      .catch(() => !cancelled && setStatus('offline'))
    return () => {
      cancelled = true
    }
  }, [dispatch, id])

  useEffect(() => {
    // Skip the initial state (also under React StrictMode's double effects) so it does not count as a change.
    if (state.versions === initial.current.versions && state.activeId === initial.current.activeId) return
    const data: Persisted = { versions: state.versions, activeId: state.activeId, updatedAt: Date.now() }
    let stored = true
    try {
      localStorage.setItem(storageKeyFor(id), JSON.stringify(data))
    } catch {
      stored = false // browser storage full: the disk copy (local app) still has it
    }
    if (!diskReady.current) {
      if (!stored) setStatus('error')
      return
    }
    setStatus('saving')
    pending.current = data
    const t = setTimeout(() => {
      pending.current = null
      saveToDisk(id, data).then(
        () => setStatus('saved'),
        () => setStatus('error'),
      )
    }, 600)
    return () => clearTimeout(t)
  }, [state.versions, state.activeId, id])

  return status
}

/** One workspace's versions and history. `id` is fixed for the hook's life: the app remounts per workspace tab. */
export function useWorkspace(id: string = MAIN_ID) {
  const [state, dispatch] = useReducer(reducer, id, load)
  const saveStatus = usePersistence(id, state, dispatch)

  const active = state.versions.find((v) => v.id === state.activeId)!
  const history = state.history[state.activeId] ?? emptyHistory()

  const actions = useMemo(
    () => ({
      update: (patch: Partial<Resume>, label = labelFor(patch)) =>
        dispatch({ type: 'update', patch, label, at: Date.now() }),
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      jump: (steps: number) => dispatch({ type: 'jump', steps }),
      setAnalysis: (id: string, fn: (a: Analysis) => Analysis) => dispatch({ type: 'analysis', id, fn }),
      setCover: (id: string, fn: (c: CoverState) => CoverState) => dispatch({ type: 'cover', id, fn }),
      patchVersion: (id: string, fn: (v: CvVersion) => CvVersion) => dispatch({ type: 'patchVersion', id, fn }),
      createVersion: (name: string) => dispatch({ type: 'create', name, at: Date.now() }),
      renameVersion: (id: string, name: string) => dispatch({ type: 'rename', id, name }),
      deleteVersion: (id: string) => dispatch({ type: 'delete', id }),
      switchVersion: (id: string) => dispatch({ type: 'switch', id }),
      setApplication: (id: string, fn: (a: Application) => Application) => dispatch({ type: 'application', id, fn }),
    }),
    [],
  )

  // Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z (or Ctrl+Y) outside text fields, where the browser's own undo applies.
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault()
        actions.undo()
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault()
        actions.redo()
      }
    },
    [actions],
  )
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onKey])

  return { versions: state.versions, active, past: history.past, future: history.future, saveStatus, ...actions }
}
