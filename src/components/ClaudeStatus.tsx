import { useEffect, useState, type ReactNode } from 'react'
import { USAGE_EVENT, type CallMeta, type Progress } from '../lib/api'
import { DEMO } from '../lib/demo'
import { refreshAccount, signOut, useAccount } from '../lib/account'

const FIELD_LABELS: Record<string, string> = {
  matchScore: 'the score',
  assessment: 'the assessment',
  missingKeywords: 'missing keywords',
  questions: 'questions for you',
  rewrittenHeadline: 'the headline',
  headlineReason: 'the headline',
  rewrittenSummary: 'the summary',
  bulletSuggestions: 'bullet rewrites',
  projectSuggestions: 'project rewrites',
  achievementSuggestions: 'achievement rewrites',
  skillsOrder: 'the skills order',
  skillsToAdd: 'skills to add',
  tips: 'tips',
  review: 'the CV review',
  paragraphs: 'the letter',
  changes: 'the cuts',
  pitch: 'your pitch',
  questionsToAsk: 'questions to ask them',
  body: 'the email',
}

const humanize = (f: string) => FIELD_LABELS[f] ?? f.replace(/([A-Z])/g, ' $1').toLowerCase()

export const formatCost = (usd: number) => (usd === 0 ? '$0' : usd < 0.01 ? '<$0.01' : `$${usd.toFixed(usd < 1 ? 3 : 2)}`)

/** Live status of a running Claude call: phase, what is being written, elapsed time, cancel. */
export function ClaudeProgress({ progress, onCancel }: { progress: Progress | null; onCancel: () => void }) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!progress) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [progress])
  if (!progress) return null

  const seconds = Math.floor((Date.now() - progress.startedAt) / 1000)
  const what =
    progress.phase === 'thinking'
      ? `${progress.agent ?? 'Claude'} is thinking…`
      : `Writing ${progress.field ? humanize(progress.field) : 'the answer'}…`
  return (
    <div className="claude-progress">
      <span className="spinner" />
      <span className="what">{what}</span>
      <span className="secs">
        {seconds}s{progress.chars ? ` · ${(progress.chars / 1000).toFixed(1)}k chars` : ''}
      </span>
      <button onClick={onCancel} title="Stop the request (you pay only for what was generated so far)">Cancel</button>
    </div>
  )
}

export function CallCost({ meta }: { meta: CallMeta | null }) {
  if (!meta) return null
  return (
    <div className="call-cost" title={`${meta.model} · ${meta.inputTokens.toLocaleString()} input + ${meta.outputTokens.toLocaleString()} output tokens`}>
      Done in {meta.seconds}s · ≈{formatCost(meta.cost)}
    </div>
  )
}

/** What leaves the browser when an AI feature runs on the hosted site. */
export const PRIVACY_NOTE =
  'AI features send your CV text (without phone, email or links) and the job description through this site to Anthropic. Nothing is stored on this site’s server; your CVs stay in this browser.'

/**
 * Sidebar footer. Hosted: sign-in state, AI status, this month's spend against the budget, sign out.
 * Local: the dev server's own Anthropic login and its logged spend.
 */
export function UsageBadge() {
  return DEMO ? <AccountFooter /> : <LocalFooter />
}

const spend = (cost: number, calls: number) => `≈${formatCost(cost)} this month · ${calls} call${calls === 1 ? '' : 's'}`

function AccountFooter() {
  const account = useAccount()
  useEffect(() => {
    const load = () => void refreshAccount()
    window.addEventListener(USAGE_EVENT, load)
    return () => window.removeEventListener(USAGE_EVENT, load)
  }, [])
  const [leaving, setLeaving] = useState(false)

  let text: ReactNode
  let title = PRIVACY_NOTE
  let action: ReactNode = null
  if (!account.loaded) text = <>Checking sign-in…</>
  else if (!account.signIn) {
    text = <>Demo · fictional sample CV</>
    title = account.ai.reason || 'AI features are not available on this deployment. The analysis you see is a saved sample.'
  } else if (!account.user) {
    text = <>Demo · sign in for AI</>
    action = (
      <a className="ai-key-btn cta" href="/api/auth/login">
        Sign in with Google
      </a>
    )
  } else {
    const u = account.usage
    text = (
      <>
        <span className="acct-line">{account.user.email}</span>
        <span className="acct-line">
          {account.ai.available ? (
            <>
              <b>Claude</b>
              {u && <> · ≈{formatCost(u.monthUsd)} of ${u.budgetUsd} this month · {u.calls} call{u.calls === 1 ? '' : 's'}</>}
            </>
          ) : (
            account.ai.reason || 'AI unavailable'
          )}
        </span>
      </>
    )
    title = account.ai.available
      ? `${PRIVACY_NOTE} Spend is this site’s estimate; the Anthropic Console is the exact figure.`
      : account.ai.reason
    action = (
      <button
        className="ai-key-btn"
        disabled={leaving}
        onClick={() => {
          setLeaving(true)
          void signOut().finally(() => setLeaving(false))
        }}
      >
        {leaving ? 'Signing out…' : 'Sign out'}
      </button>
    )
  }

  return (
    <div className="ai-footer">
      <span className={`usage-badge${account.user ? ' two-line' : ' demo-note'}`} title={title || undefined}>
        {text}
      </span>
      {action}
    </div>
  )
}

function LocalFooter() {
  const [server, setServer] = useState<{ monthCost: number; monthCalls: number; totalCost: number } | null>(null)
  useEffect(() => {
    const load = () => {
      void fetch('/api/usage')
        .then((r) => (r.ok ? (r.json() as Promise<{ monthCost: number; monthCalls: number; totalCost: number }>) : null))
        .then(setServer)
        .catch(() => setServer(null))
    }
    load()
    window.addEventListener(USAGE_EVENT, load)
    return () => window.removeEventListener(USAGE_EVENT, load)
  }, [])
  const title = server
    ? `Estimated Anthropic API spend logged by this app (data/usage.json). All time: ${formatCost(server.totalCost)}. Your Console's billing page is the exact figure.`
    : 'AI features use the local server’s Anthropic login.'
  return (
    <div className="ai-footer">
      <span className="usage-badge" title={title}>
        {server ? <>Local server key · API {spend(server.monthCost, server.monthCalls)}</> : <>Local server key</>}
      </span>
    </div>
  )
}
