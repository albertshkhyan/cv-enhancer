import type { Interview } from '../../server/schema'
import { useClaude } from '../lib/api'
import type { CvVersion } from '../lib/workspace'
import { CallCost, ClaudeProgress } from './ClaudeStatus'

const CATEGORY: Record<Interview['questions'][number]['category'], string> = {
  technical: 'Technical',
  behavioral: 'Behavioral',
  role: 'About the role',
  gap: 'Your weak spots',
}

interface Props {
  version: CvVersion
  setInterview: (fn: (i: Interview | null) => Interview | null) => void
}

export function InterviewPrep({ version, setInterview }: Props) {
  const claude = useClaude()
  const { analysis, interview } = version
  const job = analysis.jobDescription

  const generate = async () => {
    const result = analysis.result
    const gaps = [
      ...(result?.missingKeywords ?? []).map((k) => `${k.keyword}: ${k.reason}`),
      ...(result?.review ?? []).filter((r) => r.status !== 'strong' && r.kind !== 'skill').map((r) => `${r.text || r.id}: ${r.reason}`),
    ]
    const data = await claude.run<Interview>('/api/interview', {
      resume: version.resume,
      jobDescription: job,
      facts: analysis.facts,
      gaps,
    })
    if (data) setInterview(() => data)
  }

  const editAnswer = (i: number, suggestedAnswer: string) =>
    setInterview((iv) => (iv ? { ...iv, questions: iv.questions.map((q, j) => (j === i ? { ...q, suggestedAnswer } : q)) } : iv))

  return (
    <div className="interview">
      {!job.trim() && <p className="hint warn">Add the job description in the Enhance tab first.</p>}
      <button className="enhance-btn secondary" onClick={generate} disabled={claude.busy || !job.trim()}>
        {claude.busy ? 'Preparing…' : interview ? 'Regenerate interview prep' : 'Prepare me for this interview'}
      </button>
      {interview && !claude.busy && <p className="hint">Regenerating replaces your edited answers.</p>}
      <ClaudeProgress progress={claude.progress} onCancel={claude.cancel} />
      {!claude.busy && <CallCost meta={claude.meta} />}
      {claude.error && <div className="error">{claude.error}</div>}

      {interview && (
        <>
          <div className="pitch">
            <h5>“Tell me about yourself”</h5>
            <p>{interview.pitch}</p>
          </div>
          {(Object.keys(CATEGORY) as (keyof typeof CATEGORY)[]).map((cat) => {
            const qs = interview.questions.map((q, i) => ({ q, i })).filter(({ q }) => q.category === cat)
            if (!qs.length) return null
            return (
              <div key={cat} className="q-group">
                <h5>{CATEGORY[cat]}</h5>
                {qs.map(({ q, i }) => (
                  <details key={i} className="q-card">
                    <summary>{q.question}</summary>
                    <div className="q-why">Why they ask: {q.whyTheyAsk}</div>
                    <textarea
                      rows={Math.max(4, Math.ceil(q.suggestedAnswer.length / 60))}
                      value={q.suggestedAnswer}
                      onChange={(e) => editAnswer(i, e.target.value)}
                    />
                  </details>
                ))}
              </div>
            )
          })}
          <div className="q-group">
            <h5>Questions to ask them</h5>
            <ul className="tips">
              {interview.questionsToAsk.map((q, i) => <li key={i}>{q}</li>)}
            </ul>
          </div>
        </>
      )}
    </div>
  )
}
