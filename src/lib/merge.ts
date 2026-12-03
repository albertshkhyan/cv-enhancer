import type { Resume } from '../data/types'

/**
 * Three-way comparison of a job version against the Master CV.
 *  - update:   Master changed since the base, this version did not → safe to take from Master
 *  - local:    only this version changed (its tailoring) → keep unless the user resets it
 *  - conflict: both changed, or no base is known → the user decides
 */
export type ChangeKind = 'update' | 'local' | 'conflict'

export interface MergeChange {
  key: string
  label: string
  kind: ChangeKind
  master: string
  version: string
  /** Applies Master's side of this difference to a CV. */
  apply: (r: Resume) => Resume
}

const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const show = (v: unknown): string =>
  v === undefined ? '—' : Array.isArray(v) ? v.map(show).join('\n') : typeof v === 'string' ? v : JSON.stringify(v)

function classify(master: unknown, version: unknown, base: unknown, hasBase: boolean): ChangeKind | null {
  if (eq(master, version)) return null
  if (!hasBase) return 'conflict'
  if (eq(version, base)) return 'update'
  if (eq(master, base)) return 'local'
  return 'conflict'
}

const SCALARS: { key: keyof Resume; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'title', label: 'Headline' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'portfolioLabel', label: 'Link label' },
  { key: 'portfolioUrl', label: 'Link URL' },
  { key: 'location', label: 'Location' },
  { key: 'summary', label: 'Summary' },
  { key: 'accent', label: 'Accent color' },
]

type ListKey = 'experience' | 'projects' | 'achievements' | 'sections'
interface WithId {
  id: string
}

/** Compares a list of id'd entries: added/removed entries and, for shared ones, the given fields. */
function diffList<T extends WithId>(
  out: MergeChange[],
  listKey: ListKey,
  m: T[],
  v: T[],
  b: T[] | null,
  name: (e: T) => string,
  fields: { key: keyof T; label: string }[] | 'whole',
) {
  const hasBase = b !== null
  const byId = (list: T[] | null, id: string) => list?.find((e) => e.id === id)
  const setList = (r: Resume, list: T[]): Resume => ({ ...r, [listKey]: list }) as Resume
  const getList = (r: Resume) => r[listKey] as unknown as T[]
  const ids = [...new Set([...m.map((e) => e.id), ...v.map((e) => e.id)])]

  for (const id of ids) {
    const me = byId(m, id)
    const ve = byId(v, id)
    const be = byId(b, id)
    const label = `${listKey[0].toUpperCase()}${listKey.slice(1)} · ${name((me ?? ve)!)}`

    if (me && !ve) {
      // In Master only: Master added it, or this version removed it.
      const kind: ChangeKind = !hasBase ? 'conflict' : be ? (eq(me, be) ? 'local' : 'conflict') : 'update'
      out.push({
        key: `${listKey}:${id}:presence`,
        label: `${label} (${kind === 'local' ? 'removed here' : 'added in Master'})`,
        kind,
        master: 'Present',
        version: 'Not in this version',
        apply: (r) => {
          const list = [...getList(r)]
          list.splice(Math.min(m.indexOf(me), list.length), 0, structuredClone(me))
          return setList(r, list)
        },
      })
    } else if (ve && !me) {
      // In this version only: this version added it, or Master removed it.
      const kind: ChangeKind = !hasBase ? 'conflict' : be ? (eq(ve, be) ? 'update' : 'conflict') : 'local'
      out.push({
        key: `${listKey}:${id}:presence`,
        label: `${label} (${kind === 'local' ? 'added here' : 'removed in Master'})`,
        kind,
        master: 'Not in Master',
        version: 'Present',
        apply: (r) => setList(r, getList(r).filter((e) => e.id !== id)),
      })
    } else if (me && ve) {
      const entryFields = fields === 'whole' ? [{ key: null, label: '' }] : fields
      for (const f of entryFields) {
        const pick = (e: T | undefined) => (f.key === null ? e : e?.[f.key as keyof T])
        const kind = classify(pick(me), pick(ve), pick(be), hasBase && !!be)
        if (!kind) continue
        out.push({
          key: `${listKey}:${id}:${String(f.key ?? 'whole')}`,
          label: f.label ? `${label} · ${f.label}` : label,
          kind,
          master: f.key === null ? summarize(me) : show(pick(me)),
          version: f.key === null ? summarize(ve) : show(pick(ve)),
          apply: (r) =>
            setList(
              r,
              getList(r).map((e) =>
                e.id !== id ? e : f.key === null ? structuredClone(me) : { ...e, [f.key as keyof T]: structuredClone(me[f.key as keyof T]) },
              ),
            ),
        })
      }
    }
  }
}

