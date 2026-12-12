import { useId, useState, type ReactNode } from 'react'
import type { Achievement, CustomSection, Experience, Project, Resume, SectionItem } from '../data/types'
import { uid } from '../lib/rich'

type Update = (patch: Partial<Resume>) => void

function Field({
  label,
  value,
  onChange,
  multiline,
  rows = 3,
  placeholder,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  multiline?: boolean
  rows?: number
  placeholder?: string
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {multiline ? (
        <textarea rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  )
}

function Panel({ title, children, defaultOpen = false }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <section className={`panel ${open ? 'open' : ''}`}>
      <button className="panel-head" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id}>
        <span>{title}</span>
        <span className="chev" aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="panel-body" id={id}>
          {children}
        </div>
      )}
    </section>
  )
}

/** Generic list editor: move up/down, remove, add. */
function ListEditor<T extends { id: string }>({
  items,
  onChange,
  create,
  label,
  render,
}: {
  items: T[]
  onChange: (items: T[]) => void
  create: () => T
  label: (item: T) => string
  render: (item: T, set: (patch: Partial<T>) => void) => ReactNode
}) {
  const move = (i: number, d: number) => {
    const next = [...items]
    const j = i + d
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  return (
    <div className="list">
      {items.map((item, i) => (
        <details key={item.id} className="list-item">
          <summary>
            <span className="list-label">{label(item) || 'Untitled'}</span>
            <span className="list-actions" onClick={(e) => e.preventDefault()}>
              <button title="Move up" aria-label="Move up" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
              <button title="Move down" aria-label="Move down" onClick={() => move(i, 1)} disabled={i === items.length - 1}>↓</button>
              <button title="Remove" aria-label="Remove" className="danger" onClick={() => onChange(items.filter((x) => x.id !== item.id))}>✕</button>
            </span>
          </summary>
          <div className="list-body">
            {render(item, (patch) => onChange(items.map((x) => (x.id === item.id ? { ...x, ...patch } : x))))}
          </div>
        </details>
      ))}
      <button className="add" onClick={() => onChange([...items, create()])}>+ Add</button>
    </div>
  )
}

function SkillsEditor({ skills, onChange }: { skills: string[]; onChange: (s: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const items = draft.split(',').map((s) => s.trim()).filter(Boolean)
    if (items.length) onChange([...skills, ...items])
    setDraft('')
  }
  return (
    <div>
      <div className="chips">
        {skills.map((s, i) => (
          <span key={i} className="chip">
            <input
              value={s}
              aria-label="Skill"
              size={Math.max(s.length, 2)}
              onChange={(e) => onChange(skills.map((x, j) => (j === i ? e.target.value : x)))}
            />
            <button aria-label={`Remove ${s}`} title="Remove" onClick={() => onChange(skills.filter((_, j) => j !== i))}>
              ✕
            </button>
          </span>
        ))}
      </div>
      <div className="row">
        <input
          value={draft}
          placeholder="Add skills (comma separated) and press Enter"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button onClick={add}>Add</button>
      </div>
    </div>
  )
}

export function Editor({ resume, update }: { resume: Resume; update: Update }) {
  const r = resume
  return (
    <div className="editor">
      <p className="hint">
        Tip: wrap text in <code>**double asterisks**</code> to make it <strong>bold</strong> in the CV.
      </p>

      <Panel title="Personal info" defaultOpen>
        <div className="grid2">
          <Field label="Full name" value={r.name} onChange={(name) => update({ name })} />
          <Field label="Headline" value={r.title} onChange={(title) => update({ title })} />
          <Field label="Phone" value={r.phone} onChange={(phone) => update({ phone })} />
          <Field label="Email" value={r.email} onChange={(email) => update({ email })} />
          <Field label="Link label" value={r.portfolioLabel} onChange={(portfolioLabel) => update({ portfolioLabel })} />
          <Field label="Link URL" value={r.portfolioUrl} placeholder="https://…" onChange={(portfolioUrl) => update({ portfolioUrl })} />
          <Field label="Location" value={r.location} onChange={(location) => update({ location })} />
          <label className="field">
            <span>Accent color</span>
            <input type="color" value={r.accent} onChange={(e) => update({ accent: e.target.value })} />
          </label>
        </div>
      </Panel>

      <Panel title="Summary">
        <Field label="Summary" multiline rows={8} value={r.summary} onChange={(summary) => update({ summary })} />
      </Panel>

      <Panel title={`Experience (${r.experience.length})`}>
        <ListEditor<Experience>
          items={r.experience}
          onChange={(experience) => update({ experience })}
          label={(e) => `${e.role} · ${e.company}`}
          create={() => ({ id: uid('exp'), role: 'New role', company: 'Company', start: '', end: 'Present', location: '', bullets: [''] })}
          render={(e, set) => (
            <>
              <div className="grid2">
                <Field label="Role" value={e.role} onChange={(role) => set({ role })} />
                <Field label="Company" value={e.company} onChange={(company) => set({ company })} />
                <Field label="Start" value={e.start} placeholder="MM/YYYY" onChange={(start) => set({ start })} />
                <Field label="End" value={e.end} placeholder="Present" onChange={(end) => set({ end })} />
              </div>
              <Field label="Location" value={e.location} onChange={(location) => set({ location })} />
              <Field
                label="Bullets (one per line)"
                multiline
                rows={Math.max(4, e.bullets.length + 2)}
                value={e.bullets.join('\n')}
                onChange={(v) => set({ bullets: v.split('\n') })}
              />
            </>
          )}
        />
      </Panel>

      <Panel title={`Projects (${r.projects.length})`}>
        <ListEditor<Project>
          items={r.projects}
          onChange={(projects) => update({ projects })}
          label={(p) => p.name}
          create={() => ({ id: uid('proj'), name: 'New project', start: '', end: '', location: '', description: '' })}
          render={(p, set) => (
            <>
              <Field label="Name" value={p.name} onChange={(name) => set({ name })} />
              <div className="grid2">
                <Field label="Start" value={p.start} onChange={(start) => set({ start })} />
                <Field label="End" value={p.end} onChange={(end) => set({ end })} />
              </div>
              <Field label="Location" value={p.location} onChange={(location) => set({ location })} />
              <Field label="Description" multiline rows={5} value={p.description} onChange={(description) => set({ description })} />
            </>
          )}
        />
      </Panel>

      <Panel title={`Skills (${r.skills.length})`}>
        <SkillsEditor skills={r.skills} onChange={(skills) => update({ skills })} />
      </Panel>

      <Panel title={`Key achievements (${r.achievements.length})`}>
        <ListEditor<Achievement>
          items={r.achievements}
          onChange={(achievements) => update({ achievements })}
          label={(a) => a.title}
          create={() => ({ id: uid('ach'), title: 'New achievement', description: '' })}
          render={(a, set) => (
            <>
              <Field label="Title" value={a.title} onChange={(title) => set({ title })} />
              <Field label="Description" multiline rows={4} value={a.description} onChange={(description) => set({ description })} />
            </>
          )}
        />
      </Panel>

      <Panel title={`More sections (${r.sections.length})`}>
        <SectionsEditor sections={r.sections} onChange={(sections) => update({ sections })} />
      </Panel>
    </div>
  )
}

const PRESETS: { title: string; column: CustomSection['column'] }[] = [
  { title: 'Education', column: 'main' },
  { title: 'Certifications', column: 'side' },
  { title: 'Languages', column: 'side' },
  { title: 'Custom section', column: 'side' },
]

const emptyItem = (): SectionItem => ({
  id: uid('item'), title: '', subtitle: '', start: '', end: '', location: '', description: '',
})

function SectionsEditor({ sections, onChange }: { sections: CustomSection[]; onChange: (s: CustomSection[]) => void }) {
  const set = (id: string, patch: Partial<CustomSection>) =>
    onChange(sections.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const existing = new Set(sections.map((s) => s.title.toLowerCase()))
  return (
    <div>
      {sections.map((sec) => (
        <div className="section-edit" key={sec.id}>
          <div className="section-edit-head">
            <input value={sec.title} aria-label="Section title" onChange={(e) => set(sec.id, { title: e.target.value })} />
            <select
              value={sec.column}
              aria-label="Column"
              onChange={(e) => set(sec.id, { column: e.target.value as CustomSection['column'] })}
            >
              <option value="main">Left column</option>
              <option value="side">Right column</option>
            </select>
            <button title="Remove section" aria-label="Remove section" className="danger-text" onClick={() => onChange(sections.filter((s) => s.id !== sec.id))}>
              ✕
            </button>
          </div>
          <ListEditor<SectionItem>
            items={sec.items}
            onChange={(items) => set(sec.id, { items })}
            label={(i) => [i.title, i.subtitle].filter(Boolean).join(' · ')}
            create={emptyItem}
            render={(i, setItem) => (
              <>
                <Field label="Title (degree, certificate, language…)" value={i.title} onChange={(title) => setItem({ title })} />
                <Field label="Subtitle (school, issuer, level…)" value={i.subtitle} onChange={(subtitle) => setItem({ subtitle })} />
                <div className="grid2">
                  <Field label="Start" value={i.start} onChange={(start) => setItem({ start })} />
                  <Field label="End" value={i.end} onChange={(end) => setItem({ end })} />
                </div>
                <Field label="Location" value={i.location} onChange={(location) => setItem({ location })} />
                <Field label="Description (optional)" multiline rows={2} value={i.description} onChange={(description) => setItem({ description })} />
              </>
            )}
          />
        </div>
      ))}
      <div className="preset-row">
        <span>Add:</span>
        {PRESETS.filter((p) => p.title === 'Custom section' || !existing.has(p.title.toLowerCase())).map((p) => (
          <button
            key={p.title}
            onClick={() => onChange([...sections, { id: uid('sec'), title: p.title, column: p.column, items: [emptyItem()] }])}
          >
            + {p.title}
          </button>
        ))}
      </div>
    </div>
  )
}
