import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { MoreIcon } from './UiIcons'

export interface MoreItem {
  label: string
  run: () => void
  disabled?: boolean
  /** The action moves focus itself (opens an input or another list), so don't return focus to the More button. */
  keepFocus?: boolean
}

/**
 * The phone header's More (⋯) menu: a menu button with the actions that don't fit the one-row header.
 * Keyboard: Enter/Space/↓ opens on the first item, ↑ on the last; ↑/↓/Home/End move; Esc closes and returns
 * focus to the button; Tab closes. A click outside closes it. Hidden at 600 px and up (the actions are in the toolbar).
 */
export function MoreMenu({ items, buttonRef }: { items: (MoreItem | 'sep')[]; buttonRef: RefObject<HTMLButtonElement | null> }) {
  const [open, setOpen] = useState<false | 'first' | 'last'>(false)
  const wrap = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()

  const enabled = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])]
  const close = (focusButton: boolean) => {
    setOpen(false)
    if (focusButton) buttonRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const list = enabled()
    ;(open === 'last' ? list[list.length - 1] : list[0])?.focus()
    const outside = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(e.key === 'ArrowDown' ? 'first' : 'last')
    }
  }
  const onMenuKey = (e: KeyboardEvent) => {
    const list = enabled()
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    const go = (j: number) => {
      e.preventDefault()
      list[(j + list.length) % list.length]?.focus()
    }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(list.length - 1)
    else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close(true)
    } else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <div className="more-wrap" ref={wrap}>
      <button
        ref={buttonRef}
        className="more"
        aria-label="More actions"
        title="More"
        aria-haspopup="menu"
        aria-expanded={!!open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close(false) : setOpen('first'))}
        onKeyDown={onButtonKey}
      >
        <MoreIcon />
      </button>
      {open && (
        <div className="more-menu" role="menu" id={id} aria-label="More actions" ref={menu} onKeyDown={onMenuKey}>
          {items.map((it, i) =>
            it === 'sep' ? (
              <div key={i} role="separator" />
            ) : (
              <button
                key={it.label}
                role="menuitem"
                tabIndex={-1}
                disabled={it.disabled}
                onClick={() => {
                  close(!it.keepFocus)
                  it.run()
                }}
              >
                {it.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  )
}
