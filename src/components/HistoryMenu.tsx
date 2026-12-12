import { useEffect, useRef, useState } from 'react'
import type { Snapshot } from '../lib/workspace'
import { RedoIcon, UndoIcon } from './UiIcons'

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
  /** Optional control from outside (the phone More menu opens the list; its own buttons are hidden there). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Where focus goes when Esc closes the list and the History button isn't visible. */
  returnFocus?: () => void
}

export function HistoryMenu({ past, future, onUndo, onRedo, onJump, open: openProp, onOpenChange, returnFocus }: Props) {
  const [openState, setOpenState] = useState(false)
  const open = openProp ?? openState
  const setOpen = (v: boolean) => {
    setOpenState(v)
    onOpenChange?.(v)
  }
  const ref = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      const t = toggle.current
      if (t && t.offsetParent !== null) t.focus()
      else returnFocus?.()
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    // Put focus on the newest entry, so the list works from the keyboard (and from the phone More menu).
    menu.current?.querySelector<HTMLButtonElement>('button.history-item')?.focus()
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const isMac = navigator.platform.toLowerCase().includes('mac')
  const mod = isMac ? '⌘' : 'Ctrl+'

  return (
    <div className="history" ref={ref}>
      <button onClick={onUndo} disabled={!past.length} title={`Undo (${mod}Z)`} aria-label="Undo">
        <UndoIcon />
      </button>
      <button onClick={onRedo} disabled={!future.length} title={`Redo (${mod}⇧Z)`} aria-label="Redo">
        <RedoIcon />
      </button>
      <button
        ref={toggle}
        onClick={() => setOpen(!open)}
        disabled={!past.length && !future.length}
        aria-expanded={open}
        aria-controls="history-menu"
      >
        History{past.length ? ` (${past.length})` : ''}
      </button>
      {open && (
        <div className="history-menu" id="history-menu" ref={menu} role="region" aria-label="Change history">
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
