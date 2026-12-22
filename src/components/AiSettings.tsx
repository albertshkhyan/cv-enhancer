import { useEffect, useId, useRef, useState } from 'react'
import { DEMO } from '../lib/demo'
import {
  forgetKey,
  keyLooksRight,
  maskKey,
  MODELS,
  OPEN_AI_SETTINGS,
  PROVIDERS,
  setAiSettings,
  useAiSettings,
  type Provider,
} from '../lib/ai/settings'

type Check = { state: 'idle' } | { state: 'checking' } | { state: 'ok' | 'bad'; text: string }

/**
 * "Use your own API key": provider, model, key (saved in this browser, with Forget), and a free key check.
 * A native <dialog> opened with showModal(): focus stays inside, Esc closes, focus returns to the opener.
 * Opens on the footer's key button or on the OPEN_AI_SETTINGS event (e.g. Analyze in the demo without a key).
 */
export function AiSettingsDialog() {
  const settings = useAiSettings()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [reason, setReason] = useState('')
  const [tab, setTab] = useState<Provider>(settings.provider)
  const [draft, setDraft] = useState('')
  const [check, setCheck] = useState<Check>({ state: 'idle' })
  const ids = { title: useId(), key: useId(), model: useId(), note: useId(), warn: useId() }

  useEffect(() => {
    const open = (e: Event) => {
      setReason((e as CustomEvent<string>).detail ?? '')
      setTab(getProvider())
      setDraft('')
      setCheck({ state: 'idle' })
      if (!dialog.current?.open) dialog.current?.showModal()
    }
    window.addEventListener(OPEN_AI_SETTINGS, open)
    return () => window.removeEventListener(OPEN_AI_SETTINGS, open)
  }, [])
  // The event handler above needs the provider at open time, not at mount.
  const providerNow = useRef(settings.provider)
  providerNow.current = settings.provider
  const getProvider = () => providerNow.current

  const p = PROVIDERS[tab]
  const saved = settings.keys[tab]
  const active = settings.provider === tab
  // A key for the other provider must never be sent to this one: Save, Check and "Save and close" refuse it.
  const looksWrong = draft.trim() !== '' && !keyLooksRight(tab, draft)
  const savedWrong = saved !== '' && !keyLooksRight(tab, saved)
  const wrongText =
    tab === 'openai' && (draft.trim() || saved).startsWith('sk-ant-')
      ? 'This is an Anthropic key. Choose Anthropic above, or paste an OpenAI key.'
      : `${p.company} keys start with “${p.keyPrefix}”.`
  const showNote = check.state === 'idle' && !saved && !looksWrong

  const pick = (next: Provider) => {
    setTab(next)
    setDraft('')
    setCheck({ state: 'idle' })
  }

  const runCheck = async (key: string) => {
    setCheck({ state: 'checking' })
    try {
      const { checkKey } = await import('../lib/ai/browser')
      setCheck({ state: 'ok', text: await checkKey(tab, key) })
    } catch (e) {
      setCheck({ state: 'bad', text: e instanceof Error ? e.message : String(e) })
    }
  }

  const save = () => {
    const key = draft.trim()
    if (!key || !keyLooksRight(tab, key)) return
    setAiSettings((s) => ({ ...s, provider: tab, keys: { ...s.keys, [tab]: key } }))
    setDraft('')
    void runCheck(key)
  }

  const forget = () => {
    forgetKey(tab)
    setCheck({ state: 'idle' })
    // Focus would be lost with the removed button: put it on the empty key field.
    requestAnimationFrame(() => input.current?.focus())
  }

  const otherHasKey = settings.keys[tab === 'anthropic' ? 'openai' : 'anthropic'] !== ''

  return (
    <dialog ref={dialog} className="ai-dialog" aria-labelledby={ids.title} onClose={() => setReason('')}>
      <form method="dialog" className="ai-head">
        <h2 id={ids.title}>Use your own API key</h2>
        <button className="ai-x" aria-label="Close">×</button>
      </form>
      {reason && <p className="ai-reason">{reason}</p>}
      <p className="ai-lead">
        CV Enhancer sends your CV and the job description straight from this browser to the AI you choose, with your key.
        One key works in all your workspace tabs.
      </p>

      <div className="ai-providers" role="group" aria-label="AI provider">
        {(['anthropic', 'openai'] as Provider[]).map((id) => (
          <button
            key={id}
            aria-pressed={tab === id}
            className={settings.provider === id && settings.keys[id] ? 'is-active' : ''}
            onClick={() => pick(id)}
          >
            <b>{PROVIDERS[id].company}</b>
            <span>{PROVIDERS[id].agent}</span>
            {settings.provider === id && settings.keys[id] && <i className="ai-in-use">in use</i>}
          </button>
        ))}
      </div>

      <div className="ai-field">
        <label htmlFor={ids.key}>{p.company} API key</label>
        {saved ? (
          <div className="ai-saved">
            <span className="sr-only">Saved key: </span>
            <code>{maskKey(saved)}</code>
            <span>Saved in this browser</span>
            <button onClick={() => runCheck(saved)} disabled={check.state === 'checking' || savedWrong}>
              Check
            </button>
            <button className="ai-forget" onClick={forget}>Forget key</button>
          </div>
        ) : (
          <div className="ai-entry">
            <input
              ref={input}
              id={ids.key}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={`${p.keyPrefix}…`}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setCheck({ state: 'idle' })
              }}
              onKeyDown={(e) => e.key === 'Enter' && save()}
              aria-invalid={looksWrong || undefined}
              aria-describedby={looksWrong ? ids.warn : showNote ? ids.note : undefined}
            />
            <button className="ai-save" onClick={save} disabled={!draft.trim() || looksWrong}>
              Save key
            </button>
          </div>
        )}
        <div className="ai-status" aria-live="polite">
          {check.state === 'checking' && <span>Checking with {p.host}…</span>}
          {check.state === 'ok' && <span className="ok">{check.text}</span>}
          {check.state === 'bad' && <span className="bad">{check.text}</span>}
          {check.state === 'idle' && (looksWrong || savedWrong) && (
            <span id={ids.warn} className="warn">
              {wrongText}
            </span>
          )}
          {showNote && (
            <span id={ids.note}>
              Get one at{' '}
              <a href={p.keyUrl} target="_blank" rel="noreferrer">
                {new URL(p.keyUrl).host}
              </a>
              . Checking a key is free.
            </span>
          )}
        </div>
      </div>

      <div className="ai-field">
        <label htmlFor={ids.model}>Model</label>
        <select
          id={ids.model}
          value={settings.models[tab]}
          onChange={(e) => setAiSettings((s) => ({ ...s, models: { ...s.models, [tab]: e.target.value } }))}
        >
          {MODELS[tab].map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} · {m.note}
            </option>
          ))}
        </select>
        <p className="ai-price">
          {MODELS[tab].find((m) => m.id === settings.models[tab])?.price} per million tokens (input / output), billed to your{' '}
          {p.company} account. The app shows an estimate after each call.
        </p>
      </div>

      {saved && !active && (
        <button className="ai-use" onClick={() => setAiSettings((s) => ({ ...s, provider: tab }))}>
          Use {p.company} for all AI features
        </button>
      )}
      {!saved && active && otherHasKey && (
        <p className="ai-reason">
          No {p.company} key yet.{' '}
          {DEMO ? 'AI features stay off until you add one or switch back.' : 'Until you add one, the local server’s Anthropic login is used.'}
        </p>
      )}

      <ul className="ai-privacy">
        <li>The key is stored only in this browser. It is never sent to the CV Enhancer server or this site’s host.</li>
        <li>It goes only to {p.host}, with each request you start.</li>
        <li>
          Anyone using this browser profile, and browser extensions allowed on this site, can read it. Give the key a spend
          limit, and press Forget key on a shared computer.
        </li>
        {!DEMO && <li>With no key here, the local server’s Anthropic login is used, as before.</li>}
      </ul>

      <form method="dialog" className="ai-foot">
        {/* A key typed but not saved yet is saved by this button too, so nothing typed is silently dropped. */}
        <button className="ai-done" onClick={() => draft.trim() && !looksWrong && save()}>
          {!draft.trim() ? 'Done' : looksWrong ? 'Close without saving' : 'Save and close'}
        </button>
      </form>
    </dialog>
  )
}
