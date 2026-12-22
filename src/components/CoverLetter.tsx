import type { CSSProperties } from 'react'
import type { CoverLetter } from '../../server/schema'
import type { Resume } from '../data/types'
import { useClaude } from '../lib/api'
import { useAgent } from '../lib/ai/settings'
import { CallCost, ClaudeProgress } from './ClaudeStatus'
import type { Analysis, CoverState } from '../lib/workspace'
import { JobDescriptionField } from './Enhancer'
import { CvHeader, Decoration } from './ResumePreview'

const TONES = ['professional', 'warm', 'concise', 'enthusiastic']

interface PanelProps {
  resume: Resume
  analysis: Analysis
  setAnalysis: (fn: (a: Analysis) => Analysis) => void
  cover: CoverState
  setCover: (fn: (c: CoverState) => CoverState) => void
}

export function CoverLetterPanel({ resume, analysis, setAnalysis, cover, setCover }: PanelProps) {
  const claude = useClaude()
  const agent = useAgent()
  const loading = claude.busy
  const error = claude.error
  const { letter } = cover

  const generate = async () => {
    const data = await claude.run<CoverLetter>('/api/cover-letter', {
      resume,
      jobDescription: analysis.jobDescription,
      tone: cover.tone,
      notes: cover.notes,
    })
    if (data) setCover((c) => ({ ...c, letter: data }))
  }

  const setLetter = (patch: Partial<CoverLetter>) =>
    setCover((c) => (c.letter ? { ...c, letter: { ...c.letter, ...patch } } : c))

  return (
    <div className="editor enhancer">
      <JobDescriptionField
        value={analysis.jobDescription}
        onChange={(v) => setAnalysis((a) => ({ ...a, jobDescription: v }))}
      />
      <div className="grid2">
        <label className="field">
          <span>Tone</span>
          <select value={cover.tone} onChange={(e) => setCover((c) => ({ ...c, tone: e.target.value }))}>
            {TONES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
      </div>
      <label className="field">
        <span>Notes for {agent} (optional)</span>
        <textarea
          rows={2}
          value={cover.notes}
          placeholder="e.g. emphasize mobile work; mention I can relocate"
          onChange={(e) => setCover((c) => ({ ...c, notes: e.target.value }))}
        />
      </label>
      <button className="enhance-btn" onClick={generate} disabled={loading || !analysis.jobDescription.trim()}>
        {loading ? `Writing with ${agent}…` : letter ? 'Regenerate cover letter' : 'Write cover letter'}
      </button>
      <ClaudeProgress progress={claude.progress} onCancel={claude.cancel} />
      {!loading && <CallCost meta={claude.meta} />}
      {letter && !loading && <p className="hint" style={{ marginTop: 6 }}>Regenerating replaces your edits below.</p>}
      {error && <div className="error">{error}</div>}

      {letter && (
        <div className="results">
          <h4 className="r-title">Edit the letter</h4>
          <div className="grid2">
            <label className="field">
              <span>Company</span>
              <input value={letter.company} onChange={(e) => setLetter({ company: e.target.value })} />
            </label>
            <label className="field">
              <span>Role</span>
              <input value={letter.role} onChange={(e) => setLetter({ role: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>Greeting</span>
            <input value={letter.greeting} onChange={(e) => setLetter({ greeting: e.target.value })} />
          </label>
          <label className="field">
            <span>Body (blank line between paragraphs)</span>
            <textarea
              rows={16}
              value={letter.paragraphs.join('\n\n')}
              onChange={(e) => setLetter({ paragraphs: e.target.value.split(/\n\s*\n/) })}
            />
          </label>
          <label className="field">
            <span>Closing</span>
            <input value={letter.closing} onChange={(e) => setLetter({ closing: e.target.value })} />
          </label>
        </div>
      )}
    </div>
  )
}

export function CoverLetterPreview({ resume, letter }: { resume: Resume; letter: CoverLetter }) {
  const date = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
  return (
    <article className="cv-page letter-page" style={{ '--accent': resume.accent } as CSSProperties}>
      <Decoration color={resume.accent} />
      <CvHeader resume={resume} />
      <div className="letter-body">
        <div className="letter-meta">
          <div>{date}</div>
          {(letter.company || letter.role) && (
            <div className="letter-to">
              {letter.role && <div>Re: {letter.role}</div>}
              {letter.company && <div>{letter.company}</div>}
            </div>
          )}
        </div>
        <p>{letter.greeting}</p>
        {letter.paragraphs.filter((p) => p.trim()).map((p, i) => <p key={i}>{p}</p>)}
        <p className="letter-closing">
          {letter.closing}
          <br />
          <strong>{resume.name}</strong>
        </p>
      </div>
    </article>
  )
}
