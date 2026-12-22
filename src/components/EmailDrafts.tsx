import { useState } from 'react'
import type { Email } from '../../server/schema'
import { useClaude } from '../lib/api'
import { useAgent } from '../lib/ai/settings'
import type { CvVersion, EmailDraft, EmailKind } from '../lib/workspace'
import { CallCost, ClaudeProgress } from './ClaudeStatus'

const KINDS: { value: EmailKind; label: string; hint: string }[] = [
  { value: 'follow-up', label: 'Follow-up', hint: 'No reply a week or more after applying' },
  { value: 'thank-you', label: 'Thank-you', hint: 'Within a day after an interview' },
  { value: 'check-in', label: 'Check-in', hint: 'No news a while after an interview' },
]

interface Props {
  version: CvVersion
  setDraft: (kind: EmailKind, fn: (d: EmailDraft | undefined) => EmailDraft | undefined) => void
  onSent: (kind: EmailKind) => void
}

export function EmailDrafts({ version, setDraft, onSent }: Props) {
  const claude = useClaude()
  const agent = useAgent()
  const status = version.application.status
  const [kind, setKind] = useState<EmailKind>(status === 'interview' ? 'thank-you' : 'follow-up')
  const [copied, setCopied] = useState(false)
  const draft = version.emails[kind]
  const notes = draft?.notes ?? ''

  const generate = async () => {
    const data = await claude.run<Email>('/api/email', {
      resume: version.resume,
      jobDescription: version.analysis.jobDescription,
      kind,
      application: version.application,
      notes,
    })
    if (data) setDraft(kind, () => ({ ...data, notes }))
  }

  const copy = async () => {
    if (!draft) return
    await navigator.clipboard.writeText(`Subject: ${draft.subject}\n\n${draft.body}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const set = (patch: Partial<EmailDraft>) =>
    setDraft(kind, (d) => ({ subject: '', body: '', notes: '', ...d, ...patch }))

  return (
    <div className="emails">
      <div className="status-pills">
        {KINDS.map((k) => (
          <button key={k.value} title={k.hint} className={`pill ${kind === k.value ? 'pill-applied on' : ''}`} onClick={() => setKind(k.value)}>
            {k.label}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Notes for {agent} (optional): interviewer’s name, what you discussed…</span>
        <input value={notes} onChange={(e) => set({ notes: e.target.value })} />
      </label>
      <button className="enhance-btn secondary" onClick={generate} disabled={claude.busy}>
        {claude.busy ? 'Writing…' : draft?.body ? `Rewrite ${kind} email` : `Draft ${kind} email`}
      </button>
      <ClaudeProgress progress={claude.progress} onCancel={claude.cancel} />
      {!claude.busy && <CallCost meta={claude.meta} />}
      {claude.error && <div className="error">{claude.error}</div>}

      {draft?.body && (
        <div className="email-draft">
          <label className="field">
            <span>Subject</span>
            <input value={draft.subject} onChange={(e) => set({ subject: e.target.value })} />
          </label>
          <label className="field">
            <span>Body</span>
            <textarea rows={10} value={draft.body} onChange={(e) => set({ body: e.target.value })} />
          </label>
          <div className="email-actions">
            <button onClick={copy}>{copied ? '✓ Copied' : 'Copy email'}</button>
            {kind === 'follow-up' && (
              <button onClick={() => onSent(kind)} title="Hides the follow-up reminder for a week">
                Mark as sent
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
