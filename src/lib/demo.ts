/**
 * Online demo build (`npm run build:demo`, used on Vercel). There is no server there: the workspace lives in the
 * visitor's browser and Claude is not connected, so no API key is ever needed or exposed.
 * In every other build this is `false` and the demo code below is removed by the bundler.
 */
export const DEMO = import.meta.env.VITE_DEMO === '1'

export const REPO_URL = 'https://github.com/albertshkhyan/cv-enhancer'

export const DEMO_CLAUDE_MESSAGE =
  'Claude isn’t connected in this online demo, so the analysis you see is a saved sample. ' +
  'Run CV Enhancer on your own computer with your API key to use Claude (setup in the README on GitHub).'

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
