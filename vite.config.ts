import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { claudeEnhancer } from './server/enhance.ts'

export default defineConfig(({ mode }) => {
  // Make ANTHROPIC_API_KEY from .env / .env.local available to the server route.
  // It is never exposed to the browser (no VITE_ prefix).
  Object.assign(process.env, loadEnv(mode, process.cwd(), 'ANTHROPIC_'))
  return { plugins: [react(), claudeEnhancer()] }
})
