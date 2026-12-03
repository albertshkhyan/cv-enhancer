import type { Enhancement } from '../../server/schema'
import type { Resume } from '../data/types'

export type Section = 'headline' | 'summary' | 'bullet' | 'project' | 'achievement' | 'skillsOrder' | 'skillAdd'

export interface Suggestion {
  key: string
  section: Section
  /** Where it applies, e.g. "Senior Mobile Engineer · Northwind Labs". */
  where?: string
  original?: string
  /** Claude's proposed text; the user may edit it before applying. */
  text: string
  reason?: string
  editable: boolean
  isApplied: (r: Resume, text: string) => boolean
  apply: (r: Resume, text: string) => Resume
}

export const norm = (s: string) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
const same = (a: string, b: string) => norm(a) === norm(b)

function orderedSkills(skills: string[], order: string[]): string[] {
  const picked: string[] = []
  for (const name of order) {
    const match = skills.find((s) => same(s, name) && !picked.includes(s))
    if (match) picked.push(match)
  }
  return [...picked, ...skills.filter((s) => !picked.includes(s))]
}

/**
 * Builds the list of suggestions. `resume` is the CV as it was when analyzed, so a suggestion stays
 * listed (shown as applied) after it is applied. Tolerates results saved by older versions of the app.
 */
export function buildSuggestions(result: Enhancement, resume: Resume): Suggestion[] {
  const list: Suggestion[] = []
  const expName = (id: string) => {
    const e = resume.experience.find((x) => x.id === id)
    return e ? `${e.role} · ${e.company}` : id
  }

  if (result.rewrittenHeadline && !same(result.rewrittenHeadline, resume.title)) {
    list.push({
      key: 'headline',
      section: 'headline',
      original: resume.title,
      text: result.rewrittenHeadline,
      reason: result.headlineReason,
      editable: true,
      isApplied: (r, t) => same(r.title, t),
      apply: (r, t) => ({ ...r, title: t }),
    })
  }

  if (result.rewrittenSummary) {
    list.push({
      key: 'summary',
      section: 'summary',
      text: result.rewrittenSummary,
      editable: true,
      isApplied: (r, t) => same(r.summary, t),
      apply: (r, t) => ({ ...r, summary: t }),
    })
  }

  ;(result.bulletSuggestions ?? []).forEach((b, i) => {
    list.push({
      key: `bullet:${b.experienceId}:${b.bulletIndex}:${i}`,
      section: 'bullet',
      where: expName(b.experienceId),
      original: b.original,
      text: b.improved,
      reason: b.reason,
      editable: true,
      isApplied: (r, t) => r.experience.find((e) => e.id === b.experienceId)?.bullets.some((x) => same(x, t)) ?? false,
      apply: (r, t) => ({
        ...r,
        experience: r.experience.map((exp) => {
          if (exp.id !== b.experienceId) return exp
          let idx = exp.bullets.findIndex((x) => same(x, b.original))
          if (idx === -1) idx = b.bulletIndex
          if (idx < 0 || idx >= exp.bullets.length) return exp
          const bullets = [...exp.bullets]
          bullets[idx] = t
          return { ...exp, bullets }
        }),
      }),
    })
  })

  ;(result.projectSuggestions ?? []).forEach((p, i) => {
    list.push({
      key: `project:${p.id}:${i}`,
      section: 'project',
      where: resume.projects.find((x) => x.id === p.id)?.name ?? p.id,
      original: p.original,
      text: p.improved,
      reason: p.reason,
      editable: true,
      isApplied: (r, t) => same(r.projects.find((x) => x.id === p.id)?.description ?? '', t),
      apply: (r, t) => ({ ...r, projects: r.projects.map((x) => (x.id === p.id ? { ...x, description: t } : x)) }),
    })
  })

  ;(result.achievementSuggestions ?? []).forEach((a, i) => {
    list.push({
      key: `achievement:${a.id}:${i}`,
      section: 'achievement',
      where: resume.achievements.find((x) => x.id === a.id)?.title ?? a.id,
      original: a.original,
      text: a.improved,
      reason: a.reason,
      editable: true,
      isApplied: (r, t) => same(r.achievements.find((x) => x.id === a.id)?.description ?? '', t),
      apply: (r, t) => ({ ...r, achievements: r.achievements.map((x) => (x.id === a.id ? { ...x, description: t } : x)) }),
    })
  })

  const order = result.skillsOrder ?? []
  if (order.length) {
    const reordered = orderedSkills(resume.skills, order)
    const changed = reordered.some((s, i) => s !== resume.skills[i])
    if (changed) {
      list.push({
        key: 'skillsOrder',
        section: 'skillsOrder',
        text: reordered.slice(0, 10).join(', '),
        editable: false,
        isApplied: (r) => orderedSkills(r.skills, order).every((s, i) => s === r.skills[i]),
        apply: (r) => ({ ...r, skills: orderedSkills(r.skills, order) }),
      })
    }
  }

  for (const skill of result.skillsToAdd ?? []) {
    list.push({
      key: `skill:${skill}`,
      section: 'skillAdd',
      text: skill,
      editable: false,
      isApplied: (r) => r.skills.some((s) => same(s, skill)),
      apply: (r) => ({ ...r, skills: [...r.skills, skill] }),
    })
  }

  return list
}

/** Applies every not-yet-applied suggestion in order; returns the new CV and how many were applied. */
export function applyAll(list: Suggestion[], resume: Resume, textFor: (s: Suggestion) => string) {
  let r = resume
  let count = 0
  for (const s of list) {
    const t = textFor(s)
    if (!s.isApplied(r, t)) {
      r = s.apply(r, t)
      count++
    }
  }
  return { resume: r, count }
}
