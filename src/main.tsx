import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Root from './Root'
import { seedDemoWorkspace } from './lib/demo'
import { removeLegacyKeys } from './lib/legacyKeys'
import { STORAGE_KEY } from './lib/workspace'
// Fonts are served from this site (SIL OFL 1.1, see node_modules/@fontsource*/LICENSE), not from Google:
// Inter for the UI and the CV page, Newsreader for workspace headings only.
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/inter/800.css'
import '@fontsource-variable/newsreader/wght.css'
import '@fontsource-variable/newsreader/wght-italic.css'
import './styles.css'

// API keys saved by earlier versions are deleted before anything else runs (CV data is kept).
removeLegacyKeys()

// The online demo seeds the sample workspace before the first render; elsewhere this resolves at once.
void seedDemoWorkspace(STORAGE_KEY).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  ),
)
