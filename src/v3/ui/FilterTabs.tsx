import { useRef } from 'react'

export interface FilterTab { value: string; label: string; id: string; panelId: string; disabled?: boolean }
/** Instant filters use automatic activation and one Tab stop. Supply matching tabpanels. */
export function FilterTabs({ label, items, value, onChange }: {
  label: string; items: FilterTab[]; value: string; onChange: (value: string) => void
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const enabled = items.filter((item) => !item.disabled)
  const selected = enabled.find((item) => item.value === value) ?? enabled[0]
  return <div className="filter5" role="tablist" aria-label={label} onKeyDown={(event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !enabled.length) return
    event.preventDefault()
    const index = enabled.findIndex((item) => item.value === selected?.value)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length
    onChange(enabled[next].value); buttons.current.get(enabled[next].value)?.focus()
  }}>
    {items.map((item) => <button type="button" role="tab" key={item.value} id={item.id} aria-controls={item.panelId}
      ref={(element) => { if (element) buttons.current.set(item.value, element); else buttons.current.delete(item.value) }}
      aria-selected={item.value === selected?.value} tabIndex={item.value === selected?.value ? 0 : -1} disabled={item.disabled}
      onClick={() => onChange(item.value)}>{item.label}</button>)}
  </div>
}
