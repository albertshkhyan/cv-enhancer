import type { Enhancement } from '../../server/schema'
import type { Resume } from '../data/types'
import { buildMarks, describe, isPresent, KIND_LABEL, removeItem, STATUS_LABEL, type Mark, type Status } from '../lib/highlights'
import type { Analysis } from '../lib/workspace'

interface Props {
  resume: Resume
  result: Enhancement
  dismissed: string[]
  update: (patch: Partial<Resume>, label?: string) => void
  setAnalysis: (fn: (a: Analysis) => Analysis) => void
}

export const removeLabel = (r: Resume, m: Mark) => `Removed ${KIND_LABEL[m.kind].toLowerCase()}: ${describe(r, m)}`

export function ReviewPanel({ resume, result, dismissed, update, setAnalysis }: Props) {
  if (!result.review?.length) return null
  const marks = [...buildMarks(result, dismissed, false).map.values()].filter((m) => isPresent(resume, m))
  const by = (s: Status) => marks.filter((m) => m.status === s)
  const removes = by('remove')
  const optional = by('optional')

  const dismiss = (m: Mark) => setAnalysis((a) => ({ ...a, dismissed: [...a.dismissed, m.key] }))
  const removeAll = () => {
    const next = removes.reduce(removeItem, resume)
    update(next, `Removed ${removes.length} items marked for removal`)
  }

  return (
    <section className="r-section review">
      <h4>CV review</h4>
      <div className="review-counts">
        {(['strong', 'optional', 'remove'] as Status[]).map((s) => (
          <span key={s} className={`count hl-dot-${s}`}>
            <i /> {by(s).length} {STATUS_LABEL[s].toLowerCase()}
          </span>
        ))}
      </div>
      <p className="hint">Highlighted in the preview — click any highlighted item there to see why.</p>

      {removes.length > 0 && (
        <div className="review-group">
          <div className="review-group-head">
            <span className="hl-dot-remove"><i /> {STATUS_LABEL.remove}</span>
            {removes.length > 1 && (
              <button className="danger-outline" onClick={removeAll}>Remove all ({removes.length})</button>
            )}
          </div>
          {removes.map((m) => <ReviewRow key={m.key} m={m} resume={resume} update={update} onDismiss={dismiss} />)}
        </div>
      )}

      {optional.length > 0 && (
        <details className="review-group">
          <summary className="review-group-head">
            <span className="hl-dot-optional"><i /> {STATUS_LABEL.optional} ({optional.length})</span>
          </summary>
          {optional.map((m) => <ReviewRow key={m.key} m={m} resume={resume} update={update} onDismiss={dismiss} />)}
        </details>
      )}
    </section>
  )
}

function ReviewRow({ m, resume, update, onDismiss }: {
  m: Mark
  resume: Resume
  update: Props['update']
  onDismiss: (m: Mark) => void
}) {
  return (
    <div className={`review-row hl-row-${m.status}`}>
      <div className="review-text">
        <div className="review-what">
          <small>{KIND_LABEL[m.kind]}</small> {describe(resume, m)}
        </div>
        <div className="review-reason">{m.reason}</div>
      </div>
      <div className="review-actions">
        <button onClick={() => update(removeItem(resume, m), removeLabel(resume, m))}>Remove</button>
        <button className="ghost" title="Keep it and hide this highlight" onClick={() => onDismiss(m)}>Keep</button>
      </div>
    </div>
  )
}
