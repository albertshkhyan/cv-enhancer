/**
 * The part of a CV that AI actions need, in exactly the shape the hosted backend accepts. Phone, email, links and the
 * accent colour never leave for an AI call: they don't change a review or a letter, and they are the most identifying
 * fields. Unknown fields (e.g. from an older imported file) are dropped and missing ones filled, so an honest request
 * passes the server's strict schema. No imports, so the browser bundle can use it too.
 */
export const AI_RESUME_FIELDS = ['name', 'title', 'location', 'summary', 'experience', 'projects', 'skills', 'achievements', 'sections'] as const

type Obj = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const pick = (v: unknown, keys: string[]) => Object.fromEntries(keys.map((k) => [k, str(obj(v)[k])])) as Record<string, string>

export function aiResume(resume: unknown) {
  const r = obj(resume)
  return {
    name: str(r.name),
    title: str(r.title),
    location: str(r.location),
    summary: str(r.summary),
    experience: arr(r.experience).map((e) => ({
      ...pick(e, ['id', 'role', 'company', 'start', 'end', 'location']),
      bullets: arr(obj(e).bullets).map(str),
    })),
    projects: arr(r.projects).map((p) => pick(p, ['id', 'name', 'start', 'end', 'location', 'description'])),
    skills: arr(r.skills).map(str),
    achievements: arr(r.achievements).map((a) => pick(a, ['id', 'title', 'description'])),
    sections: arr(r.sections).map((s) => ({
      ...pick(s, ['id', 'title']),
      column: obj(s).column === 'side' ? 'side' : 'main',
      items: arr(obj(s).items).map((i) => pick(i, ['id', 'title', 'subtitle', 'start', 'end', 'location', 'description'])),
    })),
  }
}
