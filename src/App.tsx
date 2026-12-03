import { useCallback, useMemo, useRef, useState } from 'react'
import type { Tighten } from '../server/schema'
import { ApplicationsPanel } from './components/Applications'
import { CoverLetterPanel, CoverLetterPreview } from './components/CoverLetter'
import { Editor } from './components/Editor'
import { Enhancer } from './components/Enhancer'
import { HighlightLegend, HighlightPopover, type HighlightMode, type PopoverState } from './components/Highlights'
import { HistoryMenu } from './components/HistoryMenu'
import { PageFit, type PageMeasure, type TightenOutcome } from './components/PageFit'
import { removeLabel } from './components/ReviewPanel'
import { ResumePreview } from './components/ResumePreview'
import { VersionBar } from './components/VersionBar'
import { initialResume } from './data/resume'
import type { Resume } from './data/types'
import { buildMarks, isPresent, removeItem, type Mark, type Status } from './lib/highlights'
import { useClaude } from './lib/api'
import { ClaudeProgress, UsageBadge } from './components/ClaudeStatus'
import { applyTighten } from './lib/tighten'
import { useWorkspace, type Analysis, type SaveStatus } from './lib/workspace'

type Tab = 'edit' | 'enhance' | 'cover' | 'apps'

const SAVE_LABEL: Record<SaveStatus, string> = {
  loading: 'Loading…',
  saving: 'Saving…',
  saved: 'Saved to disk',
  error: 'Not saved to disk',
  offline: 'Saved in browser only',
}

const fileSafe = (s: string) => s.trim().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '')

export default function App() {
  const ws = useWorkspace()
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

  const showLetter = tab === 'cover' && active.cover.letter !== null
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

  const openPopover = (mark: Mark, el: HTMLElement) => {
    const wrap = stageInner.current
    if (!wrap) return
    const r = el.getBoundingClientRect()
    const w = wrap.getBoundingClientRect()
    const width = 300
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

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="toolbar">
          <div className="toolbar-row">
            <div className="brand">
              CV Enhancer
              <div
                className={`save-status save-${ws.saveStatus}`}
                title={
                  ws.saveStatus === 'saved'
                    ? 'Autosaved to data/workspace.json (daily backups in data/backups/)'
                    : ws.saveStatus === 'offline'
                      ? 'The local server is not reachable; changes are kept in this browser only.'
                      : ws.saveStatus === 'error'
                        ? 'Saving to data/workspace.json failed; changes are kept in this browser for now.'
                        : ''
                }
              >
                <i /> {SAVE_LABEL[ws.saveStatus]}
              </div>
            </div>
            <VersionBar
              versions={ws.versions}
              activeId={active.id}
              onSwitch={ws.switchVersion}
              onCreate={ws.createVersion}
              onRename={ws.renameVersion}
              onDelete={ws.deleteVersion}
            />
          </div>
          <div className="actions">
            <HistoryMenu past={ws.past} future={ws.future} onUndo={ws.undo} onRedo={ws.redo} onJump={ws.jump} />
            <span className="spacer" />
            <button onClick={() => fileInput.current?.click()} title="Import a CV from a JSON file">Import</button>
            <button onClick={exportJson} title="Download this CV version as JSON">Export</button>
            <button onClick={() => ws.update(initialResume, 'Reset to original CV')} title="Restore the original CV (undoable)">
              Reset
            </button>
            <button className="primary" onClick={exportPdf} title={`Export the ${showLetter ? 'cover letter' : 'CV'} as PDF`}>
              Export PDF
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
        <div className="tabs">
          <button className={tab === 'edit' ? 'active' : ''} onClick={() => setTab('edit')}>Edit</button>
          <button className={tab === 'enhance' ? 'active' : ''} onClick={() => setTab('enhance')}>✨ Enhance</button>
          <button className={tab === 'cover' ? 'active' : ''} onClick={() => setTab('cover')}>✉️ Letter</button>
          <button className={tab === 'apps' ? 'active' : ''} onClick={() => setTab('apps')}>📋 Applications</button>
        </div>
        {tab === 'edit' && <Editor key={active.id} resume={resume} update={ws.update} />}
        {tab === 'enhance' && (
          <Enhancer key={active.id} resume={resume} update={ws.update} analysis={active.analysis} setAnalysis={setAnalysis} />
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
        <div className="sidebar-footer">
          <UsageBadge />
        </div>
      </aside>

      <main className="stage" onClick={closePopover}>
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
                setHlMode(m)
                setPopover(null)
              }}
              counts={counts}
              cvChanged={analyzedResume !== null && analyzedResume !== JSON.stringify(resume)}
            />
          )}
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
          {popover && hasReview && (
            <HighlightPopover state={popover} resume={resume} onRemove={removeMarked} onKeep={keepMarked} onClose={closePopover} />
          )}
        </div>
      </main>
    </div>
  )
}
