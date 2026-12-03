import { useMemo, useState } from 'react'
import type { Resume } from '../data/types'
import { diffWithMaster, type ChangeKind, type MergeChange } from '../lib/merge'

const KIND_INFO: Record<ChangeKind, { title: string; hint: string }> = {
  update: { title: 'New in Master', hint: 'Master changed, this version did not. Safe to sync.' },
  conflict: { title: 'Changed in both', hint: 'Pick Master’s version only if it is better for this job.' },
  local: { title: 'Tailored for this job', hint: 'Only this version changed. Kept unless you reset it to Master.' },
}

const clip = (s: string) => {
  const t = s.replace(/\*\*/g, '')
  return t.length > 220 ? `${t.slice(0, 217)}…` : t
}

interface Props {
  version: Resume
  master: Resume
  base: Resume | null
  onSync: (next: Resume, count: number) => void
}

export function CompareSync({ version, master, base, onSync }: Props) {
  const changes = useMemo(() => diffWithMaster(version, master, base), [version, master, base])
  // Changes ticked by the user on top of the default (all "update" changes).
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const isOn = (c: MergeChange) => toggled[c.key] ?? c.kind === 'update'
  const selected = changes.filter(isOn)

  if (changes.length === 0) {
    return <p className="hint">This version is identical to the Master CV.</p>
  }

  const sync = () => {
    const next = selected.reduce((r, c) => c.apply(r), version)
    onSync(next, selected.length)
    setToggled({})
  }

  return (
    <div className="compare">
      {!base && (
        <p className="hint warn">
          This version was created before syncing existed, so it is unknown which side changed. Every difference is
          listed as a choice; after the first sync, future syncs are automatic.
        </p>
      )}
      {(['update', 'conflict', 'local'] as ChangeKind[]).map((kind) => {
        const list = changes.filter((c) => c.kind === kind)
        if (!list.length) return null
        return (
          <details key={kind} className={`compare-group cg-${kind}`} open={kind !== 'local'}>
            <summary>
              {KIND_INFO[kind].title} ({list.length}) <small>{KIND_INFO[kind].hint}</small>
            </summary>
            {list.map((c) => (
              <label key={c.key} className="compare-row">
                <input type="checkbox" checked={isOn(c)} onChange={(e) => setToggled((t) => ({ ...t, [c.key]: e.target.checked }))} />
                <div className="compare-body">
                  <div className="compare-label">{c.label}</div>
                  <div className="compare-sides">
                    <div>
                      <small>Master</small>
                      <p>{clip(c.master)}</p>
                    </div>
                    <div>
                      <small>This version</small>
                      <p>{clip(c.version)}</p>
                    </div>
                  </div>
                </div>
              </label>
            ))}
          </details>
        )
      })}
      <div className="compare-actions">
        <span>Ticked items take Master’s version.</span>
        <button className="apply-all" disabled={selected.length === 0} onClick={sync}>
          Sync {selected.length} from Master
        </button>
      </div>
    </div>
  )
}
