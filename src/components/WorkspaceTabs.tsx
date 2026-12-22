import { useEffect, useRef, useState } from 'react'
import { MAX_OPEN, type NewFrom, type WorkspaceMeta } from '../lib/workspaces'
import { CloseIcon, PlusIcon } from './UiIcons'

interface Props {
  open: WorkspaceMeta[]
  closed: WorkspaceMeta[]
  activeId: string
  renaming: string | null
  onRenamed: () => void
  onSwitch: (id: string) => void
  onCreate: (from: NewFrom) => void
  onClose: (id: string) => void
  onReopen: (id: string) => void
  onRename: (id: string, name: string) => void
  onRemove: (id: string) => void
}

/**
 * Index-card tabs across the top: one per open workspace (up to 5), each its own Master CV with its job versions.
 * Double-click a tab (or use the menu) to rename it. × closes the tab; the work stays saved and reopens from "+".
 * A plain list of buttons with aria-current, so each tab can have its own close button.
 */
export function WorkspaceTabs(p: Props) {
  const [editing, setEditing] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const addBtn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  /** Where keyboard focus goes once the tabs re-render: a tab id, or "+" (the add button). */
  const focusNext = useRef<string | null>(null)
  const full = p.open.length >= MAX_OPEN

  useEffect(() => {
    if (p.renaming) {
      setEditing(p.renaming)
      p.onRenamed()
    }
  }, [p.renaming, p])

  useEffect(() => {
    if (!menu) return
    const outside = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setMenu(false)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenu(false)
      addBtn.current?.focus()
    }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', esc)
    }
  }, [menu])
  useEffect(() => {
    if (!menu) setConfirm(null)
  }, [menu])

  // Closing a tab or the menu removes the focused button: put focus somewhere sensible instead of on <body>.
  useEffect(() => {
    const target = focusNext.current
    if (!target) return
    focusNext.current = null
    const el = target === '+' ? addBtn.current : list.current?.querySelector<HTMLElement>(`[data-ws="${target}"]`)
    el?.focus()
  })

  /** Runs a menu action and closes the menu. `focus`: a tab id, "+" (back to the add button), or null (a field takes it). */
  const act = (fn: () => void, focus: string | null = '+') => {
    fn()
    setMenu(false)
    focusNext.current = focus
  }

  const close = (id: string) => {
    const at = p.open.findIndex((w) => w.id === id)
    const neighbour = p.open[at - 1] ?? p.open[at + 1]
    p.onClose(id)
    focusNext.current = neighbour?.id ?? '+'
  }

  return (
    <nav className="ws-strip" aria-label="Workspaces">
      <ul className="ws-tabs" ref={list}>
        {p.open.map((w) => {
          const current = w.id === p.activeId
          return (
            <li key={w.id} className={`ws-tab${current ? ' is-current' : ''}`}>
              {editing === w.id ? (
                <input
                  className="ws-rename"
                  autoFocus
                  defaultValue={w.name}
                  aria-label="Workspace name"
                  maxLength={60}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    p.onRename(w.id, e.currentTarget.value)
                    setEditing(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                    if (e.key === 'Escape') {
                      e.currentTarget.value = w.name
                      e.currentTarget.blur()
                    }
                  }}
                />
              ) : (
                <button
                  className="ws-name"
                  data-ws={w.id}
                  aria-current={current ? 'page' : undefined}
                  onClick={() => p.onSwitch(w.id)}
                  onDoubleClick={() => setEditing(w.id)}
                  onKeyDown={(e) => e.key === 'F2' && setEditing(w.id)}
                  title={current ? `${w.name} (double-click or F2 to rename)` : `Switch to ${w.name}`}
                >
                  {w.name}
                </button>
              )}
              {p.open.length > 1 && editing !== w.id && (
                <button
                  className="ws-close"
                  onClick={() => close(w.id)}
                  aria-label={`Close ${w.name} (stays saved)`}
                  title="Close tab (stays saved)"
                >
                  <CloseIcon />
                </button>
              )}
            </li>
          )
        })}
      </ul>

      <div className="ws-add-wrap" ref={wrap}>
        <button
          ref={addBtn}
          className="ws-add"
          aria-expanded={menu}
          aria-controls="ws-menu"
          onClick={() => setMenu((m) => !m)}
          title="New workspace, or open a saved one"
        >
          <PlusIcon />
          <span className="sr-only">Workspaces</span>
          {p.closed.length > 0 && (
            <span className="ws-count" title={`${p.closed.length} saved workspace${p.closed.length === 1 ? '' : 's'} not open: reopen from this menu`}>
              {p.closed.length}
              <span className="sr-only"> saved, not open</span>
            </span>
          )}
        </button>
        {menu && (
          <div className="ws-menu" id="ws-menu">
            <p className="ws-menu-head">New workspace</p>
            <button disabled={full} onClick={() => act(() => p.onCreate('master'), null)}>
              Start from this tab’s Master CV
            </button>
            <button disabled={full} onClick={() => act(() => p.onCreate('sample'), null)}>
              Start from the sample CV
            </button>
            {full && <p className="ws-menu-note">You can have {MAX_OPEN} tabs open. Close one to add another.</p>}

            {p.closed.length > 0 && (
              <>
                <p className="ws-menu-head">Saved, not open</p>
                <ul className="ws-saved">
                  {p.closed.map((w) =>
                    confirm === w.id ? (
                      <li key={w.id} className="ws-confirm" role="alert">
                        <span>Delete “{w.name}” and all its versions? This can’t be undone.</span>
                        <button className="danger-sm" onClick={() => act(() => p.onRemove(w.id))}>Delete</button>
                        <button autoFocus onClick={() => setConfirm(null)}>Cancel</button>
                      </li>
                    ) : (
                      <li key={w.id}>
                        <button className="ws-open" disabled={full} onClick={() => act(() => p.onReopen(w.id), w.id)}>
                          <span>{w.name}</span>
                          <em>Reopen</em>
                        </button>
                        <button className="ws-del" onClick={() => setConfirm(w.id)} aria-label={`Delete ${w.name}`}>
                          Delete
                        </button>
                      </li>
                    ),
                  )}
                </ul>
              </>
            )}

            <p className="ws-menu-head">This tab</p>
            <button onClick={() => act(() => setEditing(p.activeId), null)}>Rename this tab…</button>
            <p className="ws-menu-note">Each tab keeps its own CVs, job versions and letters. Closing a tab keeps its work saved.</p>
          </div>
        )}
      </div>
    </nav>
  )
}
