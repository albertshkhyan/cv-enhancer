import type { Enhancement, ReviewItem } from '../../server/schema'
import type { Resume } from '../data/types'
import { norm } from './suggestions'

export type Status = ReviewItem['status']
export type Kind = ReviewItem['kind']

export interface Mark extends ReviewItem {
  key: string
}

export const STATUS_LABEL: Record<Status, string> = {
  strong: 'Strong match',
  optional: 'Nice to have',
  remove: 'Recommend removing',
}

export const markKey = (kind: Kind, id: string, text = '') =>
  kind === 'bullet' ? `bullet:${id}:${norm(text)}` : kind === 'skill' ? `skill:${norm(id)}` : `${kind}:${id}`

/** Looks up the review mark for a CV item; returns nothing for dismissed or filtered-out marks. */
export type MarkLookup = (kind: Kind, id: string, text?: string) => Mark | undefined

export function buildMarks(result: Enhancement | null, dismissed: string[], issuesOnly: boolean) {
  const map = new Map<string, Mark>()
  for (const item of result?.review ?? []) {
    const key = markKey(item.kind, item.id, item.text)
    if (!dismissed.includes(key)) map.set(key, { ...item, key })
  }
  const lookup: MarkLookup = (kind, id, text) => {
    const m = map.get(markKey(kind, id, text))
    return m && (!issuesOnly || m.status !== 'strong') ? m : undefined
  }
  return { map, lookup }
}

/** Whether the item a mark refers to still exists in the CV (unchanged). */
export function isPresent(r: Resume, m: Mark): boolean {
  switch (m.kind) {
    case 'experience':
      return r.experience.some((e) => e.id === m.id)
    case 'bullet':
      return r.experience.find((e) => e.id === m.id)?.bullets.some((b) => norm(b) === norm(m.text)) ?? false
    case 'project':
      return r.projects.some((p) => p.id === m.id)
    case 'achievement':
      return r.achievements.some((a) => a.id === m.id)
    case 'skill':
      return r.skills.some((s) => norm(s) === norm(m.id))
  }
}

export function removeItem(r: Resume, m: Mark): Resume {
  switch (m.kind) {
    case 'experience':
      return { ...r, experience: r.experience.filter((e) => e.id !== m.id) }
    case 'bullet':
      return {
        ...r,
        experience: r.experience.map((e) =>
          e.id === m.id ? { ...e, bullets: e.bullets.filter((b) => norm(b) !== norm(m.text)) } : e,
        ),
      }
    case 'project':
      return { ...r, projects: r.projects.filter((p) => p.id !== m.id) }
    case 'achievement':
      return { ...r, achievements: r.achievements.filter((a) => a.id !== m.id) }
    case 'skill':
      return { ...r, skills: r.skills.filter((s) => norm(s) !== norm(m.id)) }
  }
}

/** Human-readable name of the item, for lists and history labels. */
export function describe(r: Resume, m: Mark): string {
  const clip = (s: string) => {
    const t = s.replace(/\*\*/g, '')
    return t.length > 70 ? `${t.slice(0, 67)}…` : t
  }
  switch (m.kind) {
    case 'experience': {
      const e = r.experience.find((x) => x.id === m.id)
      return e ? `${e.role} · ${e.company}` : m.id
    }
    case 'bullet':
      return clip(m.text)
    case 'project':
      return r.projects.find((x) => x.id === m.id)?.name ?? m.id
    case 'achievement':
      return r.achievements.find((x) => x.id === m.id)?.title ?? m.id
    case 'skill':
      return m.id
  }
}

export const KIND_LABEL: Record<Kind, string> = {
  experience: 'Role',
  bullet: 'Bullet',
  project: 'Project',
  achievement: 'Achievement',
  skill: 'Skill',
}
