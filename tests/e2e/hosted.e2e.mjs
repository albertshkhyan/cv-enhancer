/**
 * End-to-end check of the hosted build (dist/ from `npm run build:demo`), served with vercel.json's headers (CSP
 * included). The backend (/api/auth/*, /api/ai) is mocked in the browser: no Google, no Anthropic, no paid call.
 * Fictional sample data only.
 *
 * Usage: npm run build:demo && npm run test:e2e
 * Needs Playwright with Chromium. If it is not installed in this project, point PLAYWRIGHT_MODULE at its index.mjs.
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const ROOT = new URL('../../', import.meta.url).pathname
const DIST = join(ROOT, 'dist')
const vercel = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8'))
const seed = JSON.parse(await readFile(join(ROOT, 'src/data/demoWorkspace.json'), 'utf8'))
const enhancement = seed.versions.find((v) => v.id === 'ver-acme').analysis.result

// ------------------------------------------------------------------------------------------------ static server

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }
const headersFor = (path) =>
  vercel.headers.filter((h) => new RegExp(`^${h.source.replace('(.*)', '.*')}$`).test(path)).flatMap((h) => h.headers)
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '')
  for (const h of headersFor(path)) res.setHeader(h.key, h.value)
  if (path.startsWith('/api/')) return res.writeHead(404).end() // the browser mocks below answer these
  let file = join(DIST, path)
  let body = await readFile(file).catch(() => null)
  if (!body) body = await readFile((file = join(DIST, 'index.html')))
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://localhost:${server.address().port}`

// ------------------------------------------------------------------------------------------------ harness

const results = []
const check = (name, pass, detail = '') => {
  results.push({ name, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail && !pass ? `  (${detail})` : ''}`)
}

const CSRF = 'csrf-e2e-token-0123456789abcdefghijklmnopqrstu'
const XSS = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>'
const signedOut = { signIn: true, user: null, ai: { available: false, reason: 'Sign in to use AI features.' } }
const signedIn = {
  signIn: true,
  user: { email: 'alex.morgan@example.test' },
  csrfToken: CSRF,
  ai: { available: true, reason: '', model: 'claude-opus-5-6' },
  usage: { monthUsd: 0.42, calls: 3, budgetUsd: 5 },
  limits: { perMinute: 5, perHour: 30, perDay: 100 },
}
const previewOff = { signIn: false, user: null, ai: { available: false, reason: 'AI is not available on this deployment.' } }

const ndjson = (data) =>
  [
    { type: 'progress', phase: 'thinking' },
    { type: 'progress', phase: 'writing', field: 'assessment', chars: 120 },
    { type: 'result', data, meta: { cost: 0.05, seconds: 7, model: 'claude-opus-5-6', inputTokens: 5000, outputTokens: 1500 } },
  ]
    .map((l) => JSON.stringify(l))
    .join('\n') + '\n'

const browser = await chromium.launch()

const allCsp = []

async function open({ session = signedIn, ai, viewport = { width: 1440, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport })
  const state = { session, aiRequests: [], logout: [], external: [], csp: [] }
  await ctx.addInitScript(() => {
    window.__csp = []
    addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`))
    window.__printed = 0
    window.print = () => window.__printed++
  })
  await ctx.route('**/api/auth/session', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.session) }))
  await ctx.route('**/api/auth/logout', (r) => {
    state.logout.push({ method: r.request().method(), headers: r.request().headers() })
    state.session = signedOut
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  })
  await ctx.route('**/api/ai', (r) => {
    state.aiRequests.push({ headers: r.request().headers(), body: JSON.parse(r.request().postData() ?? '{}') })
    return (ai ?? ((route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson(enhancement) })))(r, state)
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('request', (req) => {
    const u = new URL(req.url())
    if (u.hostname !== 'localhost') state.external.push(req.url())
  })
  // Closes the context after collecting its CSP violations, so every flow is checked against the policy.
  const done = async () => {
    allCsp.push(...(await page.evaluate(() => window.__csp).catch(() => [])))
    await ctx.close()
  }
  return { ctx, page, state, errors, done }
}

const storageDump = (page) =>
  page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))

