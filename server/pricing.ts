/**
 * USD per million tokens (standard tier, prompts under the long-context threshold).
 * Thinking tokens are billed as output tokens. Checked 2026-12-22 against Anthropic's model table (cached 2026-12-10).
 * Also the allowlist of models the hosted backend may be configured with (ANTHROPIC_MODEL).
 */
export const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
}

export interface UsageLike {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

/** A dated model id (claude-…-2026…) matches its longest known prefix. */
function priceFor(model: string) {
  if (PRICES[model]) return PRICES[model]
  const key = Object.keys(PRICES)
    .filter((k) => model.startsWith(k))
    .sort((a, b) => b.length - a.length)[0]
  return key ? PRICES[key] : undefined
}

export const priceOf = (model: string) => priceFor(model)

/** The highest input and output prices of any listed model: what a server-side refusal fallback could cost at most. */
export const MAX_PRICE = {
  input: Math.max(...Object.values(PRICES).map((p) => p.input)),
  output: Math.max(...Object.values(PRICES).map((p) => p.output)),
}

/** Estimated cost; an unknown model (e.g. a fallback not listed here) is priced at the highest listed rates. */
export function estimateCost(model: string, u: UsageLike): number {
  const p = priceFor(model) ?? { ...MAX_PRICE, cacheRead: MAX_PRICE.input, cacheWrite: MAX_PRICE.input * 1.25 }
  return (
    (u.input_tokens * p.input +
      u.output_tokens * p.output +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000
  )
}
