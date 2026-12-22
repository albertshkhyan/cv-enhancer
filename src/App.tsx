import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import type { Tighten } from '../server/schema'
import { ApplicationsPanel } from './components/Applications'
import { CoverLetterPanel, CoverLetterPreview } from './components/CoverLetter'
import { Editor } from './components/Editor'
import { Enhancer, type ClaudeKind, type RingWow } from './components/Enhancer'
import { HighlightLegend, HighlightPopover, type HighlightMode, type PopoverState } from './components/Highlights'
import { HistoryMenu } from './components/HistoryMenu'
import { MoreMenu } from './components/MoreMenu'
import { PageFit, type PageMeasure, type TightenOutcome } from './components/PageFit'
import { removeLabel } from './components/ReviewPanel'
import { ResumePreview } from './components/ResumePreview'
import { AppsIcon, BrandMark, EditIcon, EnhanceIcon, ExportIcon, LetterIcon, PageIcon } from './components/UiIcons'
import { VersionBar, type VersionBarHandle } from './components/VersionBar'
import { initialResume } from './data/resume'
import type { Resume } from './data/types'
import { buildMarks, isPresent, removeItem, type Mark, type Status } from './lib/highlights'
import { useClaude } from './lib/api'
import { ClaudeProgress, UsageBadge } from './components/ClaudeStatus'
import { applyTighten } from './lib/tighten'
import { useWorkspace, type Analysis, type SaveStatus } from './lib/workspace'
import { A, parkLine, playInk, reducedMotion, RING_ONLY, unparkLine, type InkRun } from './lib/wow'

type Tab = 'edit' | 'enhance' | 'cover' | 'apps'
type View = 'panel' | 'preview'

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'edit', label: 'Edit', icon: <EditIcon /> },
  { id: 'enhance', label: 'Enhance', icon: <EnhanceIcon /> },
  { id: 'cover', label: 'Letter', icon: <LetterIcon /> },
  { id: 'apps', label: 'Applications', icon: <AppsIcon /> },
]

/** Below 1000 px the panel and the page are two views; the page is scaled to the stage width there. */
const NARROW = '(max-width: 999px)'

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatches(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return matches
}

interface Landing {
  id: number
  kind: ClaudeKind
  from: number
  versionId: string
}

/**
 * Scales the A4 page to fit the stage below 1000 px. It sets --fit on the .page-frame wrapper and sizes the
 * frame to the scaled page, so the page keeps its A4 layout (and its own measuring) and only its transform changes.
 */
function usePageFit(stage: RefObject<HTMLElement | null>, frame: RefObject<HTMLDivElement | null>, pageKey: unknown) {
  useLayoutEffect(() => {
    const st = stage.current
    const fr = frame.current
    if (!st || !fr) return
    const mq = window.matchMedia(NARROW)
    const fit = () => {
      const page = fr.firstElementChild as HTMLElement | null
      if (!page) return
      if (!mq.matches) {
        fr.style.removeProperty('--fit')
        fr.style.width = ''
        fr.style.height = ''
        return
      }
      const cs = getComputedStyle(st)
      const avail = st.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      if (avail <= 0) return // stage hidden (panel view): keep the last fit
      const s = Math.min(1, avail / page.offsetWidth)
      fr.style.setProperty('--fit', String(s))
      fr.style.width = `${page.offsetWidth * s}px`
      fr.style.height = `${page.offsetHeight * s}px`
    }
    const ro = new ResizeObserver(fit)
    ro.observe(st)
    if (fr.firstElementChild) ro.observe(fr.firstElementChild)
    mq.addEventListener('change', fit)
    fit()
    return () => {
      ro.disconnect()
      mq.removeEventListener('change', fit)
    }
  }, [stage, frame, pageKey])
}

const SAVE_LABEL: Record<SaveStatus, string> = {
  loading: 'Loading…',
  saving: 'Saving…',
  saved: 'Saved to disk',
  error: 'Not saved to disk',
  offline: 'Saved in browser only',
  browser: 'Saved in this browser',
}

