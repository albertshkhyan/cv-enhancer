/**
 * The only AI actions the hosted backend runs, each with a strict request schema and server-chosen limits.
 * The browser picks an action and sends documents; it never picks the model, prompt, token limit or tools.
 */
import { z } from 'zod'
import { routes } from '../prompts.js'

const text = (max: number) => z.string().max(max)
const id = text(80)

/** The AI fields of a CV (see server/redact.ts); contact details are never accepted here. */
const ResumeInput = z
  .object({
    name: text(120),
    title: text(200),
    location: text(200),
    summary: text(3000),
    experience: z
      .array(
        z.strictObject({
          id,
          role: text(200),
          company: text(200),
          start: text(40),
          end: text(40),
          location: text(200),
          bullets: z.array(text(1200)).max(20),
        }),
      )
      .max(25),
    projects: z
      .array(z.strictObject({ id, name: text(200), start: text(40), end: text(40), location: text(200), description: text(2000) }))
      .max(20),
    skills: z.array(text(80)).max(120),
    achievements: z.array(z.strictObject({ id, title: text(200), description: text(1200) })).max(20),
    sections: z
      .array(
        z.strictObject({
          id,
          title: text(120),
          column: z.enum(['main', 'side']),
          items: z
            .array(
              z.strictObject({
                id,
                title: text(200),
                subtitle: text(200),
                start: text(40),
                end: text(40),
                location: text(200),
                description: text(1200),
              }),
            )
            .max(30),
        }),
      )
      .max(10),
  })
  .strict()

const JobDescription = text(20_000)
const Facts = z.array(z.strictObject({ question: text(500), answer: text(1000) })).max(20)

const ReviewInput = z
  .array(
    z.strictObject({
      kind: z.enum(['experience', 'bullet', 'project', 'achievement', 'skill']),
      id: text(200),
      text: text(1200),
      status: z.enum(['strong', 'optional', 'remove']),
      reason: text(400),
    }),
  )
  .max(400)

const ApplicationInput = z.strictObject({
  status: z.enum(['draft', 'applied', 'interview', 'offer', 'rejected']),
  company: text(200),
  role: text(200),
  url: text(500),
  appliedAt: text(40),
  followedUpAt: text(40),
  notes: text(4000),
})

export interface ActionDef {
  route: string
  input: z.ZodType<Record<string, unknown>>
  /** Output token cap (thinking counts toward it). */
  maxTokens: number
  /** Total time allowed for the Anthropic call. */
  timeoutMs: number
  effort: 'low' | 'medium' | 'high'
}

/**
 * Limits per action. Short actions keep the 4,096-token / 30-second defaults; the long structured ones are documented
 * exceptions (SECURITY.md): a full analysis writes a ~4k-token answer after thinking at high effort.
 */
export const ACTIONS: Record<string, ActionDef> = {
  enhance: {
    route: '/api/enhance',
    input: z.strictObject({ resume: ResumeInput, jobDescription: JobDescription.min(1), facts: Facts.optional() }),
    maxTokens: 16_000,
    timeoutMs: 120_000,
    effort: 'high',
  },
  score: {
    route: '/api/score',
    input: z.strictObject({ resume: ResumeInput, jobDescription: JobDescription.min(1) }),
    maxTokens: 4_096,
    timeoutMs: 30_000,
    effort: 'medium',
  },
  'cover-letter': {
    route: '/api/cover-letter',
    input: z.strictObject({
      resume: ResumeInput,
      jobDescription: JobDescription.min(1),
      tone: z.enum(['professional', 'warm', 'concise', 'enthusiastic']).optional(),
      notes: text(2000).optional(),
    }),
    maxTokens: 8_192,
    timeoutMs: 90_000,
    effort: 'high',
  },
  tighten: {
    route: '/api/tighten',
    input: z.strictObject({
      resume: ResumeInput,
      jobDescription: JobDescription.optional(),
      overflowLines: z.number().int().min(0).max(80),
      review: ReviewInput.optional(),
    }),
    maxTokens: 8_192,
    timeoutMs: 90_000,
    effort: 'high',
  },
  interview: {
    route: '/api/interview',
    input: z.strictObject({
      resume: ResumeInput,
      jobDescription: JobDescription.min(1),
      facts: Facts.optional(),
      gaps: z.array(text(600)).max(80).optional(),
    }),
    maxTokens: 16_000,
    timeoutMs: 120_000,
    effort: 'high',
  },
  email: {
    route: '/api/email',
    input: z.strictObject({
      resume: ResumeInput,
      jobDescription: JobDescription.optional(),
      kind: z.enum(['follow-up', 'thank-you', 'check-in']),
      application: ApplicationInput.optional(),
      notes: text(2000).optional(),
    }),
    maxTokens: 4_096,
    timeoutMs: 30_000,
    effort: 'low',
  },
}

// Every action maps to a prompt route, and every prompt route has an action (checked once at load).
for (const a of Object.values(ACTIONS)) if (!routes[a.route]) throw new Error(`No prompt for ${a.route}`)

export const RequestBody = z.strictObject({
  action: z.enum(Object.keys(ACTIONS) as [string, ...string[]]),
  input: z.record(z.string(), z.unknown()),
  /** A random id per click, so a double submit of the same click is refused. */
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
})
