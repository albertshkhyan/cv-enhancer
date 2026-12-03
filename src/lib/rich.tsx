import { Fragment } from 'react'

/** Renders text where **wrapped** segments become bold. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith('**') && part.endsWith('**') ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  )
}

export const uid = (prefix: string) =>
  `${prefix}-${Math.random().toString(36).slice(2, 9)}`
