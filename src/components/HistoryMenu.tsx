import { useEffect, useRef, useState } from 'react'
import type { Snapshot } from '../lib/workspace'

const ago = (at: number) => {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

interface Props {
  past: Snapshot[]
  future: Snapshot[]
  onUndo: () => void
  onRedo: () => void
  onJump: (steps: number) => void
}

export function HistoryMenu({ past, future, onUndo, onRedo, onJump }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const isMac = navigator.platform.toLowerCase().includes('mac')
  const mod = isMac ? '⌘' : 'Ctrl+'

  return (
    <div className="history" ref={ref}>
      <button onClick={onUndo} disabled={!past.length} title={`Undo (${mod}Z)`}>↶</button>
      <button onClick={onRedo} disabled={!future.length} title={`Redo (${mod}⇧Z)`}>↷</button>
      <button onClick={() => setOpen(!open)} disabled={!past.length && !future.length}>
        History{past.length ? ` (${past.length})` : ''}
      </button>
      {open && (
        <div className="history-menu">
          <div className="history-head">Click a change to undo it and everything after it</div>
          {[...future].map((f, i) => (
            <div key={`f${i}`} className="history-item undone">
              <span>{f.label}</span>
              <small>undone</small>
            </div>
          ))}
          {[...past].reverse().map((p, i) => (
            <button
              key={`p${i}`}
              className="history-item"
              onClick={() => {
                onJump(i + 1)
                setOpen(false)
              }}
            >
              <span>{p.label}</span>
              <small>{ago(p.at)}</small>
            </button>
          ))}
          {!past.length && <div className="history-item undone">No changes to undo</div>}
        </div>
      )}
    </div>
  )
}
