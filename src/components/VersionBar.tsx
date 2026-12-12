import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import type { CvVersion } from '../lib/workspace'

interface Props {
  versions: CvVersion[]
  activeId: string
  onSwitch: (id: string) => void
  onCreate: (name: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  /** Lets the phone More menu start New / Rename / Delete (the buttons here are hidden below 600 px). */
  ref?: Ref<VersionBarHandle>
}

export interface VersionBarHandle {
  startNew: () => void
  startRename: () => void
  startDelete: () => void
}

type Mode = { kind: 'idle' } | { kind: 'new' | 'rename'; value: string } | { kind: 'delete' }

export function VersionBar({ versions, activeId, onSwitch, onCreate, onRename, onDelete, ref }: Props) {
  const [mode, setMode] = useState<Mode>({ kind: 'idle' })
  const active = versions.find((v) => v.id === activeId)!
  const isMaster = activeId === versions[0].id
  // Each mode is its own subtree (keys), so autoFocus runs; back to idle, focus returns to the version select.
  const select = useRef<HTMLSelectElement>(null)
  const wasEditing = useRef(false)
  useEffect(() => {
    if (mode.kind === 'idle' && wasEditing.current && document.activeElement === document.body) select.current?.focus()
    wasEditing.current = mode.kind !== 'idle'
  }, [mode.kind])
  useImperativeHandle(
    ref,
    () => ({
      startNew: () => setMode({ kind: 'new', value: '' }),
      startRename: () => setMode({ kind: 'rename', value: active.name }),
      startDelete: () => !isMaster && setMode({ kind: 'delete' }),
    }),
    [active.name, isMaster],
  )

  const submit = () => {
    if (mode.kind !== 'new' && mode.kind !== 'rename') return
    const name = mode.value.trim()
    if (!name) return
    if (mode.kind === 'new') onCreate(name)
    else onRename(activeId, name)
    setMode({ kind: 'idle' })
  }

  if (mode.kind === 'new' || mode.kind === 'rename') {
    return (
      <div className="version-bar editing" key="edit">
        <input
          autoFocus
          aria-label={mode.kind === 'new' ? 'New version name' : 'Version name'}
          value={mode.value}
          placeholder="e.g. Acme – Senior Frontend Engineer"
          onChange={(e) => setMode({ ...mode, value: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') setMode({ kind: 'idle' })
          }}
        />
        <button className="primary-sm" onClick={submit}>{mode.kind === 'new' ? 'Create' : 'Save'}</button>
        <button onClick={() => setMode({ kind: 'idle' })}>Cancel</button>
      </div>
    )
  }

  if (mode.kind === 'delete') {
    return (
      <div className="version-bar confirm" role="alert" key="confirm">
        <span>Delete “{active.name}”? This can’t be undone.</span>
        <button
          className="danger-sm"
          onClick={() => {
            onDelete(activeId)
            setMode({ kind: 'idle' })
          }}
        >
          Delete
        </button>
        <button autoFocus onClick={() => setMode({ kind: 'idle' })}>Cancel</button>
      </div>
    )
  }

  return (
    <div className="version-bar" key="idle">
      <select ref={select} value={activeId} onChange={(e) => onSwitch(e.target.value)} title="CV version" aria-label="CV version">
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
            {v.analysis.result ? ` · ${Math.round(v.analysis.result.matchScore)}%` : ''}
          </option>
        ))}
      </select>
      <button onClick={() => setMode({ kind: 'new', value: '' })} title={`New version, copied from “${active.name}”`}>
        + New
      </button>
      <button onClick={() => setMode({ kind: 'rename', value: active.name })}>Rename</button>
      {!isMaster && <button onClick={() => setMode({ kind: 'delete' })}>Delete</button>}
    </div>
  )
}
