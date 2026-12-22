import './jitless' // first: before the schemas below are built
import { z } from 'zod'
import { estimateCost } from '../../../server/pricing'
import { buildSpec, fieldOf, type Spec } from '../../../server/prompts'
import type { CallMeta, Progress } from '../api'
import { PROVIDERS, type AiSettings, type Provider } from './settings'

/*
 * "Bring your own key": runs one AI route from the browser, straight to the provider, with the user's key.
 * Same prompts and schemas as the local server (server/prompts.ts), so every panel gets the same structured result.
 * The Anthropic SDK is loaded only when a Claude key is used, so the app's first load stays as small as before.
 */

type OnProgress = (p: Omit<Progress, 'startedAt'>) => void

export class KeyError extends Error {}

/** Throttle progress updates to one every 300 ms, like the server stream. */
function throttled(onProgress: OnProgress, fields: string[]) {
  let last = 0
  return (snapshot: string) => {
    const now = Date.now()
    if (now - last < 300) return
    last = now
    onProgress({ phase: 'writing', field: fieldOf(snapshot, fields), chars: snapshot.length })
  }
}

export async function callInBrowser<T>(
  url: string,
  body: Record<string, unknown>,
  settings: AiSettings,
  onProgress: OnProgress,
  signal: AbortSignal,
): Promise<{ data: T; meta: CallMeta }> {
  const spec = buildSpec(url, body)
  if ('error' in spec) throw new Error(spec.error)
  const key = settings.keys[settings.provider].trim()
  const model = settings.models[settings.provider]
  const started = Date.now()
  const run = settings.provider === 'anthropic' ? callAnthropic : callOpenAi
  const out = await run(spec, key, model, onProgress, signal)
  const seconds = Math.round((Date.now() - started) / 1000)
  const meta: CallMeta = { cost: out.cost, seconds, model: out.model, inputTokens: out.inputTokens, outputTokens: out.outputTokens }
  logUsage({ at: Date.now(), route: url, model: out.model, cost: out.cost })
  return { data: out.data as T, meta }
}

interface Out {
  data: unknown
  model: string
  inputTokens: number
  outputTokens: number
  cost: number
}

// ---------------------------------------------------------------- Anthropic

async function callAnthropic(spec: Spec, apiKey: string, model: string, onProgress: OnProgress, signal: AbortSignal): Promise<Out> {
  const [{ default: Anthropic }, { betaZodOutputFormat }] = await Promise.all([
    import('@anthropic-ai/sdk'),
    import('@anthropic-ai/sdk/helpers/beta/zod'),
  ])
  // The key belongs to the person using this browser and is sent only to api.anthropic.com.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1 })
  const fields = Object.keys(spec.schema.shape)
  const base = {
    model,
    max_tokens: 64000,
    output_config: { effort: 'high' as const, format: betaZodOutputFormat(spec.schema) },
    system: spec.system,
    messages: [{ role: 'user' as const, content: spec.content }],
  }
  // Server-side refusal fallbacks exist for Opus and Sonnet, not for Haiku.
  const params = model.startsWith('claude-haiku')
    ? base
    : { ...base, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }

  try {
    const stream = client.beta.messages.stream(params, { signal })
    onProgress({ phase: 'thinking' })
    const progress = throttled(onProgress, fields)
    stream.on('text', (_delta, snapshot) => progress(snapshot))
    const message = await stream.finalMessage()
    const cost = estimateCost(message.model, message.usage)
    const out = { model: message.model, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens, cost }
    const stop = message.stop_reason as string | null
    if (stop === 'refusal') throw new Error('Claude declined this request. Try editing the job description.')
    if (stop === 'schema_enforcement_failed') throw new Error('Claude’s answer didn’t match the expected format. Please try again.')
    if (stop === 'max_tokens' || !message.parsed_output) throw new Error('The response was incomplete. Please try again.')
    return { ...out, data: message.parsed_output }
  } catch (error) {
    throw anthropicError(error, Anthropic)
  }
}

function anthropicError(error: unknown, Anthropic: typeof import('@anthropic-ai/sdk').default): Error {
  if (error instanceof Anthropic.AuthenticationError)
    return new KeyError('Anthropic rejected this API key. Check or replace it in AI settings.')
  if (error instanceof Anthropic.PermissionDeniedError)
    return new KeyError(`This Anthropic key isn’t allowed to use that model: ${error.message}`)
  if (error instanceof Anthropic.RateLimitError) return new Error('Rate limited by the Anthropic API. Wait a moment and retry.')
  if (error instanceof Anthropic.APIConnectionError)
    return new Error('Couldn’t reach api.anthropic.com. Check your connection (or an ad blocker) and retry.')
  if (error instanceof Anthropic.APIError) return new Error(`Anthropic API error: ${error.message}`)
  // The SDK validates the structured answer against the schema; its error lists every field, which helps nobody here.
  if (error instanceof Anthropic.AnthropicError && /parse structured output/i.test(error.message))
    return new Error('Claude’s answer didn’t match the expected format. Please try again.')
  return error instanceof Error ? error : new Error(String(error))
}

// ---------------------------------------------------------------- OpenAI

/** OpenAI strict structured outputs: every object closed and fully required (zod's output mode), no unsupported keywords. */
export function openAiSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'output' }) as Record<string, unknown>
  const clean = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(clean)
    if (!node || typeof node !== 'object') return node
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node)) {
      if (k === '$schema') continue
      // z.int() adds the JS safe-integer range; it says nothing here.
      if ((k === 'minimum' || k === 'maximum') && Math.abs(v as number) === Number.MAX_SAFE_INTEGER) continue
      out[k] = clean(v)
    }
    if (out.type === 'object') out.additionalProperties = false
    return out
  }
  return clean(json) as Record<string, unknown>
}

