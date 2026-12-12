/**
 * DEV ONLY (loaded by App under import.meta.env.DEV with ?wowdemo; never part of a production build).
 * Replays "analysis lands" on the data already in the workspace, without calling Claude, and exposes a frozen
 * clock for frame captures: window.__wowdemo.{work, land, cancel, freeze, seek, sample}.
 */
import { flushSync } from 'react-dom'
import { devHooks } from './wow'
import type { ClaudeKind } from '../components/Enhancer'

export interface DemoApi {
  setBusy: (k: ClaudeKind | null) => void
  land: (kind: ClaudeKind, from: number) => void
}

export function install(api: () => DemoApi) {
  const all = () => {
    document.body.offsetWidth // make sure CSS animations exist before reading them
    return document.getAnimations()
  }
  // Animations that existed before the landing (tab fade, view slide…) are left alone by seek().
  let before = new Set<Animation>()
  const demo = {
    /** Start the working state (stale marks, parked line, breathing ring). */
    work: (kind: ClaudeKind = 'analyze') => flushSync(() => api().setBusy(kind)),
    cancel: () => flushSync(() => api().setBusy(null)),
    /** The result lands; `from` is the score shown before. */
    land: (kind: ClaudeKind = 'analyze', from = 61) => {
      before = new Set(all())
      flushSync(() => api().land(kind, from))
    },
    /** Call before seeking a sweep that starts later (the pending sweep below 1000 px). */
    mark: () => {
      before = new Set(all())
    },
    /** Freeze: transitions off, rAF loops replaced by seek(). Call before land(). */
    freeze: () => {
      devHooks.frozen = true
      const st = document.createElement('style')
      st.textContent = '*, *::before, *::after { transition: none !important; }'
      document.head.appendChild(st)
    },
    seek: (t: number) => {
      for (const a of all()) {
        if (before.has(a)) continue
        a.pause()
        a.currentTime = t
      }
      devHooks.ring?.(t)
    },
    /** Where things are now: ink progress of the marks, line, ring numeral, chip. */
    sample: () => {
      let inked = 0, partial = 0, hidden = 0
      const marks = [...document.querySelectorAll<HTMLElement>('.cv-page .hl')]
      for (const el of marks) {
        const cs = getComputedStyle(el, '::before')
        const sx = cs.transform === 'none' ? 1 : new DOMMatrix(cs.transform).a
        const v = sx * parseFloat(cs.opacity)
        if (v > 0.99) inked++
        else if (v < 0.01) hidden++
        else partial++
      }
      const line = document.querySelector<HTMLElement>('.ink-line')
      const chip = document.querySelector<HTMLElement>('.score .delta')
      return {
        total: marks.length, inked, partial, hidden,
        lineY: line ? Math.round(new DOMMatrix(getComputedStyle(line).transform).m42) : null,
        lineOpacity: line ? +parseFloat(getComputedStyle(line).opacity).toFixed(2) : null,
        number: document.querySelector('.ring-num span')?.textContent ?? null,
        arc: document.querySelector<HTMLElement>('.ring')?.style.getPropertyValue('--v') ?? null,
        level: document.querySelector<HTMLElement>('.score')?.dataset.level ?? null,
        chipOpacity: chip ? +parseFloat(getComputedStyle(chip).opacity).toFixed(2) : null,
        ink: devHooks.ink ? { D: devHooks.ink.D, END: Math.round(devHooks.ink.END) } : null,
      }
    },
  }
  ;(window as unknown as { __wowdemo: typeof demo }).__wowdemo = demo
}
