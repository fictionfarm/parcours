import { useContext, useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { PlayerPanel } from './PlayerPanel'
import { StepContext } from './stepContext'
import { groupOf, navigationFor, parentFor, rememberTab, type NavigationTab } from './navigation'
import { onTabDrag } from './pageMotion'
import { BackIcon } from './icons'

/** The toolbar: at the left, this area's tabs or the way back (never both); then what the page
    puts in (`lead`, `actions`); the player last. One place for each, on every page. */
export function Topbar({ slots }: { slots?: { lead: (node: HTMLElement | null) => void; actions: (node: HTMLElement | null) => void } }) {
  const { step } = useContext(StepContext)
  const location = useLocation()
  const navigate = useNavigate()
  const page = navigationFor(location.pathname, location.search)
  const parent = parentFor(location.pathname, location.search)
  const tabs = parent ? undefined : groupOf(page)?.tabs
  useEffect(() => { if (!parent) rememberTab(page) }, [page, parent])
  // ⌘[ goes back, as in Finder and Safari.
  useEffect(() => {
    if (!parent) return
    const back = (event: KeyboardEvent) => {
      if (event.key !== '[' || !event.metaKey || event.shiftKey || event.altKey) return
      event.preventDefault(); void navigate(parent.to)
    }
    window.addEventListener('keydown', back)
    return () => window.removeEventListener('keydown', back)
  }, [parent, navigate])
  return <header className="topbar" aria-label="学习工具栏">
    <div className="v8-toolbar-left">
      {parent && <Link className="v8-back" to={parent.to} aria-label={`返回${parent.label}`} title="返回 ⌘[" draggable={false}><BackIcon /><span>{parent.label}</span></Link>}
      {tabs && <Tabs tabs={tabs} current={page} />}
      <div className="v8-toolbar-lead" ref={slots?.lead} />
    </div>
    {/* The middle names the step and how far along it is, once work has really started. */}
    <div className="step-progress">{step && <><span>{step.title}</span>{step.progress && <span> · {step.progress}</span>}{step.ratio !== undefined && <span className="v8-step-bar" aria-hidden="true"><span style={{ width: `${Math.round(Math.max(0, Math.min(1, step.ratio)) * 100)}%` }} /></span>}</>}</div>
    <div className="v8-toolbar-right">
      <div className="v8-toolbar-actions" ref={slots?.actions} />
      <PlayerPanel />
    </div>
    <NoRepeatedTitle />
  </header>
}

/** An area's parts. The thumb slides to the chosen tab, and follows a two-finger swipe on the page. */
function Tabs({ tabs, current }: { tabs: NavigationTab[]; current?: string }) {
  const host = useRef<HTMLElement>(null)
  const at = Math.max(0, tabs.findIndex((tab) => tab.to === current))
  const place = (progress = 0) => {
    const nav = host.current
    if (!nav) return
    const links = [...nav.querySelectorAll<HTMLElement>('a')]
    const from = links[at], to = links[Math.max(0, Math.min(links.length - 1, at + Math.sign(progress)))] ?? from
    if (!from) return
    const share = Math.min(1, Math.abs(progress))
    nav.style.setProperty('--thumb-x', `${from.offsetLeft + (to.offsetLeft - from.offsetLeft) * share}px`)
    nav.style.setProperty('--thumb-w', `${from.offsetWidth + (to.offsetWidth - from.offsetWidth) * share}px`)
  }
  useLayoutEffect(() => { place() })
  useEffect(() => onTabDrag((progress) => {
    host.current?.toggleAttribute('data-dragging', progress !== 0)
    place(progress)
  }))
  return <nav className="v8-tabs" ref={host} aria-label="本区页签" style={{ '--count': tabs.length } as CSSProperties}>
    <span className="v8-tabs-thumb" aria-hidden="true" />
    {tabs.map((tab, index) => <Link key={tab.to} to={tab.to} aria-current={index === at ? 'page' : undefined} draggable={false}>{tab.label}</Link>)}
  </nav>
}

/** A page title that only repeats the selected sidebar entry or tab is kept for screen readers and
    taken off the screen (pages7.css, `h1[data-rd-repeats]`): the shell already says where you
    are. The toolbar is on every page, so this is where every page's title is checked. */
function NoRepeatedTitle() {
  useEffect(() => {
    const main = document.getElementById('main-content') ?? document.querySelector('.main3')
    const shell = document.querySelector('.app3')
    if (!main || !shell) return
    const mark = () => {
      const here = new Set([...shell.querySelectorAll('.sidebar a[aria-current="page"] .nav-label, .v8-tabs a[aria-current="page"]')].map((node) => node.textContent?.trim()))
      for (const title of main.querySelectorAll<HTMLElement>('.page5-head h1')) title.toggleAttribute('data-rd-repeats', here.has(title.textContent?.trim()))
    }
    mark()
    const observer = new MutationObserver(mark)
    observer.observe(main, { childList: true, subtree: true, characterData: true })
    observer.observe(shell, { subtree: true, attributes: true, attributeFilter: ['aria-current'] })
    return () => observer.disconnect()
  }, [])
  return null
}