async function callOpenAi(spec: Spec, apiKey: string, model: string, onProgress: OnProgress, signal: AbortSignal): Promise<Out> {
  let res: Response
  try {
    res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        instructions: spec.system,
        input: [{ role: 'user', content: spec.content }],
        text: { format: { type: 'json_schema', name: 'result', strict: true, schema: openAiSchema(spec.schema) } },
        stream: true,
        store: false,
      }),
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error('Couldn’t reach api.openai.com. Check your connection (or an ad blocker) and retry.')
  }
  if (!res.ok || !res.body) {
    const detail = await res.json().catch(() => null)
    const message: string = detail?.error?.message ?? `Request failed (${res.status})`
    if (res.status === 401) throw new KeyError('OpenAI rejected this API key. Check or replace it in AI settings.')
    if (res.status === 403) throw new KeyError(`This OpenAI key can’t use that model: ${message}`)
    if (res.status === 429) throw new Error(`OpenAI: ${message}`)
    throw new Error(`OpenAI API error: ${message}`)
  }

  onProgress({ phase: 'thinking' })
  const fields = Object.keys(spec.schema.shape)
  const progress = throttled(onProgress, fields)
  let text = ''
  let refused = false
  // A holder object: TypeScript doesn't track assignments made inside the event handler below.
  const got: { final: { model?: string; usage?: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number } } } | null } = { final: null }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const handle = (data: string) => {
    if (!data || data === '[DONE]') return
    const event = JSON.parse(data)
    switch (event.type) {
      case 'response.output_text.delta':
        text += event.delta
        progress(text)
        break
      case 'response.refusal.delta':
        refused = true
        break
      case 'response.completed':
        got.final = event.response
        break
      case 'response.incomplete':
        throw new Error(`The response was incomplete (${event.response?.incomplete_details?.reason ?? 'unknown reason'}). Please try again.`)
      case 'response.failed':
        throw new Error(`OpenAI API error: ${event.response?.error?.message ?? 'the response failed'}`)
      case 'error':
        throw new Error(`OpenAI API error: ${event.message ?? event.error?.message ?? 'stream error'}`)
    }
  }
  // Server-sent events are separated by a blank line; the JSON is on the "data:" lines. Line ends may be CRLF.
  const handleBlock = (block: string) =>
    handle(
      block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('\n'),
    )
  const drain = () => {
    buffer = buffer.replace(/\r\n?/g, '\n')
    let sep: number
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, sep)
      buffer = buffer.slice(sep + 2)
      handleBlock(block)
    }
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      drain()
    }
    buffer += decoder.decode()
    drain()
    if (buffer.trim()) handleBlock(buffer) // a last event without the closing blank line
  } finally {
    // On an error event or a parse failure, stop downloading the rest of the stream.
    void reader.cancel().catch(() => undefined)
  }

  const done = got.final
  if (refused) throw new Error('GPT declined this request. Try editing the job description.')
  if (!done) throw new Error('The connection closed before the answer finished. Please try again.')
  const usage = done.usage ?? { input_tokens: 0, output_tokens: 0 }
  const cached = usage.input_tokens_details?.cached_tokens ?? 0
  const usedModel = done.model ?? model
  const cost = estimateCost(usedModel, {
    input_tokens: usage.input_tokens - cached,
    output_tokens: usage.output_tokens,
    cache_read_input_tokens: cached,
  })
  let data: unknown
  try {
    data = spec.schema.parse(JSON.parse(text))
  } catch {
    throw new Error('GPT’s answer didn’t match the expected format. Please try again.')
  }
  return { data, model: usedModel, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, cost }
}

// ---------------------------------------------------------------- key check (free: lists models, generates nothing)

export async function checkKey(provider: Provider, key: string): Promise<string> {
  const k = key.trim()
  if (provider === 'anthropic') {
    const { default: Anthropic } = await import('@anthropic-ai/sdk')
    const client = new Anthropic({ apiKey: k, dangerouslyAllowBrowser: true, maxRetries: 0 })
    try {
      await client.models.list({ limit: 1 })
      return 'The key works.'
    } catch (error) {
      throw anthropicError(error, Anthropic)
    }
  }
  let res: Response
  try {
    res = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${k}` } })
  } catch {
    throw new Error(`Couldn’t reach ${PROVIDERS.openai.host}. Check your connection and retry.`)
  }
  if (res.status === 401) throw new KeyError('OpenAI rejected this API key.')
  if (!res.ok) throw new Error(`OpenAI answered ${res.status}. Try again in a moment.`)
  return 'The key works.'
}

// ---------------------------------------------------------------- usage log (this browser only)

export interface BrowserUsage {
  at: number
  route: string
  model: string
  cost: number
}

const USAGE = 'cv-enhancer:usage'

function logUsage(entry: BrowserUsage) {
  try {
    const all = JSON.parse(localStorage.getItem(USAGE) ?? '[]') as BrowserUsage[]
    all.push(entry)
    localStorage.setItem(USAGE, JSON.stringify(all.slice(-500)))
  } catch {
    /* storage full: the log is a convenience */
  }
}

/** Calls made with a key in this browser, this calendar month. */
export function browserUsageThisMonth(): { cost: number; calls: number } {
  try {
    const now = new Date()
    const month = (JSON.parse(localStorage.getItem(USAGE) ?? '[]') as BrowserUsage[]).filter((e) => {
      const d = new Date(e.at)
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
    })
    return { cost: month.reduce((s, e) => s + e.cost, 0), calls: month.length }
  } catch {
    return { cost: 0, calls: 0 }
  }
}
