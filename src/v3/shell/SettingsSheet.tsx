import { useEffect, useRef } from 'react'
import { SettingsPage } from '../pages/Settings'
import { CloseIcon } from './icons'

/** 设置 as a sheet over whatever page is open (⌘, or the gear at the sidebar's foot). The page
    underneath keeps its place; Esc, the close button or a click outside puts the sheet away. */
export function SettingsSheet({ open, close }: { open: boolean; close: () => void }) {
  const sheet = useRef<HTMLDivElement>(null)
  const opener = useRef<Element | null>(null)
  useEffect(() => {
    if (!open) return
    opener.current = document.activeElement
    sheet.current?.focus({ preventScroll: true })
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close() } }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true })
    }
  }, [open, close])
  if (!open) return null
  return <div className="v8-sheet-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) close() }}>
    <div className="v8-sheet" role="dialog" aria-modal="true" aria-labelledby="settings-sheet-title" tabIndex={-1} ref={sheet}>
      <header className="v8-sheet-head">
        <h2 id="settings-sheet-title">设置</h2>
        <button type="button" className="v8-icon-btn" aria-label="关闭设置" title="关闭 Esc" onClick={close}><CloseIcon /></button>
      </header>
      <div className="v8-sheet-body"><SettingsPage /></div>
    </div>
  </div>
}