const fileSafe = (s: string) => s.trim().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '')

export default function App({ workspaceId }: { workspaceId: string }) {
  const ws = useWorkspace(workspaceId)
  const { active } = ws
  const resume = active.resume
  const [tab, setTabState] = useState<Tab>(() => {
    const h = location.hash.slice(1)
    return h === 'enhance' || h === 'cover' || h === 'apps' ? h : 'edit'
  })
  const setTab = (t: Tab) => {
    setTabState(t)
    history.replaceState(null, '', t === 'edit' ? location.pathname : `#${t}`)
  }
  const fileInput = useRef<HTMLInputElement>(null)
  // Below 1000 px: which view shows (the panel or the page). Tapping a tab always returns to the panel.
  const [view, setView] = useState<View>('panel')
  const stageRef = useRef<HTMLElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const versionBar = useRef<VersionBarHandle>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})
  const openTab = (t: Tab) => {
    setTab(t)
    setView('panel')
  }
  // Tabs: roving tabindex; Left/Right/Home/End move and select.
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = TABS.findIndex((t) => t.id === tab)
    const next =
      e.key === 'ArrowRight' ? (i + 1) % TABS.length
      : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? TABS.length - 1
      : -1
    if (next < 0) return
    e.preventDefault()
    openTab(TABS[next].id)
    tabRefs.current[TABS[next].id]?.focus()
  }

  const showLetter = tab === 'cover' && active.cover.letter !== null
  usePageFit(stageRef, frameRef, showLetter)
  // Bound to the version open now, so a result that arrives after switching versions lands in the right one.
  const setAnalysis = (fn: (a: Analysis) => Analysis) => ws.setAnalysis(active.id, fn)

  // ---- Review highlights on the CV preview ----
  const [hlMode, setHlMode] = useState<HighlightMode>('all')
  const [popover, setPopover] = useState<PopoverState | null>(null)
  const stageInner = useRef<HTMLDivElement>(null)
  const { result, dismissed, analyzedResume } = active.analysis
  const hasReview = !showLetter && !!result?.review?.length
  const marks = useMemo(
    () => buildMarks(result, dismissed, hlMode === 'issues'),
    [result, dismissed, hlMode],
  )
  const counts = useMemo(() => {
    const c: Record<Status, number> = { strong: 0, optional: 0, remove: 0 }
    for (const m of marks.map.values()) if (isPresent(resume, m)) c[m.status]++
    return c
  }, [marks, resume])
  const closePopover = useCallback(() => setPopover(null), [])

  // ---- "Analysis lands" (src/lib/wow.ts): stale marks + parked line while Claude works, then the ink sweep ----
  const narrow = useMedia(NARROW)
  const [busy, setBusy] = useState<ClaudeKind | null>(null)
  const [landing, setLanding] = useState<Landing | null>(null)
  const [ringWow, setRingWow] = useState<RingWow | null>(null)
  const [pendingSweep, setPendingSweep] = useState(false)
  const inkRun = useRef<InkRun | null>(null)
  const wowParts = () => {
    const host = stageInner.current
    const stage = stageRef.current
    const page = host?.querySelector<HTMLElement>('.page-frame > .cv-page:not(.letter-page)') ?? null
    return host && stage ? { host, stage, page } : null
  }
  /** Stop any ink in progress (jump to its end) and drop waiting or stale states. */
  const settleInk = () => {
    inkRun.current?.finish()
    inkRun.current = null
    const p = wowParts()
    p?.host.classList.remove('is-pending', 'is-stale')
    setPendingSweep(false)
  }
  const onLanded = (l: { kind: ClaudeKind; from: number }) => {
    setLanding({ ...l, id: performance.now(), versionId: active.id })
    setBusy(null)
  }

  // The result renders in this commit; ink before paint so the first frame holds.
  useLayoutEffect(() => {
    if (!landing || landing.versionId !== active.id) return
    const p = wowParts()
    if (!p) return
    inkRun.current?.finish()
    inkRun.current = null
    p.host.classList.remove('is-stale', 'is-pending')
    setPendingSweep(false)
    let ring = RING_ONLY
    // Re-score, highlights Off or no review items: ring only (a sweep that inks nothing would be decoration).
    if (landing.kind === 'analyze' && p.page?.querySelector('.hl')) {
      if (p.page.offsetParent !== null || reducedMotion()) {
        const run = playInk(p.host, p.page, p.stage)
        inkRun.current = run
        if (run.sweepOn) ring = { start: A, D: run.D }
      } else {
        // The page is out of view (panel view below 1000 px): the sweep waits for Preview.
        unparkLine(p.host)
        p.host.classList.add('is-pending')
        setPendingSweep(true)
      }
    } else unparkLine(p.host)
    setRingWow({ id: landing.id, from: landing.from, ...ring, first: landing.kind === 'analyze' && landing.from === 0, at: performance.now() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landing?.id])

  // While Claude works: the old marks go quiet and the line parks at the top of the page body, breathing.
  useLayoutEffect(() => {
    const p = wowParts()
    if (!p) return
    if (busy === 'analyze') {
      settleInk()
      if (result?.review?.length && !showLetter) p.host.classList.add('is-stale')
      if (p.page && hlMode !== 'off' && p.page.offsetParent !== null) parkLine(p.host, p.page, p.stage)
    } else if (busy === null) {
      p.host.classList.remove('is-stale')
      unparkLine(p.host)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy])

  // The sweep plays once, 120 ms after the Preview view has settled (its entry takes 200 ms).
  useEffect(() => {
    if (!pendingSweep || (narrow && view !== 'preview')) return
    const t = window.setTimeout(() => {
      const p = wowParts()
      setPendingSweep(false)
      if (p?.page && p.page.offsetParent !== null && p.page.querySelector('.hl')) inkRun.current = playInk(p.host, p.page, p.stage)
      else p?.host.classList.remove('is-pending')
    }, 320)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSweep, view, narrow])

  // DEV ONLY: ?wowdemo replays the landing on the current data (frame captures, recordings). Not in production builds.
  const demoApi = useRef({ setBusy, land: (kind: ClaudeKind, from: number) => onLanded({ kind, from }) })
  demoApi.current = { setBusy, land: (kind: ClaudeKind, from: number) => onLanded({ kind, from }) }
  useEffect(() => {
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('wowdemo'))
      import('./lib/wowDemo').then((m) => m.install(() => demoApi.current))
  }, [])

  // Switching versions: nothing carries over.
  useEffect(() => {
    settleInk()
    unparkLine(stageInner.current!)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active.id])

  const openPopover = (mark: Mark, el: HTMLElement) => {
    const wrap = stageInner.current
    if (!wrap) return
    const r = el.getBoundingClientRect()
    const w = wrap.getBoundingClientRect()
    const width = Math.min(300, w.width)
    setPopover({
      mark,
      top: r.bottom - w.top + 6,
      left: Math.max(0, Math.min(r.left - w.left, w.width - width)),
    })
  }
  const removeMarked = (m: Mark) => {
    ws.update(removeItem(resume, m), removeLabel(resume, m))
    setPopover(null)
  }
  // ---- One-page check ----
  const [measure, setMeasure] = useState<PageMeasure | null>(null)
  const tightenCall = useClaude()
  const [tightenOutcome, setTightenOutcome] = useState<TightenOutcome | null>(null)
  const onMeasure = useCallback(
    (m: PageMeasure) => setMeasure((prev) => (prev?.pages === m.pages && prev.overflowLines === m.overflowLines ? prev : m)),
    [],
  )
  const tighten = async () => {
    if (!measure) return
    setTightenOutcome(null)
    const base = resume
    const data = await tightenCall.run<Tighten>('/api/tighten', {
      resume: base,
      overflowLines: measure.overflowLines,
      review: active.analysis.result?.review ?? [],
      jobDescription: active.analysis.jobDescription,
    })
    if (!data) return
    const { resume: next, applied } = applyTighten(base, data.changes)
    if (applied) ws.update(next, `Tightened to fit one page (${applied} changes)`)
    setTightenOutcome({ note: data.note, applied })
  }

  const keepMarked = (m: Mark) => {
    ws.setAnalysis(active.id, (a) => ({ ...a, dismissed: [...a.dismissed, m.key] }))
    setPopover(null)
  }

  const exportPdf = () => {
    const prev = document.title
    const isMaster = active.id === ws.versions[0].id
    // The browser uses the document title as the default PDF file name.
    document.title = [fileSafe(resume.name), showLetter ? 'Cover_Letter' : 'Resume', isMaster ? '' : fileSafe(active.name)]
      .filter(Boolean)
      .join('_')
    window.print()
    document.title = prev
  }

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(resume, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${fileSafe(active.name) || 'resume'}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const importJson = async (file: File) => {
    try {
      ws.update({ ...initialResume, ...(JSON.parse(await file.text()) as Partial<Resume>) }, `Imported ${file.name}`)
    } catch {
      console.error('Invalid resume JSON')
    }
  }

  const current = TABS.find((t) => t.id === tab)!

  return (
    <div className="app" data-view={view}>
      <aside className="sidebar">
        <div className="toolbar">
          <div className="toolbar-row">
            <div className="brand">
              <BrandMark />
              <div className="brand-text">
                <span className="brand-name">
                  CV <em>Enhancer</em>
                </span>
                <div
                  className={`save-status save-${ws.saveStatus}`}
                  title={
                    ws.saveStatus === 'saved'
                      ? 'Autosaved to data/workspace.json (daily backups in data/backups/)'
                      : ws.saveStatus === 'offline'
                        ? 'The local server is not reachable; changes are kept in this browser only.'
                        : ws.saveStatus === 'error'
                          ? 'Saving to data/workspace.json failed; changes are kept in this browser for now.'
                          : ws.saveStatus === 'browser'
                            ? 'Online demo: your changes stay in this browser and are not sent anywhere.'
                            : ''
                  }
                >
                  <i aria-hidden="true" /> {SAVE_LABEL[ws.saveStatus]}
                </div>
              </div>
            </div>
            <VersionBar
              ref={versionBar}
              versions={ws.versions}
              activeId={active.id}
              onSwitch={ws.switchVersion}
              onCreate={ws.createVersion}
              onRename={ws.renameVersion}
              onDelete={ws.deleteVersion}
            />
          </div>
          <div className="actions">
            <HistoryMenu
              past={ws.past}
              future={ws.future}
              onUndo={ws.undo}
              onRedo={ws.redo}
              onJump={ws.jump}
              open={historyOpen}
              onOpenChange={setHistoryOpen}
              returnFocus={() => moreButton.current?.focus()}
            />
            <span className="spacer" />
            <button onClick={() => fileInput.current?.click()} title="Import a CV from a JSON file">Import</button>
            <button onClick={exportJson} title="Download this CV version as JSON">Export</button>
            <button onClick={() => ws.update(initialResume, 'Reset to original CV')} title="Restore the original CV (undoable)">
              Reset
            </button>
            <MoreMenu
              buttonRef={moreButton}
              items={[
                { label: 'Undo', disabled: !ws.past.length, run: ws.undo },
                { label: 'Redo', disabled: !ws.future.length, run: ws.redo },
                {
                  label: `History${ws.past.length ? ` (${ws.past.length})` : ''}…`,
                  disabled: !ws.past.length && !ws.future.length,
                  run: () => setHistoryOpen(true),
                  keepFocus: true,
                },
                'sep',
                { label: 'New version…', run: () => versionBar.current?.startNew(), keepFocus: true },
                { label: 'Rename version…', run: () => versionBar.current?.startRename(), keepFocus: true },
                ...(active.id !== ws.versions[0].id
                  ? [{ label: 'Delete version…', run: () => versionBar.current?.startDelete(), keepFocus: true }]
                  : []),
                'sep',
                { label: 'Import JSON…', run: () => fileInput.current?.click() },
                { label: 'Export JSON', run: exportJson },
                { label: 'Reset to original CV', run: () => ws.update(initialResume, 'Reset to original CV') },
              ]}
            />
            <button
              className="primary"
              onClick={exportPdf}
              title={`Export the ${showLetter ? 'cover letter' : 'CV'} as PDF`}
            >
              <ExportIcon /> <span>Export PDF</span>
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) importJson(f)
              e.target.value = ''
            }}
          />
        </div>
        <div className="tabbar">
          <div className="tabs" role="tablist" aria-label="Panels">
            {TABS.map((t) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el
                }}
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls="tabpanel"
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => openTab(t.id)}
                onKeyDown={onTabKey}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
          <div className="view-switch" role="group" aria-label="Show">
            <button aria-pressed={view === 'panel'} onClick={() => setView('panel')}>
              {current.icon}
              <span>{current.label}</span>
            </button>
            <button aria-pressed={view === 'preview'} onClick={() => setView('preview')}>
              <PageIcon />
              <span>Preview</span>
              {pendingSweep && (
                <>
                  <i className="pending-dot" aria-hidden="true" />
                  <span className="sr-only"> (new review highlights)</span>
                </>
              )}
            </button>
          </div>
        </div>
        <div className="tabpanel" role="tabpanel" id="tabpanel" aria-labelledby={`tab-${tab}`} key={tab}>
          {tab === 'edit' && <Editor key={active.id} resume={resume} update={ws.update} />}
          {tab === 'enhance' && (
            <Enhancer
              key={active.id}
              resume={resume}
              update={ws.update}
              analysis={active.analysis}
              setAnalysis={setAnalysis}
              onBusy={setBusy}
              onLanded={onLanded}
              busy={busy}
              ringWow={ringWow}
            />
          )}
          {tab === 'cover' && (
            <CoverLetterPanel
              key={active.id}
              resume={resume}
              analysis={active.analysis}
              setAnalysis={setAnalysis}
              cover={active.cover}
              setCover={(fn) => ws.setCover(active.id, fn)}
            />
          )}
          {tab === 'apps' && (
            <ApplicationsPanel
              versions={ws.versions}
              active={active}
              setApplication={ws.setApplication}
              switchVersion={ws.switchVersion}
              patchVersion={ws.patchVersion}
              updateResume={(next, label) => ws.update(next, label)}
            />
          )}
        </div>
        <div className="sidebar-footer">
          <UsageBadge />
        </div>
      </aside>

      <main className="stage" ref={stageRef} onClick={closePopover} aria-label="Preview">
        <div className="stage-inner" ref={stageInner}>
          {!showLetter && (
            <PageFit
              measure={measure}
              loading={tightenCall.busy}
              outcome={tightenOutcome}
              error={tightenCall.error}
              onTighten={tighten}
              progress={<ClaudeProgress progress={tightenCall.progress} onCancel={tightenCall.cancel} />}
            />
          )}
          {hasReview && (
            <HighlightLegend
              mode={hlMode}
              setMode={(m) => {
                settleInk()
                setHlMode(m)
                setPopover(null)
              }}
              counts={counts}
              cvChanged={analyzedResume !== null && analyzedResume !== JSON.stringify(resume)}
            />
          )}
          <div className="page-frame" ref={frameRef}>
            {showLetter ? (
              <CoverLetterPreview resume={resume} letter={active.cover.letter!} />
            ) : (
              <ResumePreview
                resume={resume}
                marks={hasReview && hlMode !== 'off' ? marks.lookup : undefined}
                onMarkClick={openPopover}
                onMeasure={onMeasure}
              />
            )}
          </div>
          {popover && hasReview && (
            <HighlightPopover state={popover} resume={resume} onRemove={removeMarked} onKeep={keepMarked} onClose={closePopover} />
          )}
        </div>
      </main>
    </div>
  )
}