try {
  // 1. Legacy browser keys are removed on load; CV data stays.
  {
    const { ctx, page, done } = await open({ session: signedOut })
    await page.goto(BASE)
    await page.waitForSelector('.ai-footer')
    await page.evaluate(() => {
      const ws = JSON.parse(localStorage.getItem('cv-enhancer:workspace'))
      ws.versions[0].resume.name = 'Alex Morgan (kept)'
      localStorage.setItem('cv-enhancer:workspace', JSON.stringify(ws))
      localStorage.setItem('cv-enhancer:ai', JSON.stringify({ provider: 'anthropic', keys: { anthropic: 'sk-ant-api03-LEGACY-FAKE-0000' } }))
      localStorage.setItem('cv-enhancer:usage', '[]')
      sessionStorage.setItem('cv-enhancer:ai', 'x')
    })
    await page.reload()
    await page.waitForSelector('.ai-footer')
    const dump = await storageDump(page)
    check('legacy API key removed from localStorage and sessionStorage', !dump.includes('cv-enhancer:ai') && !dump.includes('sk-ant-'))
    check('legacy BYOK usage log removed', !dump.includes('cv-enhancer:usage'))
    check('CV workspace kept through the cleanup', dump.includes('Alex Morgan (kept)'))
    await done()
  }

  // 2. Signed out: sign-in link, no AI call goes out, the API-key UI is gone.
  {
    const { ctx, page, state, done } = await open({ session: signedOut })
    await page.goto(`${BASE}/#enhance`)
    const link = page.locator('.ai-footer a', { hasText: 'Sign in with Google' })
    check('signed out: "Sign in with Google" points to /api/auth/login', (await link.getAttribute('href')) === '/api/auth/login')
    check('no API key input or key dialog anywhere', (await page.locator('input[type=password], .ai-dialog').count()) === 0 && !/API key/i.test(await page.locator('body').innerText()))
    await page.locator('.enhance-btn:not(.secondary)').click()
    await page.waitForSelector('.enhancer .error')
    check('signed out: Enhance explains to sign in and sends nothing', /Sign in/i.test(await page.locator('.enhancer .error').textContent()) && state.aiRequests.length === 0)
    await done()
  }

  // 3. Preview / unconfigured deployment: no sign-in offered, sample only.
  {
    const { ctx, page, state, done } = await open({ session: previewOff })
    await page.goto(`${BASE}/#enhance`)
    await page.waitForSelector('.ai-footer')
    check('preview: no sign-in button, labelled as demo', (await page.locator('.ai-footer a').count()) === 0 && /Demo/.test(await page.locator('.usage-badge').textContent()))
    await page.locator('.enhance-btn:not(.secondary)').click()
    await page.waitForSelector('.enhancer .error')
    check('preview: AI request is not sent', state.aiRequests.length === 0)
    await done()
  }

  // 4. Signed-in owner: account, usage, AI through /api/ai only, AI HTML shown as text.
  {
    const evil = { ...enhancement, assessment: `Strong match. ${XSS}` }
    const { ctx, page, state, errors, done } = await open({
      ai: (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson(evil) }),
    })
    await page.goto(`${BASE}/#enhance`)
    await page.waitForSelector('.usage-badge b')
    const badge = await page.locator('.usage-badge').textContent()
    check('signed in: account email and month spend against the $5 budget shown', badge.includes('alex.morgan@example.test') && badge.includes('of $5'))
    check('privacy note says CV text goes via this site to Anthropic', /through this site to Anthropic/.test(await page.locator('.privacy-hint').textContent()))
    await page.locator('.enhance-btn:not(.secondary)').click()
    await page.waitForFunction(() => document.body.textContent.includes('Strong match.'))
    const req = state.aiRequests[0]
    check('AI request goes to /api/ai with the CSRF header', req?.headers['x-csrf-token'] === CSRF)
    check('AI request names an allowlisted action and no model, prompt or token limit', req?.body.action === 'enhance' && !('model' in req.body) && !('system' in req.body) && !('max_tokens' in req.body))
    const sentCv = JSON.stringify(req?.body.input.resume ?? {})
    check('CV sent without phone, email or link', !/"phone"|"email"|"portfolioUrl"|"portfolioLabel"/.test(sentCv))
    await page.waitForTimeout(300)
    const xss = await page.evaluate(() => ({ flag: window.__xss, imgs: document.querySelectorAll('img[src="x"]').length, scripts: [...document.scripts].filter((s) => s.textContent.includes('__xss')).length }))
    check('HTML in an AI answer does not execute and is not inserted as HTML', xss.flag === undefined && xss.imgs === 0 && xss.scripts === 0)
    check('the AI answer shows the markup as plain text', (await page.locator('.enhancer').textContent()).includes('<img src=x'))
    const dump = await storageDump(page)
    check('no CSRF token, session or key in browser storage', !dump.includes(CSRF) && !dump.includes('sk-ant-') && !/cvx_session/.test(dump))
    check('no request leaves for Anthropic, OpenAI or any other host', state.external.length === 0, state.external.join(', '))
    check('no CSP violations', (await page.evaluate(() => window.__csp)).length === 0, JSON.stringify(await page.evaluate(() => window.__csp)))
    check('no page errors', errors.length === 0, errors.join(' | '))

    // 5. Rate limited: the message says when to try again.
    await ctx.unroute('**/api/ai')
    await ctx.route('**/api/ai', (r) =>
      r.fulfill({ status: 429, contentType: 'application/json', headers: { 'Retry-After': '30' }, body: JSON.stringify({ code: 'minute', error: 'Too many AI requests in a minute.' }) }),
    )
    await page.locator('.enhance-btn:not(.secondary)').click()
    await page.waitForSelector('.enhancer .error')
    check('429 shows the limit and Retry-After', /Too many AI requests in a minute\. Try again in 30 seconds\./.test(await page.locator('.enhancer .error').textContent()))

    // 6. Cancel: a slow request can be stopped.
    await ctx.unroute('**/api/ai')
    await ctx.route('**/api/ai', () => new Promise(() => {}))
    await page.locator('.enhance-btn:not(.secondary)').click()
    await page.locator('.claude-progress button', { hasText: 'Cancel' }).click()
    await page.waitForSelector('.claude-progress', { state: 'detached' })
    check('a running AI request can be cancelled', (await page.locator('.enhance-btn:not(.secondary)').isEnabled()) === true)

    // 7. Sign out: POST with the CSRF header, then back to signed out.
    await page.locator('.ai-footer button', { hasText: 'Sign out' }).click()
    await page.locator('.ai-footer a', { hasText: 'Sign in with Google' }).waitFor()
    check('sign out posts to /api/auth/logout with the CSRF header', state.logout[0]?.method === 'POST' && state.logout[0]?.headers['x-csrf-token'] === CSRF)
    await done()
  }

  // 8. CV editing and PDF export still work.
  {
    const { ctx, page, done } = await open()
    await page.goto(`${BASE}/#edit`)
    const name = page.locator('label.field', { hasText: 'Full name' }).locator('input')
    await name.fill('Alex Morgan E2E')
    check('editing the CV updates the preview', (await page.locator('.resume h1, h1', { hasText: 'Alex Morgan E2E' }).count()) > 0)
    await page.locator('button.primary', { hasText: 'Export PDF' }).click()
    check('Export PDF opens the print dialog', (await page.evaluate(() => window.__printed)) === 1)
    await done()
  }

  // 9. A tour of every tab and menu on desktop and phone, to catch any style or font blocked by the CSP.
  {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const { page, errors, done } = await open({ viewport })
      for (const tab of ['edit', 'enhance', 'cover', 'apps']) {
        await page.goto(`${BASE}/#${tab}`)
        await page.waitForSelector('.ai-footer', { state: 'attached' })
        await page.waitForTimeout(250)
      }
      await page.locator('.ws-add').click()
      await page.waitForTimeout(200)
      await page.keyboard.press('Escape')
      await page.evaluate(() => window.print())
      const fonts = await page.evaluate(async () => {
        await document.fonts.ready
        return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family)
      })
      check(`tour ${viewport.width}px: Inter and Newsreader load from this site`, fonts.includes('Inter') && fonts.includes('Newsreader Variable'), fonts.join(','))
      check(`tour ${viewport.width}px: no page errors`, errors.length === 0, errors.join(' | '))
      await done()
    }
    check('no CSP violations in any flow (style-src and font-src are self only)', allCsp.length === 0, [...new Set(allCsp)].join(' | '))
  }

  // 10. Response headers on the served build.
  {
    const res = await fetch(BASE)
    const csp = res.headers.get('content-security-policy') ?? ''
    check('CSP: connect-src is self only, no unsafe-eval, frame-ancestors none', /connect-src 'self';/.test(csp) && !/unsafe-eval/.test(csp) && /frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp))
    check('CSP: no unsafe-inline anywhere, no third-party hosts', !/unsafe-inline/.test(csp) && !/https?:/.test(csp), csp)
    check('HSTS without preload or includeSubDomains', res.headers.get('strict-transport-security') === 'max-age=63072000')
    check('nosniff, no-referrer, X-Frame-Options and Permissions-Policy set', res.headers.get('x-content-type-options') === 'nosniff' && res.headers.get('referrer-policy') === 'no-referrer' && res.headers.get('x-frame-options') === 'DENY' && /camera=\(\)/.test(res.headers.get('permissions-policy') ?? ''))
    const api = await fetch(`${BASE}/api/ai`)
    check('/api responses are no-store', api.headers.get('cache-control') === 'no-store')
  }
} finally {
  await browser.close()
  server.close()
}

const failed = results.filter((r) => !r.pass)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length ? 1 : 0)
