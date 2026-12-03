import type { Resume } from '../data/types'
import type { Application, AppStatus, CvVersion, EmailKind } from '../lib/workspace'
import { CompareSync } from './CompareSync'
import { EmailDrafts } from './EmailDrafts'
import { InterviewPrep } from './InterviewPrep'

export const STATUSES: { value: AppStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'applied', label: 'Applied' },
  { value: 'interview', label: 'Interview' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
]

const today = () => new Date().toISOString().slice(0, 10)
const daysSince = (date: string) => Math.floor((Date.now() - new Date(`${date}T00:00:00`).getTime()) / 86_400_000)

/** Applied a week or more ago (or followed up a week or more ago) and still no answer. */
export function followUpDue(a: Application): number | null {
  if (a.status !== 'applied' || !a.appliedAt) return null
  const last = [a.appliedAt, a.followedUpAt].filter(Boolean).sort().pop()!
  const days = daysSince(last)
  return days >= 7 ? days : null
}
const scoreOf = (v: CvVersion) => v.analysis.rescore?.score ?? v.analysis.result?.matchScore ?? null
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : u ? `https://${u}` : '')

interface Props {
  versions: CvVersion[]
  active: CvVersion
  setApplication: (id: string, fn: (a: Application) => Application) => void
  switchVersion: (id: string) => void
  patchVersion: (id: string, fn: (v: CvVersion) => CvVersion) => void
  /** Replaces the active version's CV as one undoable change. */
  updateResume: (next: Resume, label: string) => void
}

export function ApplicationsPanel({ versions, active, setApplication, switchVersion, patchVersion, updateResume }: Props) {
  const master = versions[0]
  const due = followUpDue(active.application)
  const markSent = (_kind: EmailKind) => set({ followedUpAt: today() })
  const isMaster = active.id === versions[0].id
  const jobs = versions.slice(1)
  const a = active.application
  const set = (patch: Partial<Application>) => setApplication(active.id, (x) => ({ ...x, ...patch }))
  const letter = active.cover.letter
  const counts = STATUSES.map((s) => ({ ...s, n: jobs.filter((j) => j.application.status === s.value).length }))

  return (
    <div className="editor applications">
      {isMaster ? (
        <div className="info-card">
          <strong>This is your Master CV.</strong> To track an application, create a version for the job with{' '}
          <em>+ New</em> at the top, then fill in its details here.
        </div>
      ) : (
        <section className="app-card">
          <h4 className="r-title">This application · {active.name}</h4>
          <div className="status-pills">
            {STATUSES.map((s) => (
              <button
                key={s.value}
                className={`pill pill-${s.value} ${a.status === s.value ? 'on' : ''}`}
                onClick={() => set({ status: s.value, appliedAt: s.value !== 'draft' && !a.appliedAt ? today() : a.appliedAt })}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className="grid2">
            <label className="field">
              <span>Company</span>
              <input value={a.company} onChange={(e) => set({ company: e.target.value })} />
            </label>
            <label className="field">
              <span>Role</span>
              <input value={a.role} onChange={(e) => set({ role: e.target.value })} />
            </label>
          </div>
          {letter && (!a.company || !a.role) && (letter.company || letter.role) && (
            <button
              className="link-btn"
              onClick={() => set({ company: a.company || letter.company, role: a.role || letter.role })}
            >
              Use “{[letter.role, letter.company].filter(Boolean).join(' at ')}” from the cover letter
            </button>
          )}
          <div className="grid2">
            <label className="field">
              <span>
                Job link {a.url && <a href={safeUrl(a.url)} target="_blank" rel="noreferrer">open ↗</a>}
              </span>
              <input value={a.url} placeholder="https://…" onChange={(e) => set({ url: e.target.value })} />
            </label>
            <label className="field">
              <span>Date applied</span>
              <input type="date" value={a.appliedAt} onChange={(e) => set({ appliedAt: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>Notes (contacts, interview dates, salary…)</span>
            <textarea rows={4} value={a.notes} onChange={(e) => set({ notes: e.target.value })} />
          </label>
          {due !== null && (
            <div className="stale">
              ⏰ Applied {due} days ago with no answer. Time for a follow-up (see Email drafts below).
            </div>
          )}
        </section>
      )}

      {!isMaster && (
        <>
          <details className="app-section">
            <summary>🔀 Compare &amp; sync with Master</summary>
            <CompareSync
              key={active.id}
              version={active.resume}
              master={master.resume}
              base={active.syncBase}
              onSync={(next, count) => {
                updateResume(next, `Synced ${count} change${count === 1 ? '' : 's'} from Master`)
                patchVersion(active.id, (v) => ({ ...v, syncBase: structuredClone(master.resume) }))
              }}
            />
          </details>
          <details className="app-section" open={a.status === 'interview'}>
            <summary>🎤 Interview prep{active.interview ? ` (${active.interview.questions.length} questions)` : ''}</summary>
            <InterviewPrep
              key={active.id}
              version={active}
              setInterview={(fn) => patchVersion(active.id, (v) => ({ ...v, interview: fn(v.interview) }))}
            />
          </details>
          <details className="app-section" open={due !== null}>
            <summary>✉️ Email drafts</summary>
            <EmailDrafts
              key={active.id}
              version={active}
              setDraft={(kind, fn) => patchVersion(active.id, (v) => ({ ...v, emails: { ...v.emails, [kind]: fn(v.emails[kind]) } }))}
              onSent={markSent}
            />
          </details>
        </>
      )}

      <section className="r-section">
        <h4 className="r-title">All applications ({jobs.length})</h4>
        {jobs.length > 0 && (
          <div className="status-summary">
            {counts.filter((c) => c.n).map((c) => (
              <span key={c.value} className={`pill pill-${c.value} on small`}>{c.n} {c.label.toLowerCase()}</span>
            ))}
          </div>
        )}
        {jobs.length === 0 && <p className="hint">No job versions yet.</p>}
        <div className="app-list">
          {jobs
            .slice()
            .sort((x, y) => (y.application.appliedAt || '').localeCompare(x.application.appliedAt || '') || y.createdAt - x.createdAt)
            .map((v) => {
              const s = scoreOf(v)
              const st = STATUSES.find((x) => x.value === v.application.status)!
              return (
                <button key={v.id} className={`app-row ${v.id === active.id ? 'current' : ''}`} onClick={() => switchVersion(v.id)}>
                  <div className="app-row-main">
                    <div className="app-row-name">{v.name}</div>
                    <div className="app-row-sub">
                      {[v.application.role, v.application.company].filter(Boolean).join(' · ') || 'No company/role yet'}
                      {v.application.appliedAt && ` · ${v.application.appliedAt}`}
                    </div>
                  </div>
                  {followUpDue(v.application) !== null && (
                    <span className="followup-badge" title="Applied a week or more ago with no answer">⏰ Follow up</span>
                  )}
                  {s !== null && <span className="app-score">{Math.round(s)}%</span>}
                  <span className={`pill pill-${st.value} on small`}>{st.label}</span>
                </button>
              )
            })}
        </div>
      </section>
    </div>
  )
}
