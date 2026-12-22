// Workspace icons (not used on the CV page). Drawn on a 20 px grid with slightly uneven
// strokes so they read as hand-made, not as a stock icon set. All are decorative (aria-hidden):
// every button that uses one also has a text label or aria-label.
const base = {
  width: 18,
  height: 18,
  viewBox: '0 0 20 20',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  className: 'ui-icon',
}

/** Pencil, tip down-left. */
export const EditIcon = () => (
  <svg {...base}>
    <path d="M13.6 3.3c.8-.8 2.1-.7 2.9.1.8.8.8 2 0 2.8L7.3 15.4l-3.9 1.1 1.1-3.8z" />
    <path d="M12.2 4.8l2.9 2.9" />
  </svg>
)

/** An editor's asterisk: three uneven strokes, like a mark in a margin. */
export const EnhanceIcon = () => (
  <svg {...base}>
    <path d="M10 2.8c.1 2.4 0 5.6-.1 14.3" />
    <path d="M3.6 6.6c2.2 1.1 7.6 4.2 12.9 6.9" />
    <path d="M16.3 6.3c-2.4 1.4-7.4 4.6-12.6 7.3" />
  </svg>
)

/** Envelope with the flap closed (a raised flap reads as a house at 16 px). */
export const LetterIcon = () => (
  <svg {...base}>
    <path d="M3 5.4c4.6-.2 9.4-.2 14 .1.2 3.1.2 6.1 0 9.2-4.6.3-9.4.3-14 0-.2-3.1-.2-6.2 0-9.3z" />
    <path d="M3.3 5.8l6.6 5.1 6.8-5.1" />
  </svg>
)

/** Two stacked application cards. */
export const AppsIcon = () => (
  <svg {...base}>
    <path d="M4.2 7.2c3.9-.2 7.8-.2 11.7.1.2 2.9.2 5.9 0 8.8-3.9.2-7.8.2-11.7 0-.2-3-.2-6 0-8.9z" />
    <path d="M5.8 4.3c2.8-.2 5.6-.2 8.4 0" />
    <path d="M7.5 11.6h5.2" />
  </svg>
)

export const UndoIcon = () => (
  <svg {...base}>
    <path d="M7.4 5.2L3.8 8.6l3.7 3.2" />
    <path d="M4.2 8.6c4-.3 7.5-.4 9.3.8 2.3 1.6 2.1 5.3-.6 6.1" />
  </svg>
)

export const RedoIcon = () => (
  <svg {...base}>
    <path d="M12.6 5.2l3.6 3.4-3.7 3.2" />
    <path d="M15.8 8.6c-4-.3-7.5-.4-9.3.8-2.3 1.6-2.1 5.3.6 6.1" />
  </svg>
)

/** A sheet with an arrow coming out of it. */
export const ExportIcon = () => (
  <svg {...base}>
    <path d="M10 3v8.6" />
    <path d="M6.6 8.6L10 12l3.5-3.4" />
    <path d="M3.8 12.8c0 1.6.1 2.8.3 3.6 3.9.2 7.9.2 11.8 0 .2-.8.3-2 .3-3.6" />
  </svg>
)

export const MoreIcon = () => (
  <svg {...base} strokeWidth={2.2}>
    <path d="M4.5 10.1h.01M10 9.9h.01M15.5 10.1h.01" />
  </svg>
)

/** A page, for the Preview switch. */
export const PageIcon = () => (
  <svg {...base}>
    <path d="M5 2.9c2.6-.1 5.2-.1 7.6.1l2.6 2.7c.1 3.6.1 7.3-.1 10.9-3.4.2-6.8.2-10.1 0-.2-4.6-.2-9.1 0-13.7z" />
    <path d="M12.5 3.1v2.8h2.6" />
    <path d="M7.4 9.3h5.2M7.4 12.3h3.6" />
  </svg>
)

/** Brand mark: a folded page with a pen tick. */
export const BrandMark = () => (
  <svg {...base} width={26} height={26} viewBox="0 0 26 26" className="brand-mark">
    <path d="M6 3.4c3.6-.2 7.2-.2 10.6.1L21 7.8c.2 4.9.2 9.9-.1 14.8-4.9.3-9.9.3-14.8 0-.3-6.4-.3-12.8-.1-19.2z" />
    <path d="M16.5 3.6v4.3h4.4" />
    <path className="brand-tick" d="M9.2 15.2l2.6 2.5c1.6-2.7 3.4-4.8 5.6-6.6" />
  </svg>
)

/** A key, bow at the top left, bit down-right. */
export const KeyIcon = () => (
  <svg {...base}>
    <circle cx="6.6" cy="6.7" r="3.4" />
    <path d="M9.1 9.2l7.4 7.3" />
    <path d="M13.4 13.2l1.9-1.8M15.4 15.3l1.6-1.5" />
  </svg>
)

/** Plus, strokes slightly off-square. */
export const PlusIcon = () => (
  <svg {...base}>
    <path d="M10.1 4.2c-.1 3.8 0 7.6-.1 11.6" />
    <path d="M4.2 10.1c3.9-.1 7.7 0 11.6-.2" />
  </svg>
)

/** Close (×). */
export const CloseIcon = () => (
  <svg {...base} strokeWidth={1.8}>
    <path d="M5.6 5.5c3 3 5.9 6 8.9 9" />
    <path d="M14.4 5.6c-2.9 3-5.8 5.9-8.8 8.9" />
  </svg>
)
