import { useEffect, useRef, type CSSProperties, type MouseEvent } from 'react'
import { safeUrl } from '../lib/safeUrl'
import { LINE_PX } from '../lib/tighten'
import type { PageMeasure } from './PageFit'
import { STATUS_LABEL, type Kind, type Mark, type MarkLookup } from '../lib/highlights'
import type { Resume } from '../data/types'
import { Rich } from '../lib/rich'
import { AtIcon, CalendarIcon, DiamondIcon, LinkIcon, PhoneIcon, PinIcon } from './Icons'

export function Decoration({ color }: { color: string }) {
  return (
    <svg className="cv-decoration" viewBox="0 0 400 300" aria-hidden>
      {Array.from({ length: 7 }).map((_, i) => (
        <circle key={i} cx={420} cy={-40} r={140 + i * 26} fill="none" stroke={color} strokeOpacity={0.18} />
      ))}
      <circle cx={120} cy={96} r={13} fill="none" stroke={color} strokeOpacity={0.3} />
      <circle cx={120} cy={96} r={6} fill="none" stroke={color} strokeOpacity={0.3} />
      <circle cx={140} cy={8} r={4} fill="none" stroke={color} strokeOpacity={0.3} />
      <circle cx={200} cy={60} r={4} fill="none" stroke={color} strokeOpacity={0.3} />
    </svg>
  )
}

export function CvHeader({ resume: r }: { resume: Resume }) {
  return (
    <header className="cv-header">
      <h1>{r.name}</h1>
      <div className="cv-title">{r.title}</div>
      <div className="cv-contact">
        {r.phone && (
          <span>
            <PhoneIcon /> {r.phone}
          </span>
        )}
        {r.email && (
          <span>
            <AtIcon /> <a href={`mailto:${r.email}`}>{r.email}</a>
          </span>
        )}
        {r.portfolioLabel && (
          <span>
            <LinkIcon />{' '}
            {r.portfolioUrl ? (
              <a href={safeUrl(r.portfolioUrl)} className="underline">{r.portfolioLabel}</a>
            ) : (
              <span className="underline">{r.portfolioLabel}</span>
            )}
          </span>
        )}
        {r.location && (
          <span>
            <PinIcon /> {r.location}
          </span>
        )}
      </div>
    </header>
  )
}

function Meta({ start, end, location }: { start: string; end: string; location: string }) {
  const dates = [start, end].filter(Boolean).join(' - ')
  return (
    <div className="cv-meta">
      {dates && (
        <span>
          <CalendarIcon /> {dates}
        </span>
      )}
      {location && (
        <span>
          <PinIcon /> {location}
        </span>
      )}
    </div>
  )
}

interface MarkProps {
  /** Review marks to highlight (screen only); omitted when highlights are off. */
  marks?: MarkLookup
  onMarkClick?: (mark: Mark, el: HTMLElement) => void
  /** Reports how many A4 pages the CV takes and how far it runs past page 1. */
  onMeasure?: (m: PageMeasure) => void
}

