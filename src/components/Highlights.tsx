import { useEffect } from 'react'
import type { Resume } from '../data/types'
import { describe, KIND_LABEL, STATUS_LABEL, type Mark, type Status } from '../lib/highlights'

export type HighlightMode = 'all' | 'issues' | 'off'

export function HighlightLegend({
  mode,
  setMode,
  counts,
  cvChanged,
}: {
  mode: HighlightMode
  setMode: (m: HighlightMode) => void
  counts: Record<Status, number>
  cvChanged: boolean
}) {
  return (
    <div className="hl-legend">
      <span className="hl-legend-title">Review highlights</span>
      {(['strong', 'optional', 'remove'] as Status[]).map((s) => (
        <span key={s} className={`count hl-dot-${s} ${mode === 'issues' && s === 'strong' ? 'muted' : ''}`}>
          <i /> {counts[s]} {STATUS_LABEL[s].toLowerCase()}
        </span>
      ))}
      <div className="seg">
        {(['all', 'issues', 'off'] as HighlightMode[]).map((m) => (
          <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
            {m === 'all' ? 'All' : m === 'issues' ? 'Issues only' : 'Off'}
          </button>
        ))}
      </div>
      {cvChanged && mode !== 'off' && (
        <span className="hl-legend-note" title="Items you rewrote are no longer rated. Re-analyze to rate them.">
          Edited items aren’t rated
        </span>
      )}
    </div>
  )
}

export interface PopoverState {
  mark: Mark
  top: number
  left: number
}

export function HighlightPopover({
  state,
  resume,
  onRemove,
  onKeep,
  onClose,
}: {
  state: PopoverState
  resume: Resume
  onRemove: (m: Mark) => void
  onKeep: (m: Mark) => void
  onClose: () => void
}) {
  const { mark: m } = state
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className={`hl-popover hl-row-${m.status}`} style={{ top: state.top, left: state.left }} onClick={(e) => e.stopPropagation()}>
      <div className={`hl-popover-status hl-dot-${m.status}`}>
        <i /> {STATUS_LABEL[m.status]} <small>· {KIND_LABEL[m.kind]}</small>
      </div>
      <div className="hl-popover-what">{describe(resume, m)}</div>
      <p>{m.reason}</p>
      <div className="hl-popover-actions">
        <button className={m.status === 'remove' ? 'danger' : ''} onClick={() => onRemove(m)}>Remove</button>
        <button onClick={() => onKeep(m)}>{m.status === 'strong' ? 'Hide highlight' : 'Keep it'}</button>
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
