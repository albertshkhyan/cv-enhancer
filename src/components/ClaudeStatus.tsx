import { useEffect, useState } from 'react'
import { USAGE_EVENT, type CallMeta, type Progress } from '../lib/api'
import { DEMO, REPO_URL } from '../lib/demo'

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
      ? 'Claude is thinking…'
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

/** Month-to-date API spend, refreshed after every Claude call. */
export function UsageBadge() {
  const [usage, setUsage] = useState<{ monthCost: number; monthCalls: number; totalCost: number } | null>(null)
  useEffect(() => {
    if (DEMO) return
    const load = () =>
      fetch('/api/usage')
        .then((r) => (r.ok ? r.json() : null))
        .then(setUsage)
        .catch(() => setUsage(null))
    load()
    window.addEventListener(USAGE_EVENT, load)
    return () => window.removeEventListener(USAGE_EVENT, load)
  }, [])
  if (DEMO)
    return (
      <span className="demo-note">
        Online demo with a fictional sample CV · Claude runs in the{' '}
        <a href={REPO_URL} target="_blank" rel="noreferrer">local app</a>
      </span>
    )
  if (!usage) return null
  return (
    <span
      className="usage-badge"
      title={`Estimated Anthropic API spend logged by this app (data/usage.json). All time: ${formatCost(usage.totalCost)}. Your Console's billing page is the exact figure.`}
    >
      API this month: ≈{formatCost(usage.monthCost)} · {usage.monthCalls} call{usage.monthCalls === 1 ? '' : 's'}
    </span>
  )
}
