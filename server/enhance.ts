import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import type { z } from 'zod'
import { estimateCost } from './pricing.ts'
import { CoverLetterSchema, EmailSchema, EnhancementSchema, InterviewSchema, ScoreSchema, TightenSchema } from './schema.ts'
import { appendUsage, readWorkspace, usageSummary, writeWorkspace } from './storage.ts'

const SCORING_RUBRIC = `Scoring rubric for matchScore (0-100), applied to the CV exactly as written:
- 40 pts: coverage of the job's required skills and technologies
- 25 pts: relevance and seniority of experience for the role
- 20 pts: evidence of impact on the job's key responsibilities (scope, metrics, outcomes)
- 15 pts: alignment with the job's terminology (what an ATS keyword match would see)
Be consistent: the same CV and job must get the same score.`

const ENHANCE_PROMPT = `You are an expert technical recruiter and CV writer. You review a candidate's CV (given as JSON) against a job description and suggest changes that improve the match.

Rules:
- Never invent experience, employers, metrics or technologies the CV does not support. You may rephrase, reorder emphasis, and surface things already implied.
- Facts inside <confirmed_facts> were confirmed by the candidate: use them freely in rewrites (they count as CV evidence). If an answer is negative or unsure, do not claim that skill, and do not ask about it again.
- Prefer strong action verbs, concrete scope and impact. Keep each bullet to one or two lines.
- Mirror the job description's terminology where the candidate genuinely has the skill (this helps ATS keyword matching).
- Text uses **double asterisks** for bold; keep that convention in rewritten summary, bullets, project and achievement descriptions, bolding only a few key phrases. The headline is plain text.
- For every rewrite, copy "original" exactly from the CV and use the ids (and 0-based bullet index) from the JSON.
- Be selective: suggest only changes that clearly help.
- Ask questions only when the answer could materially raise the score; never ask what the CV already answers.
- In "review", rate every item exactly once. Use "remove" sparingly: only for content that is irrelevant or outdated for THIS job and dilutes the CV (e.g. unrelated tools, old junior-level duties). A skill duplicated by another skill is "remove". Rate the CV as written, before your suggested rewrites.

${SCORING_RUBRIC}`

const SCORE_PROMPT = `You are an expert technical recruiter. Score how well the candidate's CV (given as JSON) matches the job description.

${SCORING_RUBRIC}`

const COVER_PROMPT = `You are an expert career writer. Write a cover letter for the candidate (CV given as JSON) applying to the job described.

Rules:
- 250-350 words in 3-4 paragraphs: why this role and company, the 2-3 most relevant achievements from the CV tied to the job's needs, and a short confident close.
- Use only facts from the CV. Never invent employers, metrics, technologies or knowledge of the company beyond what the job description says.
- Sound like a real, specific person: no clichés ("I am writing to express my interest", "passionate team player"), no flattery, no repetition of the CV line by line.
- Plain text only, no markdown or ** markers.
- Follow the requested tone and any notes from the candidate.`

const TIGHTEN_PROMPT = `You are an expert CV editor. The candidate's CV (given as JSON) runs past one A4 page. Make it fit.

Rules:
- Free slightly more space than the overflow you are told (a margin of 2 lines), but no more than needed.
- Cut in this order: items rated "remove" in <review>, then items rated "optional", then tighten the wording of long bullets and descriptions (a main-column line holds about 95 characters).
- Never remove a whole role, project or achievement; never remove or weaken content that matches the job description (if given).
- Keep metrics, technologies and the job's keywords; cut filler words, duplicates and generic phrases instead.
- Keep the **double asterisk** bold markup convention. Never invent anything.
- For every change, copy "original" exactly from the CV.`

const INTERVIEW_PROMPT = `You are an experienced interview coach for software engineers. Prepare the candidate (CV given as JSON) for an interview for the job described.

Rules:
- Base every suggested answer only on the CV and <confirmed_facts>. Never invent projects, numbers or experience.
- Where the candidate lacks something the job needs (see <gaps>), write an honest answer that bridges from related experience and shows how they would close the gap.
- Behavioral answers follow STAR (situation, task, action, result) and stay concrete.
- Write answers in the first person, in natural spoken English, not CV phrasing.`

