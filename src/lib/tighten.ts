import type { Tighten } from '../../server/schema'
import type { Resume } from '../data/types'
import { norm } from './suggestions'

/** One line of body text in the preview, in CSS px (font-size 9.6px × line-height 1.38). */
export const LINE_PX = 13.25

/** Applies Claude's tighten edits; edits whose original text no longer matches are skipped. */
export function applyTighten(resume: Resume, changes: Tighten['changes']): { resume: Resume; applied: number } {
  let r = resume
  let applied = 0
  const same = (a: string, b: string) => norm(a) === norm(b)

  for (const c of changes) {
    const before = r
    switch (c.kind) {
      case 'summary':
        if (c.replacement.trim()) r = { ...r, summary: c.replacement }
        break
      case 'bullet':
      case 'removeBullet':
        r = {
          ...r,
          experience: r.experience.map((e) => {
            if (e.id !== c.id) return e
            const idx = e.bullets.findIndex((b) => same(b, c.original))
            if (idx === -1) return e
            const bullets = [...e.bullets]
            if (c.kind === 'removeBullet' || !c.replacement.trim()) bullets.splice(idx, 1)
            else bullets[idx] = c.replacement
            return { ...e, bullets }
          }),
        }
        break
      case 'project':
        if (c.replacement.trim()) {
          r = { ...r, projects: r.projects.map((p) => (p.id === c.id ? { ...p, description: c.replacement } : p)) }
        }
        break
      case 'achievement':
        if (c.replacement.trim()) {
          r = { ...r, achievements: r.achievements.map((a) => (a.id === c.id ? { ...a, description: c.replacement } : a)) }
        }
        break
      case 'removeSkill':
        r = { ...r, skills: r.skills.filter((s) => !same(s, c.original)) }
        break
    }
    if (JSON.stringify(before) !== JSON.stringify(r)) applied++
  }
  return { resume: r, applied }
}
