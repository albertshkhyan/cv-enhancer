import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { estimateCost } from './pricing.ts'
import { buildSpec, fieldOf, routes } from './prompts.ts'
import { appendUsage, deleteWorkspace, readIndex, readWorkspace, usageSummary, writeIndex, writeWorkspace } from './storage.ts'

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

function errorMessage(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return 'Anthropic credentials are invalid or expired. Run `ant auth login` (or set ANTHROPIC_API_KEY in .env.local) and restart the dev server.'
  }
  if (error instanceof Anthropic.RateLimitError) return 'Rate limited by the Anthropic API. Wait a moment and retry.'
  if (error instanceof Anthropic.APIError) return `Anthropic API error: ${error.message}`
  if (error instanceof Anthropic.AnthropicError && /parse structured output/i.test(error.message)) {
    return 'Claude’s answer didn’t match the expected format. Please try again.'
  }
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
  let body: Record<string, unknown>
  try {
    body = await readJson(req)
  } catch {
    return send(res, 400, { error: 'Invalid JSON body' })
  }
  const spec = buildSpec(url, body)
  if ('error' in spec) return send(res, 400, { error: spec.error })

  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' })
  const write = (line: unknown) => res.write(`${JSON.stringify(line)}\n`)
  const { schema, system, content } = spec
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
      write({ type: 'progress', phase: 'writing', field: fieldOf(snapshot, fields), chars: snapshot.length })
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

/**
 * /api/workspace[?id=…]: GET returns that workspace's file (or null), PUT saves it, DELETE moves it to data/backups/.
 * No id is the main workspace (data/workspace.json); other ids live in data/workspaces/<id>.json.
 * /api/workspaces: GET/PUT the list of workspace tabs (names, which are open).
 */
async function handleWorkspace(req: IncomingMessage, res: ServerResponse, id: string | null) {
  try {
    if (req.method === 'GET') return send(res, 200, { workspace: await readWorkspace(id) })
    if (req.method === 'PUT') return send(res, 200, await writeWorkspace(await readJson(req), id))
    if (req.method === 'DELETE' && id) return send(res, 200, await deleteWorkspace(id))
    send(res, 405, { error: 'Method not allowed' })
  } catch (error) {
    send(res, 400, { error: error instanceof Error ? error.message : String(error) })
  }
}

async function handleIndex(req: IncomingMessage, res: ServerResponse) {
  try {
    if (req.method === 'GET') return send(res, 200, { index: await readIndex() })
    if (req.method === 'PUT') return send(res, 200, await writeIndex(await readJson(req)))
    send(res, 405, { error: 'Method not allowed' })
  } catch (error) {
    send(res, 400, { error: error instanceof Error ? error.message : String(error) })
  }
}

/** Adds the /api/* routes to the Vite dev and preview servers, keeping credentials server-side. */
export function claudeEnhancer(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname === '/api/workspace') return void handleWorkspace(req, res, url.searchParams.get('id'))
    if (url.pathname === '/api/workspaces') return void handleIndex(req, res)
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
