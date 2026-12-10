import { CaretDown } from '@phosphor-icons/react'
import { useCallback, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'

/** A pull-down menu in the look of the app's context menu (contextMenu.css): the arrow keys move
    between items, Escape and a click outside close it and give focus back to the button. */
export function Menu({ label, buttonLabel, open, onOpenChange, align = 'start', disabled, children }: {
  label: string; buttonLabel: ReactNode; open: boolean; onOpenChange: (open: boolean) => void
  align?: 'start' | 'end'; disabled?: boolean; children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), surface = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = useCallback((focus = true) => { onOpenChange(false); if (focus) trigger.current?.focus({ preventScroll: true }) }, [onOpenChange])
  const items = () => Array.from(surface.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? [])
  useEffect(() => {
    if (!open) return
    requestAnimationFrame(() => (surface.current?.querySelector<HTMLElement>('[role^="menuitem"][aria-checked="true"]') ?? items()[0])?.focus({ preventScroll: true }))
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) close(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, close])
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const list = items(), at = list.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1
      : (at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length
    list[next]?.focus({ preventScroll: true })
  }
  return <div className="ai-menu" ref={root} onBlur={(event) => { if (open && !event.currentTarget.contains(event.relatedTarget)) onOpenChange(false) }}>
    <button ref={trigger} type="button" className="ai-menu-button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled}
      onClick={() => onOpenChange(!open)} onKeyDown={(event) => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); onOpenChange(true) } }}>
      {buttonLabel}<CaretDown size={12} weight="bold" aria-hidden="true" />
    </button>
    {open && <div ref={surface} id={id} className="menu1-surface ai-menu-surface" data-align={align} role="menu" aria-label={label} onKeyDown={keys}>{children}</div>}
  </div>
}

export function MenuItem({ children, onSelect, disabled, checked, danger, lang }: {
  children: ReactNode; onSelect: () => void; disabled?: boolean; checked?: boolean; danger?: boolean; lang?: string
}) {
  return <button type="button" className="menu1-item" role={checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={checked} tabIndex={-1}
    aria-disabled={disabled || undefined} data-danger={danger || undefined} lang={lang} onClick={() => { if (!disabled) onSelect() }}>{children}</button>
}

export const MenuSeparator = () => <div role="separator" className="menu1-separator" />
export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="ai-menu-label" role="presentation">{children}</div>
