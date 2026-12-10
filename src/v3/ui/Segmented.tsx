import { useRef } from 'react'

/** A macOS segmented control: one Tab stop; the arrow keys, Home and End move and choose at once,
    as src/v3/ui/FilterTabs does. Styles: .rd-seg in src/v3/pages/pages7.css. `hints` gives an option
    a tooltip and accessible description (such as its status); `muted` marks options that are not ready (a ring after the name)
    but can still be chosen. */
export function Segmented<T extends string | number>({ label, items, value, onChange, hints, muted }: {
  label: string; items: readonly (readonly [T, string])[]; value: T | undefined; onChange: (value: T) => void
  hints?: Partial<Record<T, string>>; muted?: readonly T[]
}) {
  const buttons = useRef(new Map<T, HTMLButtonElement>())
  // A value that is not among the options (a choice no longer offered) leaves none of them checked.
  const chosen = items.findIndex(([key]) => key === value)
  const at = Math.max(0, chosen)
  return <div className="rd-seg" role="radiogroup" aria-label={label} onKeyDown={(event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !items.length) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (at + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length
    onChange(items[next][0]); buttons.current.get(items[next][0])?.focus()
  }}>
    {items.map(([key, text], index) => <button key={key} type="button" role="radio" aria-checked={index === chosen} tabIndex={index === at ? 0 : -1}
      title={hints?.[key]} aria-description={hints?.[key]} data-muted={muted?.includes(key) || undefined}
      ref={(element) => { if (element) buttons.current.set(key, element); else buttons.current.delete(key) }}
      onClick={() => onChange(key)}>{text}</button>)}
  </div>
}
