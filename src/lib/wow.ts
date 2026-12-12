/**
 * "Analysis lands": when Claude's analysis arrives, a terracotta reading line sweeps down the visible part of the
 * page and inks in the review highlights as it passes (bar first, then the tint), while the score ring counts from
 * the score shown before to the new one. Timing sheet: the studio job's motion/wow/timing.md (execution A).
 *
 * Everything here is imperative and screen-only: the line is a sibling of the page inside .stage-inner, the marks
 * get two custom properties each, and the CSS in page.css does the drawing. The CV page markup is never touched.
 */

/** Grip (anticipation), and the line's carry-on after the hit. */
export const A = 140
export const EXIT = 180
const SWEEP_EASE = [0.3, 0.1, 0.55, 0.92] as const
/** Ring-only landing (re-score, highlights off, no review items): starts at 80 ms and counts for 620 ms. */
export const RING_ONLY = { start: 80, D: 620 }

/** A cubic-bezier as y(t) and its inverse t(y), solved by bisection (monotonic curves only). */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const B = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3
  const solve = (f: (s: number) => number, v: number) => {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2
      if (f(m) < v) lo = m
      else hi = m
    }
    return (lo + hi) / 2
  }
  return {
    y: (t: number) => B(y1, y2, solve((s) => B(x1, x2, s), t)),
    t: (y: number) => B(x1, x2, solve((s) => B(y1, y2, s), y)),
  }
}
export const sweep = bezier(...SWEEP_EASE)
const settle = bezier(0.3, 0, 0.3, 1)

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Arc value and shown numeral at time t. Only the arc overshoots (by o points) and settles back; the numeral is
 * clamped and never shows a value past the real score.
 */
export function ringAt(t: number, from: number, to: number, start: number, D: number) {
  const o = Math.sign(to - from) * Math.min(2.5, Math.max(1, 0.12 * Math.abs(to - from)))
  const hit = start + D
  if (to === from) return { arc: to, shown: to }
  if (t <= start) return { arc: from, shown: from }
  if (t <= hit) {
    const p = sweep.y((t - start) / D)
    return { arc: from + (to + o - from) * p, shown: from + (to - from) * p }
  }
  if (t <= hit + 200) return { arc: to + o - 1.18 * o * settle.y((t - hit) / 200), shown: to }
  if (t <= hit + 380) return { arc: to - 0.18 * o * (1 - settle.y((t - hit - 200) / 180)), shown: to }
  return { arc: to, shown: to }
}
/** When the ring is done: settle ends 380 ms after the hit; the delta chip lands at hit + 60 for 240 ms. */
export const ringEnd = (start: number, D: number) => start + D + 380

export const level = (v: number) => (v >= 75 ? 'high' : v >= 50 ? 'mid' : 'low')

// ---------------------------------------------------------------------------------------------------------------
// Geometry: where the line runs (the visible slice of the page body) and when each mark inks.

interface Geometry {
  scale: number
  /** Page coordinates (unscaled px from the page top). */
  y0: number
  y1: number
  /** Where the page's top-left sits in the host (.stage-inner), in host px. */
  originX: number
  originY: number
  D: number
  marks: { el: HTMLElement; top: number; bottom: number; left: number; w: number }[]
}

function measure(page: HTMLElement, stage: HTMLElement, host: HTMLElement): Geometry {
  const pr = page.getBoundingClientRect()
  const sr = stage.getBoundingClientRect()
  const hr = host.getBoundingClientRect()
  const scale = pr.height / page.offsetHeight || 1
  const contentBottom = page.offsetHeight - parseFloat(getComputedStyle(page).paddingBottom)
  const visTop = Math.max(0, (sr.top - pr.top) / scale)
  const visBottom = Math.min(contentBottom, (sr.bottom - pr.top) / scale)
  // Marks only exist in the two-column body, so the line starts under the name and contact row.
  const body = page.querySelector('.cv-columns')
  const bodyTop = body ? (body.getBoundingClientRect().top - pr.top) / scale : 0
  const y0 = Math.max(visTop, bodyTop - 8)
  const y1 = Math.max(y0 + 1, visBottom)
  // Duration follows what the eye travels on screen: 1 ms per on-screen px, 450–1000 ms.
  const D = Math.round(Math.min(1000, Math.max(450, (y1 - y0) * scale)))
  const marks = [...page.querySelectorAll<HTMLElement>('.hl')].map((el) => {
    const r = el.getBoundingClientRect()
    return { el, top: (r.top - pr.top) / scale, bottom: (r.bottom - pr.top) / scale, left: (r.left - pr.left) / scale, w: r.width / scale }
  })
  return { scale, y0, y1, originX: pr.left - hr.left, originY: pr.top - hr.top, D, marks }
}

function lineFor(host: HTMLElement, page: HTMLElement, g: Geometry) {
  let line = host.querySelector<HTMLElement>(':scope > .ink-line')
  if (!line) {
    line = document.createElement('div')
    line.className = 'ink-line'
    line.setAttribute('aria-hidden', 'true')
    host.appendChild(line)
  }
  // Spans the page's text column (13 mm / 12 mm side padding) plus 6 px either side.
  const mm = (page.offsetWidth / 210) * g.scale
  line.style.left = `${g.originX + 13 * mm - 6}px`
  line.style.width = `${page.offsetWidth * g.scale - 25 * mm + 12}px`
  return line
}

const yOf = (g: Geometry, y: number) => g.originY + y * g.scale

