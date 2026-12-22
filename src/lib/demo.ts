/**
 * Online demo build (`npm run build:demo`, used on Vercel). There is no server there: the workspace lives in the
 * visitor's browser, and AI features run only with the visitor's own key, sent from their browser straight to the
 * provider (src/lib/ai). The site itself holds no API key.
 * In every other build this is `false` and the demo code below is removed by the bundler.
 */
export const DEMO = import.meta.env.VITE_DEMO === '1'

export const REPO_URL = 'https://github.com/albertshkhyan/cv-enhancer'

export const DEMO_NEEDS_KEY =
  'This online demo has no AI of its own: the analysis you see is a saved sample. ' +
  'Use “Add API key” (bottom left) to run it on your CV with your Anthropic or OpenAI key. The key stays in this browser.'

/** First visit: start from the fictional sample workspace (Alex Morgan, three job versions, sample analyses). */
export async function seedDemoWorkspace(storageKey: string) {
  if (!DEMO) return
  try {
    if (localStorage.getItem(storageKey)) return
    const { default: seed } = await import('../data/demoWorkspace.json')
    localStorage.setItem(storageKey, JSON.stringify({ ...seed, updatedAt: Date.now() }))
  } catch {
    /* storage unavailable: the app falls back to the built-in sample CV */
  }
}
