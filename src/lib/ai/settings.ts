import { useSyncExternalStore } from 'react'

/*
 * "Bring your own key": which AI provider runs the app's AI features, with which model and key.
 * Kept in this browser only (localStorage). The key is read when a request is made and sent straight to the
 * provider (api.anthropic.com or api.openai.com); it never goes to the CV Enhancer server or the site's host.
 */

export type Provider = 'anthropic' | 'openai'

export interface AiSettings {
  provider: Provider
  keys: Record<Provider, string>
  models: Record<Provider, string>
}

export interface ModelOption {
  id: string
  label: string
  /** USD per 1M input / output tokens, shown in the picker. */
  price: string
  note: string
}

export const MODELS: Record<Provider, ModelOption[]> = {
  anthropic: [
    { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', price: '$4 / $20', note: 'Best results (default)' },
    { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', price: '$2 / $10', note: 'Good and about half the price' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', price: '$0.10 / $0.50', note: 'Fastest, cheapest, simpler rewrites' },
  ],
  openai: [
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', price: '$2 / $10', note: 'Balanced (default)' },
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', price: '$8 / $40', note: 'OpenAI’s flagship, costs most' },
    { id: 'gpt-6-luna', label: 'GPT-6 Luna', price: '$0.10 / $0.50', note: 'Fastest, cheapest' },
  ],
}

export const PROVIDERS: Record<Provider, { company: string; agent: string; keyPrefix: string; keyUrl: string; host: string }> = {
  anthropic: {
    company: 'Anthropic',
    agent: 'Claude',
    keyPrefix: 'sk-ant-',
    keyUrl: 'https://platform.claude.com/settings/keys',
    host: 'api.anthropic.com',
  },
  openai: {
    company: 'OpenAI',
    agent: 'GPT',
    keyPrefix: 'sk-',
    keyUrl: 'https://platform.openai.com/api-keys',
    host: 'api.openai.com',
  },
}

const STORAGE = 'cv-enhancer:ai'
const CHANGED = 'cv-enhancer:ai-changed'
/** Fired to open the AI settings dialog from anywhere (detail: an optional reason line). */
export const OPEN_AI_SETTINGS = 'cv-enhancer:open-ai-settings'

const defaults = (): AiSettings => ({
  provider: 'anthropic',
  keys: { anthropic: '', openai: '' },
  models: { anthropic: MODELS.anthropic[0].id, openai: MODELS.openai[0].id },
})

let cache: AiSettings | null = null

function read(): AiSettings {
  const d = defaults()
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as Partial<AiSettings> | null
    if (!raw) return d
    const provider: Provider = raw.provider === 'openai' ? 'openai' : 'anthropic'
    const known = (p: Provider, id: unknown) => (MODELS[p].some((m) => m.id === id) ? (id as string) : d.models[p])
    return {
      provider,
      keys: { anthropic: String(raw.keys?.anthropic ?? ''), openai: String(raw.keys?.openai ?? '') },
      models: { anthropic: known('anthropic', raw.models?.anthropic), openai: known('openai', raw.models?.openai) },
    }
  } catch {
    return d
  }
}

export function getAiSettings(): AiSettings {
  return (cache ??= read())
}

export function setAiSettings(fn: (s: AiSettings) => AiSettings) {
  const next = fn(getAiSettings())
  cache = next
  try {
    // Nothing worth storing: remove the entry so "Forget" leaves no trace.
    if (!next.keys.anthropic && !next.keys.openai && JSON.stringify({ ...next, keys: null }) === JSON.stringify({ ...defaults(), keys: null }))
      localStorage.removeItem(STORAGE)
    else localStorage.setItem(STORAGE, JSON.stringify(next))
  } catch {
    /* storage full or blocked: the key works until the page is closed */
  }
  window.dispatchEvent(new Event(CHANGED))
}

export const forgetKey = (p: Provider) => setAiSettings((s) => ({ ...s, keys: { ...s.keys, [p]: '' } }))

function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE || e.key === null) {
      cache = null
      cb()
    }
  }
  window.addEventListener(CHANGED, cb)
  window.addEventListener('storage', onStorage) // another tab saved or forgot a key
  return () => {
    window.removeEventListener(CHANGED, cb)
    window.removeEventListener('storage', onStorage)
  }
}

export function useAiSettings(): AiSettings {
  return useSyncExternalStore(subscribe, getAiSettings)
}

/** The key that runs requests now (the selected provider's), or '' when none is set. */
export const activeKey = (s: AiSettings) => s.keys[s.provider].trim()

export const modelLabel = (p: Provider, id: string) => MODELS[p].find((m) => m.id === id)?.label ?? id

/** "sk-ant-…x7Qa": enough to recognise a key, never enough to use it. */
/** Does the key look like one this provider issues? Anthropic keys start with sk-ant-; OpenAI keys with sk- but never sk-ant-. */
export const keyLooksRight = (p: Provider, key: string) => {
  const k = key.trim()
  return p === 'anthropic' ? k.startsWith('sk-ant-') : k.startsWith('sk-') && !k.startsWith('sk-ant-')
}

export const maskKey = (key: string) => (key.length > 12 ? `${key.slice(0, key.startsWith('sk-ant-') ? 7 : 3)}…${key.slice(-4)}` : '••••')

export const openAiSettings = (reason = '') => window.dispatchEvent(new CustomEvent(OPEN_AI_SETTINGS, { detail: reason }))

/** The name to show for the AI that runs requests now: "GPT" with an OpenAI key in use, else "Claude". */
export function useAgent(): string {
  const s = useAiSettings()
  return activeKey(s) ? PROVIDERS[s.provider].agent : 'Claude'
}
