import { useContext, type AnchorHTMLAttributes } from 'react'
import { OpenSettingsContext } from './settingsContext'

/** A link to 设置 inside a page. 设置 is a sheet, not a place: the link opens it where you are, so
    the page under it (a draft, an answer, a place in a text) is still there when it closes. The
    address stays #/settings for a new window or a page rendered outside the shell. */
export function SettingsLink({ onClick, ...props }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const open = useContext(OpenSettingsContext)
  return <a {...props} href="#/settings" onClick={(event) => {
    onClick?.(event)
    if (!open || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    open()
  }} />
}
