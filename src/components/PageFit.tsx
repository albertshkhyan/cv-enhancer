import type { ReactNode } from 'react'
import { useAgent } from '../lib/ai/settings'

export interface PageMeasure {
  pages: number
  overflowLines: number
}

export interface TightenOutcome {
  note: string
  applied: number
}

export function PageFit({
  measure,
  loading,
  outcome,
  error,
  onTighten,
  progress,
}: {
  measure: PageMeasure | null
  loading: boolean
  outcome: TightenOutcome | null
  error: string
  onTighten: () => void
  progress?: ReactNode
}) {
  const agent = useAgent()
  if (!measure) return null
  const over = measure.overflowLines > 0
  return (
    <div className={`page-fit ${over ? 'over' : 'ok'}`}>
      {over ? (
        <>
          <span>
            <strong>Runs onto page {measure.pages}</strong> — about {measure.overflowLines} line
            {measure.overflowLines === 1 ? '' : 's'} over one page.
          </span>
          <button onClick={onTighten} disabled={loading}>
            {loading ? 'Tightening…' : `Tighten with ${agent}`}
          </button>
          {loading && <div className="page-fit-progress">{progress}</div>}
        </>
      ) : (
        <span>✓ Fits on one page</span>
      )}
      {outcome && !loading && (
        <span className="page-fit-note">
          {outcome.applied
            ? `Tightened (${outcome.applied} change${outcome.applied === 1 ? '' : 's'}): ${outcome.note} Undo with ⌘Z.`
            : `${agent}’s edits no longer matched the CV; nothing changed. Try again.`}
        </span>
      )}
      {error && <span className="page-fit-error">{error}</span>}
    </div>
  )
}
