import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Enhancement, Score } from '../../server/schema'
import type { Resume } from '../data/types'
import { useClaude } from '../lib/api'
import { CallCost, ClaudeProgress, PRIVACY_NOTE } from './ClaudeStatus'
import { DEMO } from '../lib/demo'
import { Rich } from '../lib/rich'
import { applyAll, buildSuggestions, type Section, type Suggestion } from '../lib/suggestions'
import type { Analysis, Fact } from '../lib/workspace'
import { ReviewPanel } from './ReviewPanel'
import { devHooks, level, reducedMotion, ringAt, ringEnd } from '../lib/wow'

type Update = (patch: Partial<Resume>, label?: string) => void

export type ClaudeKind = 'analyze' | 'score'

/** The score ring's part of "analysis lands": count from the score shown before, riding the page sweep. */
export interface RingWow {
  id: number
  from: number
  /** ms after the landing commit when the count starts, and how long it rides (the sweep's D, or 620 ring-only). */
  start: number
  D: number
  /** First analysis: the score card enters too. */
  first: boolean
  /** performance.now() at the landing: a ring mounted later (tab opened afterwards) shows the final state. */
  at: number
}

interface Props {
  resume: Resume
  update: Update
  analysis: Analysis
  setAnalysis: (fn: (a: Analysis) => Analysis) => void
  /** A Claude call starts (kind) or ends without a result (null). */
  onBusy?: (kind: ClaudeKind | null) => void
  /** A result was stored; `from` is the score shown before it (0 if none). */
  onLanded?: (l: { kind: ClaudeKind; from: number }) => void
  /** App's view of a call in flight (also set by the dev replay), so the ring breathes. */
  busy?: ClaudeKind | null
  ringWow?: RingWow | null
}

const SECTION_TITLES: Record<Section, string> = {
  headline: 'Headline',
  summary: 'Summary',
  bullet: 'Experience bullets',
  project: 'Projects',
  achievement: 'Key achievements',
  skillsOrder: 'Skills order',
  skillAdd: 'Skills to add',
}
const SECTION_ORDER: Section[] = ['headline', 'summary', 'bullet', 'project', 'achievement', 'skillsOrder', 'skillAdd']

export function JobDescriptionField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span>Job description (shared by Enhance and Cover letter)</span>
      <textarea rows={8} value={value} placeholder="Paste the job posting here…" onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

