import { useEffect, useState, type ReactNode } from 'react'
import { USAGE_EVENT, type CallMeta, type Progress } from '../lib/api'
import { DEMO } from '../lib/demo'
import { activeKey, modelLabel, openAiSettings, PROVIDERS, useAiSettings } from '../lib/ai/settings'
import { KeyIcon } from './UiIcons'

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

/**
 * Sidebar footer: which AI runs the app's AI features (your key, the local server, or nothing in the demo),
 * month-to-date spend for that route, and the button that opens AI settings.
 */
export function UsageBadge() {
  const settings = useAiSettings()
  const byok = !!activeKey(settings)
  const [server, setServer] = useState<{ monthCost: number; monthCalls: number; totalCost: number } | null>(null)
  const [mine, setMine] = useState<{ cost: number; calls: number } | null>(null)
  useEffect(() => {
    const load = () => {
      if (byok) import('../lib/ai/browser').then((m) => setMine(m.browserUsageThisMonth()))
      else if (!DEMO)
        fetch('/api/usage')
          .then((r) => (r.ok ? r.json() : null))
          .then(setServer)
          .catch(() => setServer(null))
    }
    load()
    window.addEventListener(USAGE_EVENT, load)
    return () => window.removeEventListener(USAGE_EVENT, load)
  }, [byok])

  const p = PROVIDERS[settings.provider]
  const spend = (cost: number, calls: number) => `≈${formatCost(cost)} this month · ${calls} call${calls === 1 ? '' : 's'}`
  let text: ReactNode
  let title = ''
  if (byok) {
    text = (
      <>
        <b>{modelLabel(settings.provider, settings.models[settings.provider])}</b> · your key
        {mine && mine.calls > 0 && <> · {spend(mine.cost, mine.calls)}</>}
      </>
    )
    title = `Requests go from this browser straight to ${p.host}. Spend is estimated from this browser's calls; your ${p.company} billing page is the exact figure.`
  } else if (DEMO) {
    text = <>Demo · fictional sample CV</>
    title = 'Online demo. Add your Anthropic or OpenAI API key to run the AI on your own CV.'
  } else {
    text = server ? <>Local server key · API {spend(server.monthCost, server.monthCalls)}</> : <>Local server key</>
    title = server
      ? `Estimated Anthropic API spend logged by this app (data/usage.json). All time: ${formatCost(server.totalCost)}. Your Console's billing page is the exact figure.`
      : 'AI features use the local server’s Anthropic login.'
  }

  return (
    <div className="ai-footer">
      <span className={`usage-badge${DEMO && !byok ? ' demo-note' : ''}`} title={title || undefined}>
        {text}
      </span>
      <button className={`ai-key-btn${DEMO && !byok ? ' cta' : ''}`} onClick={() => openAiSettings()} aria-haspopup="dialog">
        <KeyIcon />
        <span>{byok ? 'AI settings' : 'Add API key'}</span>
      </button>
    </div>
  )
}