// ---------------------------------------------------------------------------------------------------------------
// While Claude works: the line parks at the top of the body and breathes with the ring.

export const BREATHE: KeyframeAnimationOptions = { duration: 1600, iterations: Infinity, easing: 'ease-in-out', direction: 'alternate' }

export function parkLine(host: HTMLElement, page: HTMLElement, stage: HTMLElement) {
  if (reducedMotion()) return
  const g = measure(page, stage, host)
  const line = lineFor(host, page, g)
  line.dataset.state = 'parked'
  line.style.transform = `translateY(${yOf(g, g.y0) + 2}px) scaleX(.35)`
  line.style.opacity = '0.35'
  line.getAnimations().forEach((a) => a.cancel())
  line.animate([{ opacity: 0.35 }, { opacity: 0.8 }], BREATHE)
}

/** Cancel or error: the parked line fades out in 150 ms. */
export function unparkLine(host: HTMLElement) {
  const line = host.querySelector<HTMLElement>(':scope > .ink-line[data-state="parked"]')
  if (!line) return
  const op = getComputedStyle(line).opacity
  line.getAnimations().forEach((a) => a.cancel())
  line.dataset.state = 'leaving'
  line.animate([{ opacity: op }, { opacity: 0 }], { duration: 150, fill: 'forwards' }).finished.then(() => line.remove(), () => {})
}

// ---------------------------------------------------------------------------------------------------------------
// The landing.

export interface InkRun {
  /** The sweep duration (0 when no line ran). */
  D: number
  sweepOn: boolean
  END: number
  /** Jump to the final state and clean up. */
  finish: () => void
}

/**
 * Ink the page's current marks. With motion: line grip → sweep over the visible slice → exit, and every mark inks
 * when the line reaches its top (off-screen marks are inked at once, unseen). With reduced motion: one 150 ms fade.
 */
export function playInk(host: HTMLElement, page: HTMLElement, stage: HTMLElement): InkRun {
  const rm = reducedMotion()
  const g = measure(page, stage, host)
  const parked = host.querySelector<HTMLElement>(':scope > .ink-line')
  const lineOpacity = parked ? parseFloat(getComputedStyle(parked).opacity) || 0.35 : 0.35
  parked?.getAnimations().forEach((a) => a.cancel())

  // Writes: two custom properties per mark, then one class.
  const D = rm ? 0 : g.D
  let lastInk = 0
  for (const m of g.marks) {
    let delay = 0
    if (!rm) {
      if (m.bottom < g.y0 || m.top > g.y1) delay = -2000
      else delay = A + D * sweep.t(Math.min(1, Math.max(0, (m.top - g.y0) / (g.y1 - g.y0)))) + 0.1 * m.left
    }
    const dur = Math.round(Math.min(360, Math.max(200, 0.75 * m.w)))
    m.el.style.setProperty('--ink-delay', `${Math.round(delay)}ms`)
    m.el.style.setProperty('--ink-dur', `${dur}ms`)
    lastInk = Math.max(lastInk, delay + 50 + dur)
  }
  host.classList.remove('is-stale', 'is-pending')
  host.classList.add('is-inking')

  let line: HTMLElement | null = null
  if (!rm) {
    line = lineFor(host, page, g)
    line.dataset.state = 'sweep'
    line.style.transform = ''
    line.style.opacity = ''
    const yA = yOf(g, g.y0) + 2
    const yB = yOf(g, g.y1)
    const L = A + D + EXIT
    line.animate(
      [
        { offset: 0, transform: `translateY(${yA}px) scaleX(.35)`, opacity: lineOpacity, easing: 'cubic-bezier(.2,.8,.2,1)' },
        { offset: A / L, transform: `translateY(${yA}px) scaleX(1)`, opacity: 1, easing: `cubic-bezier(${SWEEP_EASE.join(',')})` },
        { offset: (A + D) / L, transform: `translateY(${yB}px) scaleX(1)`, opacity: 1, easing: 'cubic-bezier(.2,.6,.4,1)' },
        { offset: 1, transform: `translateY(${yB + 14}px) scaleX(1)`, opacity: 0 },
      ],
      { duration: L, fill: 'both' },
    )
    // The trailing wash exists only while the line moves.
    line.animate(
      [
        { offset: 0, opacity: 0 },
        { offset: A / L, opacity: 0, easing: 'cubic-bezier(.2,.8,.2,1)' },
        { offset: (A + 160) / L, opacity: 1 },
        { offset: (A + D) / L, opacity: 1 },
        { offset: 1, opacity: 0 },
      ],
      { duration: L, fill: 'both', pseudoElement: '::before' },
    )
  }

  const END = rm ? 150 : Math.max(A + D + EXIT, lastInk)
  let done = false
  const finish = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    line?.remove()
    host.classList.remove('is-inking')
    for (const m of g.marks) {
      m.el.style.removeProperty('--ink-delay')
      m.el.style.removeProperty('--ink-dur')
    }
    if (import.meta.env.DEV) devHooks.ink = null
  }
  const timer = import.meta.env.DEV && devHooks.frozen ? 0 : window.setTimeout(finish, END + 50)
  const run: InkRun = { D, sweepOn: !rm, END, finish }
  if (import.meta.env.DEV) devHooks.ink = run
  return run
}

/** Dev-only handles for the frozen-clock capture (see App's ?wowdemo); stays empty in production builds. */
export const devHooks: { frozen: boolean; ink: InkRun | null; ring: ((t: number) => void) | null } = { frozen: false, ink: null, ring: null }