const EMAIL_PROMPT = `You write short, professional job-search emails for the candidate (CV given as JSON).

Rules:
- Under 150 words, warm but not pushy, specific to the company and role; no clichés or flattery.
- follow-up: polite check-in after applying with no response; restate fit in one sentence.
- thank-you: sent within a day after an interview; mention something specific from <notes> if given.
- check-in: after an interview with no response for a while; ask about next steps.
- Use only facts from the CV and notes. Sign with the candidate's name. Plain text.`

let client: Anthropic | null = null

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

const cvBlock = (resume: unknown, jobDescription: string) =>
  `<cv_json>\n${JSON.stringify(resume, null, 2)}\n</cv_json>` +
  (jobDescription.trim() ? `\n\n<job_description>\n${jobDescription}\n</job_description>` : '')

function factsBlock(facts: unknown): string {
  if (!Array.isArray(facts) || facts.length === 0) return ''
  const lines = facts
    .filter((f): f is { question: string; answer: string } => typeof f?.question === 'string' && typeof f?.answer === 'string')
    .map((f) => `Q: ${f.question}\nA: ${f.answer}`)
  return lines.length ? `\n\n<confirmed_facts>\n${lines.join('\n\n')}\n</confirmed_facts>` : ''
}

const tag = (name: string, value: unknown) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
    ? ''
    : `\n\n<${name}>\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}\n</${name}>`

interface Spec {
  schema: z.ZodObject<z.ZodRawShape>
  system: string
  content: string
}

const job = (b: Record<string, unknown>) => String(b.jobDescription ?? '')

/** Each route builds one structured request. `needsJob` routes reject an empty job description. */
const routes: Record<string, { needsJob: boolean; spec: (b: Record<string, unknown>) => Spec }> = {
  '/api/enhance': {
    needsJob: true,
    spec: (b) => ({ schema: EnhancementSchema, system: ENHANCE_PROMPT, content: cvBlock(b.resume, job(b)) + factsBlock(b.facts) }),
  },
  '/api/score': {
    needsJob: true,
    spec: (b) => ({ schema: ScoreSchema, system: SCORE_PROMPT, content: cvBlock(b.resume, job(b)) }),
  },
  '/api/cover-letter': {
    needsJob: true,
    spec: (b) => ({
      schema: CoverLetterSchema,
      system: COVER_PROMPT,
      content: cvBlock(b.resume, job(b)) + tag('tone', String(b.tone || 'professional')) + tag('candidate_notes', b.notes),
    }),
  },
  '/api/tighten': {
    needsJob: false,
    spec: (b) => ({
      schema: TightenSchema,
      system: TIGHTEN_PROMPT,
      content:
        cvBlock(b.resume, job(b)) + tag('overflow', `About ${Number(b.overflowLines) || 3} lines too long.`) + tag('review', b.review),
    }),
  },
  '/api/interview': {
    needsJob: true,
    spec: (b) => ({
      schema: InterviewSchema,
      system: INTERVIEW_PROMPT,
      content: cvBlock(b.resume, job(b)) + factsBlock(b.facts) + tag('gaps', b.gaps),
    }),
  },
  '/api/email': {
    needsJob: false,
    spec: (b) => ({
      schema: EmailSchema,
      system: EMAIL_PROMPT,
      content:
        cvBlock(b.resume, job(b)) +
        tag('email_type', String(b.kind || 'follow-up')) +
        tag('application', b.application) +
        tag('today', new Date().toISOString().slice(0, 10)) +
        tag('notes', b.notes),
    }),
  },
}

function errorMessage(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return 'Anthropic credentials are invalid or expired. Run `ant auth login` (or set ANTHROPIC_API_KEY in .env.local) and restart the dev server.'
  }
  if (error instanceof Anthropic.RateLimitError) return 'Rate limited by the Anthropic API. Wait a moment and retry.'
  if (error instanceof Anthropic.APIError) return `Anthropic API error: ${error.message}`
  const message = error instanceof Error ? error.message : String(error)
  // The SDK throws a plain (non-API) error when no credentials are configured at all.
  if (/authentication method/i.test(message)) {
    return 'No Anthropic credentials found. Run `ant auth login` (or set ANTHROPIC_API_KEY in .env.local) and restart the dev server.'
  }
  return message
}

