import { z } from 'zod'

const rewrite = (idDescription: string) =>
  z.object({
    id: z.string().describe(idDescription),
    original: z.string().describe('Copied exactly from the CV'),
    improved: z.string(),
    reason: z.string(),
  })

export const EnhancementSchema = z.object({
  matchScore: z.number().describe('0-100 score of the CV as currently written, using the scoring rubric'),
  assessment: z.string().describe('2-3 sentence overall assessment of fit, strengths and gaps'),
  missingKeywords: z
    .array(z.object({ keyword: z.string(), reason: z.string() }))
    .describe('Important skills/terms from the job description that are absent or under-emphasized in the CV'),
  questions: z
    .array(z.object({ question: z.string(), why: z.string() }))
    .describe(
      'Up to 5 short questions for the candidate whose answers would let you write a stronger, truthful CV: whether they have a required skill the CV does not show, or a missing metric (users, scale, % improvement). Empty if nothing important is unknown.',
    ),
  rewrittenHeadline: z.string().describe('Headline (job title line under the name) tailored to the role; may equal the current one'),
  headlineReason: z.string(),
  rewrittenSummary: z.string().describe('Improved CV summary tailored to the job, using **bold** markup for key phrases'),
  bulletSuggestions: z
    .array(
      z.object({
        experienceId: z.string().describe('The id of the experience entry this bullet belongs to'),
        bulletIndex: z.number().int().describe('0-based index of the bullet within that experience'),
        original: z.string(),
        improved: z.string(),
        reason: z.string(),
      }),
    )
    .describe('Rewrites of existing bullets that would most improve the match; only bullets worth changing'),
  projectSuggestions: z
    .array(rewrite('The id of the project'))
    .describe('Rewrites of project descriptions worth changing; may be empty'),
  achievementSuggestions: z
    .array(rewrite('The id of the key achievement'))
    .describe('Rewrites of key achievement descriptions worth changing; may be empty'),
  skillsOrder: z
    .array(z.string())
    .describe("Every existing skill exactly as written in the CV, reordered so the job's must-haves come first"),
  skillsToAdd: z
    .array(z.string())
    .describe('Skills to add to the Skills section, only ones the CV evidence supports'),
  tips: z.array(z.string()).describe('Other concrete, short recommendations'),
  review: z
    .array(
      z.object({
        kind: z.enum(['experience', 'bullet', 'project', 'achievement', 'skill']),
        id: z.string().describe('experience/project/achievement id; for a bullet, its experience id; for a skill, the skill exactly as written'),
        text: z.string().describe('For a bullet, the bullet copied exactly; otherwise empty string'),
        status: z.enum(['strong', 'optional', 'remove']),
        reason: z.string().describe('Max 15 words, specific to this job'),
      }),
    )
    .describe(
      'A rating for EVERY experience entry, bullet, project, key achievement and skill in the CV as written: strong = clearly relevant to this job, keep; optional = tangential, keep only if space allows; remove = irrelevant or outdated for this job and takes space from stronger content.',
    ),
})

export type Enhancement = z.infer<typeof EnhancementSchema>
export type ReviewItem = Enhancement['review'][number]

export const CoverLetterSchema = z.object({
  company: z.string().describe('Company name from the job description, or empty string if unknown'),
  role: z.string().describe('Job title from the job description'),
  greeting: z.string().describe('e.g. "Dear Hiring Team," or "Dear <name>," when the posting names a person'),
  paragraphs: z.array(z.string()).describe('3-4 body paragraphs, plain text, no markdown'),
  closing: z.string().describe('Sign-off line such as "Kind regards,"'),
})

export type CoverLetter = z.infer<typeof CoverLetterSchema>

export const ScoreSchema = z.object({
  matchScore: z.number().describe('0-100 score of the CV as currently written, using the scoring rubric'),
  note: z.string().describe('One sentence: the biggest remaining gap, or what now matches well'),
})

export type Score = z.infer<typeof ScoreSchema>

export const TightenSchema = z.object({
  changes: z
    .array(
      z.object({
        kind: z.enum(['summary', 'bullet', 'project', 'achievement', 'removeBullet', 'removeSkill']),
        id: z
          .string()
          .describe('Experience id for bullet/removeBullet, project or achievement id, empty string for summary and removeSkill'),
        original: z.string().describe('The exact current text being shortened or removed (for removeSkill, the skill)'),
        replacement: z.string().describe('The shortened text; empty string for removals'),
        reason: z.string().describe('Max 10 words'),
      }),
    )
    .describe('Edits that together free slightly more space than needed'),
  note: z.string().describe('One sentence summary of what was cut'),
})

export type Tighten = z.infer<typeof TightenSchema>

export const InterviewSchema = z.object({
  pitch: z.string().describe('A 60-90 second first-person answer to "Tell me about yourself", tailored to this job'),
  questions: z
    .array(
      z.object({
        category: z.enum(['technical', 'behavioral', 'role', 'gap']),
        question: z.string(),
        whyTheyAsk: z.string().describe('Max 20 words'),
        suggestedAnswer: z
          .string()
          .describe('First-person answer built only from the CV and confirmed facts; STAR structure for behavioral; under 130 words'),
      }),
    )
    .describe('10-14 likely questions: technical, behavioral, role-specific, and gap questions about weak spots'),
  questionsToAsk: z.array(z.string()).describe('4-6 sharp questions the candidate can ask the interviewer'),
})

export type Interview = z.infer<typeof InterviewSchema>

export const EmailSchema = z.object({
  subject: z.string(),
  body: z.string().describe('Plain text email body with greeting and sign-off, under 150 words'),
})

export type Email = z.infer<typeof EmailSchema>
