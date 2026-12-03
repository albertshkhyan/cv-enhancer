import { useState } from 'react'
import type { CvVersion } from '../lib/workspace'

interface Props {
  versions: CvVersion[]
  activeId: string
  onSwitch: (id: string) => void
  onCreate: (name: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
}

type Mode = { kind: 'idle' } | { kind: 'new' | 'rename'; value: string } | { kind: 'delete' }

export function VersionBar({ versions, activeId, onSwitch, onCreate, onRename, onDelete }: Props) {
  const [mode, setMode] = useState<Mode>({ kind: 'idle' })
  const active = versions.find((v) => v.id === activeId)!
  const isMaster = activeId === versions[0].id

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
      <div className="version-bar">
        <input
          autoFocus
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
      <div className="version-bar confirm">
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
        <button onClick={() => setMode({ kind: 'idle' })}>Cancel</button>
      </div>
    )
  }

  return (
    <div className="version-bar">
      <select value={activeId} onChange={(e) => onSwitch(e.target.value)} title="CV version">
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
