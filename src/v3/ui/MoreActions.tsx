import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'

/** A disclosure for secondary tools; native controls keep their own Tab/key behavior. */
export function MoreActions({ children, open: controlledOpen, onOpenChange }: { children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [localOpen, setLocalOpen] = useState(false)
  const open = controlledOpen ?? localOpen
  const setOpen = onOpenChange ?? setLocalOpen
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const close = useCallback(() => { setOpen(false); trigger.current?.focus({ preventScroll: true }) }, [setOpen])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open, setOpen, close])
  return <div className="more5" ref={root} onKeyDown={(event) => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close() }
  }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <button ref={trigger} type="button" className="btn3 quiet" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>更多</button>
    <div id={id} className="more5-tools" role="group" aria-label="更多工具" hidden={!open} onSubmit={close} onClick={(event) => {
      const control = event.target instanceof Element ? event.target.closest('button, a') : null
      if (control && !control.hasAttribute('data-keep-open')) close()
    }}>{children}</div>
  </div>
}
