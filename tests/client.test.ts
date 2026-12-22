/** Browser-side pieces that can be tested without a browser: what leaves for AI, and removal of old stored keys. */
import { afterEach, describe, expect, it } from 'vitest'
import { ACTIONS } from '../server/hosted/actions'
import { aiResume } from '../server/redact'
import { aiInput, hostedError, RequestError } from '../src/lib/api'
import { LEGACY_KEYS, removeLegacyKeys } from '../src/lib/legacyKeys'
import { initialResume as sample } from '../src/data/resume'

describe('what the browser sends for AI', () => {
  it('drops phone, email, links and accent from the CV', () => {
    const out = aiResume({ ...sample, phone: '+1 555 0100', email: 'alex@example.test', portfolioUrl: 'https://x.test', portfolioLabel: 'x', accent: '#000', extra: 1 })
    const text = JSON.stringify(out)
    for (const leak of ['+1 555 0100', 'alex@example.test', 'https://x.test', '#000', '"extra"', '"phone"', '"email"', '"accent"']) expect(text).not.toContain(leak)
    expect(out.name).toBe(sample.name)
  })

  it('builds input that passes the server’s strict schema for every action, from saved workspace data with extra fields', () => {
    const resume = { ...sample, phone: '1', email: 'a@b.c', portfolioUrl: 'https://x.test' }
    const review = [{ kind: 'bullet', id: 'e1', text: 'x', status: 'remove', reason: 'old', extra: true }]
    const application = { status: 'applied', company: 'Contoso', role: 'Engineer', url: '', appliedAt: '2026-12-01', followedUpAt: '', notes: '', id: 'w1' }
    const bodies: Record<string, Record<string, unknown>> = {
      enhance: { resume, jobDescription: 'JD', facts: [{ question: 'q', answer: 'a', id: 'f' }] },
      score: { resume, jobDescription: 'JD' },
      'cover-letter': { resume, jobDescription: 'JD', tone: 'warm', notes: '' },
      tighten: { resume, overflowLines: 4, review, jobDescription: 'JD' },
      interview: { resume, jobDescription: 'JD', facts: [], gaps: ['a gap'] },
      email: { resume, jobDescription: 'JD', kind: 'follow-up', application, notes: '' },
    }
    for (const [name, body] of Object.entries(bodies)) {
      const parsed = ACTIONS[name].input.safeParse(aiInput(body))
      expect(parsed.success, `${name}: ${parsed.error?.message}`).toBe(true)
    }
  })

  it('turns 401 and 429 into messages the person can act on', () => {
    expect(hostedError(new RequestError(401, 'x'))).toMatch(/Sign in with Google/)
    expect(hostedError(new RequestError(429, 'Too many AI requests in a minute.', '42'))).toBe('Too many AI requests in a minute. Try again in 42 seconds.')
    expect(hostedError(new RequestError(429, 'This month’s AI budget is used up.', String(9 * 86400)))).toMatch(/hours/)
  })
})

describe('legacy API keys in browser storage', () => {
  const g = globalThis as unknown as { window?: unknown }
  afterEach(() => delete g.window)

  const fakeStorage = (init: Record<string, string>) => {
    const m = new Map(Object.entries(init))
    return { removeItem: (k: string) => m.delete(k), getItem: (k: string) => m.get(k) ?? null, keys: () => [...m.keys()] }
  }

  it('removes saved keys and the BYOK usage log, keeps CVs and workspaces', () => {
    const cv = {
      'cv-enhancer:workspace': '{"cv":1}',
      'cv-enhancer:workspace:abc': '{"cv":2}',
      'cv-enhancer:workspaces': '{"list":1}',
    }
    const local = fakeStorage({ ...cv, 'cv-enhancer:ai': '{"keys":{"anthropic":"sk-ant-SYNTHETIC"}}', 'cv-enhancer:usage': '[]' })
    const session = fakeStorage({ 'cv-enhancer:ai': 'x' })
    g.window = { localStorage: local, sessionStorage: session }
    removeLegacyKeys()
    expect(local.keys().sort()).toEqual(Object.keys(cv).sort())
    expect(session.keys()).toEqual([])
    expect(LEGACY_KEYS).not.toContain('cv-enhancer:workspace')
  })

  it('does not throw when storage is unavailable', () => {
    g.window = {
      get localStorage() {
        throw new Error('blocked')
      },
      get sessionStorage() {
        throw new Error('blocked')
      },
    }
    expect(() => removeLegacyKeys()).not.toThrow()
  })
})

describe('links from CV data', () => {
  it('never produce a script URL', async () => {
    const { safeUrl } = await import('../src/lib/safeUrl')
    expect(safeUrl('javascript:alert(1)')).toBe('https://javascript:alert(1)')
    expect(safeUrl(' JaVaScRiPt:alert(1)')).not.toMatch(/^javascript:/i)
    expect(safeUrl('data:text/html,<script>')).toMatch(/^https:\/\//)
    expect(safeUrl('https://example.test/a')).toBe('https://example.test/a')
    expect(safeUrl('example.test')).toBe('https://example.test')
    expect(safeUrl('')).toBe('')
  })
})