function summarize(e: unknown): string {
  const s = e as { title?: string; items?: { title: string; subtitle: string }[] }
  if (s?.items) return `${s.title}: ${s.items.map((i) => [i.title, i.subtitle].filter(Boolean).join(' – ')).join('; ')}`
  return show(e)
}

export function diffWithMaster(version: Resume, master: Resume, base: Resume | null): MergeChange[] {
  const out: MergeChange[] = []
  const hasBase = base !== null

  for (const { key, label } of SCALARS) {
    const kind = classify(master[key], version[key], base?.[key], hasBase)
    if (kind) {
      out.push({ key, label, kind, master: show(master[key]), version: show(version[key]), apply: (r) => ({ ...r, [key]: master[key] }) })
    }
  }

  diffList(out, 'experience', master.experience, version.experience, base?.experience ?? null, (e) => `${e.role} · ${e.company}`, [
    { key: 'role', label: 'Role' },
    { key: 'company', label: 'Company' },
    { key: 'start', label: 'Start' },
    { key: 'end', label: 'End' },
    { key: 'location', label: 'Location' },
    { key: 'bullets', label: 'Bullets' },
  ])
  diffList(out, 'projects', master.projects, version.projects, base?.projects ?? null, (p) => p.name, [
    { key: 'name', label: 'Name' },
    { key: 'start', label: 'Start' },
    { key: 'end', label: 'End' },
    { key: 'location', label: 'Location' },
    { key: 'description', label: 'Description' },
  ])
  diffList(out, 'achievements', master.achievements, version.achievements, base?.achievements ?? null, (a) => a.title, [
    { key: 'title', label: 'Title' },
    { key: 'description', label: 'Description' },
  ])
  diffList(out, 'sections', master.sections ?? [], version.sections ?? [], base ? (base.sections ?? []) : null, (s) => s.title, 'whole')

  // Skills as a set (order differences are tailoring, not content).
  const has = (list: string[], s: string) => list.some((x) => x.toLowerCase() === s.toLowerCase())
  for (const s of master.skills.filter((x) => !has(version.skills, x))) {
    const kind: ChangeKind = !hasBase ? 'conflict' : has(base!.skills, s) ? 'local' : 'update'
    out.push({
      key: `skill:+${s}`,
      label: `Skill “${s}” (${kind === 'local' ? 'removed here' : 'added in Master'})`,
      kind,
      master: 'Listed',
      version: 'Not listed',
      apply: (r) => (has(r.skills, s) ? r : { ...r, skills: [...r.skills, s] }),
    })
  }
  for (const s of version.skills.filter((x) => !has(master.skills, x))) {
    const kind: ChangeKind = !hasBase ? 'conflict' : has(base!.skills, s) ? 'update' : 'local'
    out.push({
      key: `skill:-${s}`,
      label: `Skill “${s}” (${kind === 'local' ? 'added here' : 'removed in Master'})`,
      kind,
      master: 'Not listed',
      version: 'Listed',
      apply: (r) => ({ ...r, skills: r.skills.filter((x) => x.toLowerCase() !== s.toLowerCase()) }),
    })
  }

  const order: Record<ChangeKind, number> = { update: 0, conflict: 1, local: 2 }
  return out.sort((a, b) => order[a.kind] - order[b.kind])
}