/**
 * Streams one Claude call as NDJSON lines:
 *   {type:"progress", phase:"thinking"|"writing", field?, chars?}  … then
 *   {type:"result", data, meta:{cost, seconds, model, inputTokens, outputTokens}}  or  {type:"error", error}
 */
async function handle(url: string, req: IncomingMessage, res: ServerResponse) {
  const route = routes[url]
  let body: Record<string, unknown>
  try {
    body = await readJson(req)
  } catch {
    return send(res, 400, { error: 'Invalid JSON body' })
  }
  if (!body.resume || (route.needsJob && !job(body).trim())) {
    return send(res, 400, { error: route.needsJob ? 'Both resume and jobDescription are required' : 'resume is required' })
  }

  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' })
  const write = (line: unknown) => res.write(`${JSON.stringify(line)}\n`)
  const { schema, system, content } = route.spec(body)
  const fields = Object.keys(schema.shape)
  const started = Date.now()

  try {
    client ??= new Anthropic()
    const stream = client.beta.messages.stream({
      model: 'claude-opus-5-5',
      max_tokens: 64000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high', format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: 'user', content }],
    })
    // Stop generating (and paying) if the browser goes away.
    res.on('close', () => !res.writableFinished && stream.abort())

    write({ type: 'progress', phase: 'thinking' })
    let lastSent = 0
    stream.on('text', (_delta, snapshot) => {
      const now = Date.now()
      if (now - lastSent < 300) return
      lastSent = now
      // The top-level field being written is the one whose key appears last in the JSON so far.
      let field = ''
      let at = -1
      for (const f of fields) {
        const i = snapshot.lastIndexOf(`"${f}"`)
        if (i > at) [at, field] = [i, f]
      }
      write({ type: 'progress', phase: 'writing', field, chars: snapshot.length })
    })

    const message = await stream.finalMessage()
    const seconds = Math.round((Date.now() - started) / 1000)
    const cost = estimateCost(message.model, message.usage)
    void appendUsage({
      at: Date.now(),
      route: url,
      model: message.model,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cost,
      seconds,
    }).catch(() => {})

    if (message.stop_reason === 'refusal') {
      write({ type: 'error', error: 'Claude declined this request. Try editing the job description.' })
    } else if (message.stop_reason === 'max_tokens' || !message.parsed_output) {
      write({ type: 'error', error: 'The response was incomplete. Please try again.' })
    } else {
      write({
        type: 'result',
        data: message.parsed_output,
        meta: { cost, seconds, model: message.model, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
      })
    }
  } catch (error) {
    if (!res.writableEnded) write({ type: 'error', error: errorMessage(error) })
  } finally {
    res.end()
  }
}

/** GET returns data/workspace.json (or null); PUT saves it. */
async function handleWorkspace(req: IncomingMessage, res: ServerResponse) {
  try {
    if (req.method === 'GET') return send(res, 200, { workspace: await readWorkspace() })
    if (req.method === 'PUT') return send(res, 200, await writeWorkspace(await readJson(req)))
    send(res, 405, { error: 'Method not allowed' })
  } catch (error) {
    send(res, 400, { error: error instanceof Error ? error.message : String(error) })
  }
}

/** Adds the /api/* routes to the Vite dev and preview servers, keeping credentials server-side. */
export function claudeEnhancer(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url === '/api/workspace') return void handleWorkspace(req, res)
    if (req.url === '/api/usage' && req.method === 'GET') {
      return void usageSummary().then((u) => send(res, 200, u), (e) => send(res, 500, { error: String(e) }))
    }
    if (req.method === 'POST' && req.url && routes[req.url]) return void handle(req.url, req, res)
    next()
  }
  return {
    name: 'claude-enhancer',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  }
}