export function ResumePreview({ resume, marks, onMarkClick, onMeasure }: { resume: Resume } & MarkProps) {
  const r = resume
  const pageRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const el = pageRef.current
    if (!el || !onMeasure) return
    const measure = () => {
      const mm = el.offsetWidth / 210
      const a4 = 297 * mm
      // Where the content ends (the page's own bottom padding is not content).
      const contentBottom = el.offsetHeight - parseFloat(getComputedStyle(el).paddingBottom)
      // Content may run to within 6mm of the page edge and still count as fitting.
      const over = contentBottom - (a4 - 6 * mm)
      onMeasure({
        pages: over > 0 ? Math.max(2, Math.ceil(contentBottom / a4)) : 1,
        overflowLines: over > 0 ? Math.ceil(over / LINE_PX) : 0,
      })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [onMeasure])

  /** Props that highlight an item and make it clickable when it has a review mark. */
  const hl = (kind: Kind, id: string, text?: string, base = '') => {
    const m = marks?.(kind, id, text)
    if (!m) return { className: base || undefined }
    return {
      className: `${base} hl hl-${m.status}`.trim(),
      title: `${STATUS_LABEL[m.status]}: ${m.reason}`,
      onClick: (e: MouseEvent<HTMLElement>) => {
        e.stopPropagation()
        onMarkClick?.(m, e.currentTarget)
      },
    }
  }

  return (
    <article ref={pageRef} className="cv-page" style={{ '--accent': r.accent } as CSSProperties}>
      <Decoration color={r.accent} />

      <CvHeader resume={r} />

      <div className="cv-columns">
        <div className="cv-col-main">
          {r.summary && (
            <section>
              <h2>Summary</h2>
              <p className="cv-text">
                <Rich text={r.summary} />
              </p>
            </section>
          )}

          {r.experience.length > 0 && (
            <section>
              <h2>Experience</h2>
              {r.experience.map((e) => (
                <div className="cv-entry" key={e.id}>
                  <div {...hl('experience', e.id, undefined, 'cv-entry-head')}>
                    <h3>{e.role}</h3>
                    <div className="cv-company">{e.company}</div>
                  </div>
                  <Meta start={e.start} end={e.end} location={e.location} />
                  <ul>
                    {e.bullets.filter(Boolean).map((b, i) => (
                      <li key={i} {...hl('bullet', e.id, b)}>
                        <Rich text={b} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}

          {r.projects.length > 0 && (
            <section>
              <h2>Projects</h2>
              {r.projects.map((p) => (
                <div key={p.id} {...hl('project', p.id, undefined, 'cv-entry')}>
                  <h3>{p.name}</h3>
                  <Meta start={p.start} end={p.end} location={p.location} />
                  <p className="cv-text">
                    <Rich text={p.description} />
                  </p>
                </div>
              ))}
            </section>
          )}

          {r.sections.filter((sec) => sec.column === 'main').map((sec) => (
            <section key={sec.id}>
              <h2>{sec.title}</h2>
              {sec.items.map((it) => (
                <div className="cv-entry" key={it.id}>
                  {it.title && <h3>{it.title}</h3>}
                  {it.subtitle && <div className="cv-company">{it.subtitle}</div>}
                  <Meta start={it.start} end={it.end} location={it.location} />
                  {it.description && (
                    <p className="cv-text">
                      <Rich text={it.description} />
                    </p>
                  )}
                </div>
              ))}
            </section>
          ))}
        </div>

        <div className="cv-col-side">
          {r.skills.length > 0 && (
            <section>
              <h2>Skills</h2>
              <div className="cv-skills">
                {r.skills.map((s, i) => (
                  <span key={i} {...hl('skill', s, undefined, 'cv-skill')}>{s}</span>
                ))}
              </div>
            </section>
          )}

          {r.achievements.length > 0 && (
            <section>
              <h2>Key Achievements</h2>
              {r.achievements.map((a) => (
                <div key={a.id} {...hl('achievement', a.id, undefined, 'cv-achievement')}>
                  <DiamondIcon color={r.accent} />
                  <div>
                    <h4>{a.title}</h4>
                    <p className="cv-text">
                      <Rich text={a.description} />
                    </p>
                  </div>
                </div>
              ))}
            </section>
          )}

          {r.sections.filter((sec) => sec.column === 'side').map((sec) => (
            <section key={sec.id}>
              <h2>{sec.title}</h2>
              {sec.items.map((it) => (
                <div className="cv-side-item" key={it.id}>
                  <div className="cv-side-line">
                    <h4>{it.title}</h4>
                    {(it.start || it.end) && <span className="cv-side-date">{[it.start, it.end].filter(Boolean).join(' - ')}</span>}
                  </div>
                  {it.subtitle && <div className="cv-side-sub">{it.subtitle}</div>}
                  {it.description && (
                    <p className="cv-text">
                      <Rich text={it.description} />
                    </p>
                  )}
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </article>
  )
}
