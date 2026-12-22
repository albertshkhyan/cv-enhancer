#!/usr/bin/env node
/**
 * Builds the hosted bundle with synthetic secrets in the environment, then checks that nothing secret or
 * provider-facing reached the files the browser downloads (dist/). Exits non-zero on any finding.
 * The values below are made up for this check; they are not real credentials.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SYNTHETIC = {
  ANTHROPIC_API_KEY: 'sk-ant-api03-SYNTHETIC-BUNDLE-CANARY-0000000000000000',
  AUTH_GOOGLE_SECRET: 'GOCSPX-SYNTHETIC-BUNDLE-CANARY',
  AUTH_GOOGLE_ID: 'synthetic-canary.apps.googleusercontent.com',
  REDIS_URL: 'rediss://default:SYNTHETIC-REDIS-CANARY@redis.invalid:6379',
  OWNER_EMAIL: 'synthetic-canary-owner@example.invalid',
  OWNER_GOOGLE_SUB: '999999999999999999999',
}

execFileSync('npm', ['run', 'build:demo'], { stdio: 'inherit', env: { ...process.env, ...SYNTHETIC } })

const FORBIDDEN = [
  ...Object.values(SYNTHETIC),
  'SYNTHETIC',
  'sk-ant-',
  'api.anthropic.com',
  'api.openai.com',
  'dangerouslyAllowBrowser',
  'anthropic-dangerous-direct-browser-access',
  'x-api-key',
  'ANTHROPIC_API_KEY',
  'AUTH_GOOGLE_SECRET',
  'REDIS_URL',
]

const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else files.push(p)
  }
}
walk('dist')

const findings = []
for (const f of files) {
  const text = readFileSync(f, 'latin1')
  for (const needle of FORBIDDEN) if (text.includes(needle)) findings.push(`${f}: contains "${needle.slice(0, 24)}"`)
}

console.log(`\nScanned ${files.length} files in dist/ for ${FORBIDDEN.length} forbidden strings.`)
if (findings.length) {
  console.error(findings.join('\n'))
  process.exit(1)
}
console.log('No secrets, provider hosts or browser-SDK flags in the bundle.')
