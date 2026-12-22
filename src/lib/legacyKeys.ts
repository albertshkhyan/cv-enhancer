/**
 * Earlier versions let visitors save their own Anthropic or OpenAI API key in this browser. The app no longer uses
 * browser keys, so they are removed on every load, together with that feature's usage log. CVs, workspaces and
 * applications (`cv-enhancer:workspace*`) are never touched.
 */
export const LEGACY_KEYS = ['cv-enhancer:ai', 'cv-enhancer:usage'] as const

export function removeLegacyKeys() {
  for (const store of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      const s = store()
      for (const k of LEGACY_KEYS) s.removeItem(k)
    } catch {
      /* storage unavailable */
    }
  }
}
