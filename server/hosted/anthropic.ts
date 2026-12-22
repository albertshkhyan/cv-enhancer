/**
 * The one place the hosted backend talks to Anthropic: official SDK, server-side key, no tools, no retries (a retried
 * call could be billed twice), a time limit per action, and cancellation through an AbortSignal.
 */
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { Spec } from '../prompts.js'

export interface CallParams {
  apiKey: string
  model: string
  maxTokens: number
  effort: 'low' | 'medium' | 'high'
  timeoutMs: number
  spec: Spec
  signal: AbortSignal
  onText: (snapshot: string) => void
}

export interface CallResult {
  parsed: unknown
  stopReason: string | null
  model: string
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }
}

/** Errors the hosted backend can tell apart without passing on provider messages. */
export type CallErrorKind = 'rejected-before-generation' | 'interrupted' | 'format'

export class CallError extends Error {
  constructor(public kind: CallErrorKind, public status?: number) {
    super(kind)
  }
}

export type AnthropicCaller = (p: CallParams) => Promise<CallResult>

let client: { key: string; client: Anthropic } | null = null

export const callAnthropic: AnthropicCaller = async (p) => {
  if (client?.key !== p.apiKey) client = { key: p.apiKey, client: new Anthropic({ apiKey: p.apiKey, maxRetries: 0 }) }
  // A refusal is retried server-side on a named, priced model (Haiku has no fallback). Naming it, instead of the
  // "default" routing, keeps every model that can bill this key in PRICES, so the budget reservation covers it.
  const fallbackModel = p.model.startsWith('claude-sonnet') ? 'claude-sonnet-5' : p.model.startsWith('claude-opus') ? 'claude-opus-4-8' : ''
  const fallback = fallbackModel ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: [{ model: fallbackModel }] } : {}
  try {
    const stream = client.client.beta.messages.stream(
      {
        model: p.model,
        max_tokens: p.maxTokens,
        ...fallback,
        output_config: { effort: p.effort, format: betaZodOutputFormat(p.spec.schema) },
        system: p.spec.system,
        messages: [{ role: 'user', content: p.spec.content }],
      },
      { signal: p.signal, timeout: p.timeoutMs },
    )
    stream.on('text', (_delta, snapshot) => p.onText(snapshot))
    const message = await stream.finalMessage()
    return { parsed: message.parsed_output, stopReason: message.stop_reason as string | null, model: message.model, usage: message.usage }
  } catch (error) {
    // An API error status means Anthropic refused the request before generating (bad key, rate limit, overloaded):
    // nothing was billed. Anything else may have happened mid-generation.
    if (error instanceof Anthropic.APIError && typeof error.status === 'number') throw new CallError('rejected-before-generation', error.status)
    if (error instanceof Anthropic.AnthropicError && /parse structured output/i.test(error.message)) throw new CallError('format')
    throw new CallError('interrupted')
  }
}