export function Enhancer({ resume, update, analysis, setAnalysis, onBusy, onLanded, busy, ringWow }: Props) {
  const claude = useClaude()
  const agent = 'Claude'
  const [kind, setKind] = useState<'analyze' | 'score'>('analyze')
  const loading = claude.busy ? kind : null
  const error = claude.error
  const { jobDescription, result, facts, answers, edits } = analysis

  const resumeJson = JSON.stringify(resume)
  const analyzedBase = useMemo<Resume>(
    () => (analysis.analyzedResume ? JSON.parse(analysis.analyzedResume) : resume),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [analysis.analyzedResume, result],
  )
  const suggestions = useMemo(() => (result ? buildSuggestions(result, analyzedBase) : []), [result, analyzedBase])
  const textFor = (s: Suggestion) => edits[s.key] ?? s.text
  const pending = suggestions.filter((s) => !s.isApplied(resume, textFor(s)))

  const analyze = async (withFacts: Fact[]) => {
    setKind('analyze')
    const shown = result ? Math.round(scoreNow) : 0
    onBusy?.('analyze')
    const data = await claude.run<Enhancement>('/api/enhance', { resume, jobDescription, facts: withFacts })
    if (!data) return onBusy?.(null)
    setAnalysis((a) => ({
      ...a,
      result: data,
      facts: withFacts,
      answers: {},
      edits: {},
      dismissed: [],
      rescore: null,
      analyzedResume: resumeJson,
      analyzedJob: jobDescription,
      baselineScore: a.analyzedJob === jobDescription && a.baselineScore != null ? a.baselineScore : data.matchScore,
    }))
    onLanded?.({ kind: 'analyze', from: shown })
  }

  const rescore = async () => {
    setKind('score')
    const shown = Math.round(scoreNow)
    onBusy?.('score')
    const data = await claude.run<Score>('/api/score', { resume, jobDescription })
    if (!data) return onBusy?.(null)
    setAnalysis((a) => ({ ...a, rescore: { score: data.matchScore, note: data.note, resume: resumeJson } }))
    onLanded?.({ kind: 'score', from: shown })
  }

  const answeredFacts = (result?.questions ?? [])
    .filter((q) => answers[q.question]?.trim())
    .map((q) => ({ question: q.question, answer: answers[q.question].trim() }))

  const applyOne = (s: Suggestion) => {
    const label = s.section === 'skillAdd' ? `Added skill: ${s.text}` : `Applied ${SECTION_TITLES[s.section].toLowerCase()}${s.where ? ` (${s.where})` : ''}`
    update(s.apply(resume, textFor(s)), label)
  }

  const applyEverything = () => {
    const { resume: next, count } = applyAll(suggestions, resume, textFor)
    if (count) update(next, `Applied all suggestions (${count})`)
  }

  const scoreNow = analysis.rescore?.score ?? result?.matchScore ?? 0
  const scoredFor = analysis.rescore?.resume ?? analysis.analyzedResume
  const cvChanged = !!result && !!scoredFor && scoredFor !== resumeJson
  const jobChanged = !!result && analysis.analyzedJob !== null && analysis.analyzedJob !== jobDescription
  const delta = analysis.baselineScore != null ? Math.round(scoreNow) - Math.round(analysis.baselineScore) : 0

  return (
    <div className="editor enhancer">
      <JobDescriptionField value={jobDescription} onChange={(v) => setAnalysis((a) => ({ ...a, jobDescription: v }))} />
      <button className="enhance-btn" onClick={() => analyze(facts)} disabled={!!loading || !jobDescription.trim()}>
        {loading === 'analyze' ? `Analyzing with ${agent}…` : result ? 'Re-analyze' : `Enhance with ${agent}`}
      </button>
      {!jobDescription.trim() && !result && <p className="hint empty-hint">Paste a job posting to start.</p>}
      {DEMO && <p className="hint privacy-hint">{PRIVACY_NOTE}</p>}
      <ClaudeProgress progress={claude.progress} onCancel={claude.cancel} />
      {!claude.busy && <CallCost meta={claude.meta} />}
      {facts.length > 0 && (
        <p className="hint" style={{ marginTop: 6 }}>Uses {facts.length} of your answers (see below).</p>
      )}
      {error && <div className="error">{error}</div>}

      {result && (
        <div className="results">
          {/* ---- Score ---- */}
          <div className="score-card">
            <div className="score" data-level={scoreNow >= 75 ? 'high' : scoreNow >= 50 ? 'mid' : 'low'}>
              <ScoreRing
                score={Math.round(scoreNow)}
                baseline={delta !== 0 ? Math.round(analysis.baselineScore!) : null}
                breathing={!!loading || !!busy}
                wow={ringWow ?? null}
              />
              {delta !== 0 && (
                <div className={`delta ${delta > 0 ? 'up' : 'down'}`} aria-hidden="true">
                  {delta > 0 ? '▲' : '▼'} {Math.abs(delta)} from {Math.round(analysis.baselineScore!)}
                </div>
              )}
            </div>
            <div>
              <p>{result.assessment}</p>
              {analysis.rescore && <p className="rescore-note">Latest: {analysis.rescore.note}</p>}
            </div>
          </div>
          {jobChanged ? (
            <div className="stale">
              The job description changed since this analysis.
              <button onClick={() => analyze(facts)} disabled={!!loading}>Re-analyze</button>
            </div>
          ) : (
            cvChanged && (
              <div className="stale">
                Your CV changed since this score.
                <button onClick={rescore} disabled={!!loading}>
                  {loading === 'score' ? 'Scoring…' : 'Re-score'}
                </button>
              </div>
            )
          )}

          {/* ---- Questions ---- */}
          {(result.questions ?? []).length > 0 && (
            <section className="r-section questions">
              <h4>
                {agent} asks <span className="count-tag">{result.questions.length}</span>
              </h4>
              <p className="hint">Answer what you can in a few words; skip the rest. Answers are only used truthfully.</p>
              {result.questions.map((q) => (
                <label className="question" key={q.question}>
                  <span className="q">{q.question}</span>
                  <span className="why">{q.why}</span>
                  <input
                    value={answers[q.question] ?? ''}
                    placeholder="Your answer (or “no”)"
                    onChange={(e) =>
                      setAnalysis((a) => ({ ...a, answers: { ...a.answers, [q.question]: e.target.value } }))
                    }
                  />
                </label>
              ))}
              <button
                className="enhance-btn secondary"
                disabled={!!loading || answeredFacts.length === 0}
                onClick={() => analyze([...facts, ...answeredFacts])}
              >
                {loading === 'analyze' ? 'Improving…' : `Improve with my answers (${answeredFacts.length})`}
              </button>
            </section>
          )}

          {facts.length > 0 && (
            <details className="r-section facts">
              <summary>Your answers {agent} uses ({facts.length})</summary>
              {facts.map((f, i) => (
                <div className="fact" key={i}>
                  <div>
                    <div className="q">{f.question}</div>
                    <div>{f.answer}</div>
                  </div>
                  <button
                    title="Stop using this answer (takes effect on the next analysis)"
                    onClick={() => setAnalysis((a) => ({ ...a, facts: a.facts.filter((_, j) => j !== i) }))}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </details>
          )}

          {/* ---- Keywords ---- */}
          {result.missingKeywords.length > 0 && (
            <section className="r-section">
              <h4>Missing keywords</h4>
              <ul className="keywords">
                {result.missingKeywords.map((k) => (
                  <li key={k.keyword}>
                    <strong>{k.keyword}</strong> <span>{k.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <ReviewPanel
            resume={resume}
            result={result}
            dismissed={analysis.dismissed}
            update={update}
            setAnalysis={setAnalysis}
          />

          {/* ---- Suggestions ---- */}
          {suggestions.length > 0 && (
          <div className="apply-all-bar">
            <span>
              {suggestions.length - pending.length} of {suggestions.length} suggestions applied
            </span>
            <button className="apply-all" disabled={pending.length === 0} onClick={applyEverything}>
              Apply all{pending.length ? ` (${pending.length})` : ''}
            </button>
          </div>
          )}

          {SECTION_ORDER.map((section) => {
            const items = suggestions.filter((s) => s.section === section)
            if (!items.length) return null
            if (section === 'skillAdd') {
              return (
                <section className="r-section" key={section}>
                  <h4>{SECTION_TITLES[section]}</h4>
                  <div className="skill-adds">
                    {items.map((s) => {
                      const done = s.isApplied(resume, s.text)
                      return (
                        <button key={s.key} disabled={done} onClick={() => applyOne(s)}>
                          {done ? '✓' : '+'} {s.text}
                        </button>
                      )
                    })}
                  </div>
                </section>
              )
            }
            return (
              <section className="r-section" key={section}>
                <h4>
                  {SECTION_TITLES[section]}
                  {items.length > 1 ? ` (${items.length})` : ''}
                </h4>
                {items.map((s) => (
                  <SuggestionCard
                    key={s.key}
                    s={s}
                    text={textFor(s)}
                    done={s.isApplied(resume, textFor(s))}
                    onEdit={(t) => setAnalysis((a) => ({ ...a, edits: { ...a.edits, [s.key]: t } }))}
                    onResetEdit={() =>
                      setAnalysis((a) => {
                        const { [s.key]: _drop, ...rest } = a.edits
                        return { ...a, edits: rest }
                      })
                    }
                    onApply={() => applyOne(s)}
                  />
                ))}
              </section>
            )
          })}

          {result.tips.length > 0 && (
            <section className="r-section">
              <h4>Tips</h4>
              <ul className="tips">
                {result.tips.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Match score as a ring. `--v` is the score and `--b` the baseline (the score before this job's first
 * analysis); both are CSS custom properties, so the arc is drawn by CSS from two numbers. The part of the arc up
 * to the baseline is overlaid paler and a short tick marks the old score on the ring.
 *
 * When a result lands (`wow`), a rAF loop counts the numeral from the score shown before and drives `--v` (the arc
 * overshoots slightly and settles); the delta line lands last. React renders the final values in the same commit;
 * the loop overwrites them before paint and puts them back at the end. Reduced motion: final state, 150 ms fade.
 */
function ScoreRing({ score, baseline, breathing, wow }: { score: number; baseline: number | null; breathing: boolean; wow: RingWow | null }) {
  const ringRef = useRef<HTMLDivElement>(null)
  const valRef = useRef<HTMLSpanElement>(null)
  const d = baseline === null ? 0 : score - baseline
  const label = `Match score ${score} of 100${d ? `, ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} from ${baseline}` : ''}`

  useLayoutEffect(() => {
    const ring = ringRef.current
    const text = valRef.current?.firstChild
    const host = ring?.parentElement
    if (!wow || !ring || !host || !(text instanceof Text)) return
    if (performance.now() - wow.at > 250 && !(import.meta.env.DEV && devHooks.frozen)) return
    const chip = host.querySelector<HTMLElement>('.delta')
    const card = host.closest<HTMLElement>('.score-card')
    const anims: Animation[] = []
    if (reducedMotion()) {
      const fade = { duration: 150, easing: 'linear', fill: 'backwards' } as const
      if (chip) anims.push(chip.animate([{ opacity: 0 }, { opacity: 1 }], fade))
      if (wow.first && card) anims.push(card.animate([{ opacity: 0 }, { opacity: 1 }], fade))
      return () => anims.forEach((a) => a.finish())
    }
    const { from, start, D } = wow
    const to = score
    const finalLevel = host.dataset.level ?? level(to)
    const END = ringEnd(start, D)
    const render = (t: number) => {
      const r = ringAt(t, from, to, start, D)
      const shown = Math.round(r.shown)
      ring.style.setProperty('--v', r.arc.toFixed(2))
      if (text.nodeValue !== String(shown)) text.nodeValue = String(shown)
      host.dataset.level = t >= END ? finalLevel : level(shown)
    }
    if (chip)
      anims.push(
        chip.animate([{ opacity: 0, transform: 'translateY(5px) scale(.94)' }, { opacity: 1, transform: 'none' }], {
          duration: 240,
          delay: start + D + 60,
          easing: 'cubic-bezier(.16,1,.3,1)',
          fill: 'backwards',
        }),
      )
    if (wow.first && card)
      anims.push(
        card.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], {
          duration: 200,
          easing: 'cubic-bezier(.16,1,.3,1)',
          fill: 'backwards',
        }),
      )
    ring.classList.add('is-counting')
    render(0)
    let raf = 0
    const stop = () => {
      cancelAnimationFrame(raf)
      ring.classList.remove('is-counting')
      ring.style.setProperty('--v', String(to))
      text.nodeValue = String(to)
      host.dataset.level = finalLevel
    }
    if (import.meta.env.DEV && devHooks.frozen) devHooks.ring = render
    else {
      const t0 = performance.now()
      const loop = (now: number) => {
        const t = now - t0
        render(t)
        if (t < END) raf = requestAnimationFrame(loop)
        else stop()
      }
      raf = requestAnimationFrame(loop)
    }
    return () => {
      stop()
      anims.forEach((a) => a.finish())
    }
    // Runs once per landing; `score` is the value that landed with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wow?.id])

  return (
    <div
      ref={ringRef}
      className={`ring${breathing ? ' is-breathing' : ''}`}
      style={{ '--v': score, '--b': baseline ?? score } as CSSProperties}
      role="img"
      aria-label={label}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="ring-track" cx="50" cy="50" r="40" pathLength={100} />
        <circle className="ring-arc" cx="50" cy="50" r="40" pathLength={100} />
        {baseline !== null && <circle className="ring-base" cx="50" cy="50" r="40" pathLength={100} />}
        {baseline !== null && <line className="ring-mark" x1="50" y1="5.5" x2="50" y2="14.5" />}
      </svg>
      <div className="ring-num" aria-hidden="true">
        <span ref={valRef}>{score}</span>
        <small>/100</small>
      </div>
    </div>
  )
}

function SuggestionCard({
  s,
  text,
  done,
  onEdit,
  onResetEdit,
  onApply,
}: {
  s: Suggestion
  text: string
  done: boolean
  onEdit: (t: string) => void
  onResetEdit: () => void
  onApply: () => void
}) {
  const edited = text !== s.text
  return (
    <div className={`suggestion ${done ? 'is-done' : ''}`}>
      {s.where && <div className="where">{s.where}</div>}
      {s.original && <p className="original"><Rich text={s.original} /></p>}
      {s.section === 'skillsOrder' ? (
        <p className="improved">Lead with: {text}…</p>
      ) : (
        <textarea
          className="improved-edit"
          rows={Math.max(2, Math.ceil(text.length / 58))}
          value={text}
          readOnly={done}
          onChange={(e) => onEdit(e.target.value)}
        />
      )}
      {s.reason && <p className="reason">{s.reason}</p>}
      {edited && !done && (
        <button className="link" onClick={onResetEdit}>Undo my edit</button>
      )}
      <button className="apply" disabled={done} onClick={onApply}>
        {done ? '✓ Applied' : edited ? 'Apply edited' : 'Apply'}
      </button>
    </div>
  )
}
