import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Root from './Root'
import { seedDemoWorkspace } from './lib/demo'
import { removeLegacyKeys } from './lib/legacyKeys'
import { STORAGE_KEY } from './lib/workspace'
import './styles.css'

// API keys saved by earlier versions are deleted before anything else runs (CV data is kept).
removeLegacyKeys()

// The online demo seeds the sample workspace before the first render; elsewhere this resolves at once.
seedDemoWorkspace(STORAGE_KEY).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  ),
)
