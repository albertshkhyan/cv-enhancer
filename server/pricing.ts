/**
 * USD per million tokens (standard tier, prompts under the long-context threshold).
 * Thinking and reasoning tokens are billed as output tokens. Checked 2026-12-22:
 * Anthropic from the claude-api model table (cached 2026-12-10), OpenAI from developers.openai.com/api/docs/pricing.
 */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'gpt-6.3-astra': { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 0 },
  'gpt-6.2-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 0 },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0 },
}

export interface UsageLike {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

/** OpenAI reports model ids with a date suffix (gpt-6.2-sol-2026-…): match the longest known prefix. */
function priceFor(model: string) {
  if (PRICES[model]) return PRICES[model]
  const key = Object.keys(PRICES)
    .filter((k) => model.startsWith(k))
    .sort((a, b) => b.length - a.length)[0]
  return key ? PRICES[key] : undefined
}

export const priceOf = (model: string) => priceFor(model)

/** Estimated cost; falls back to Opus 5.5 prices for an unknown (e.g. fallback) model. */
export function estimateCost(model: string, u: UsageLike): number {
  const p = priceFor(model) ?? PRICES['claude-opus-5-5']
  return (
    (u.input_tokens * p.input +
      u.output_tokens * p.output +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000
  )
}
