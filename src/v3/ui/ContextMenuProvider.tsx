import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ContextMenuRegistry,
  findMenuRegistration,
  menuPosition,
  type ContextMenuItem,
  type MenuRegistration,
} from './contextMenuRegistry'
import { motionTokens } from './buttonMotion'
import { reducedMotionQuery } from '../shell/appearance'
import './contextMenu.css'

interface OpenMenu {
  id: number
  route: string
  owner: HTMLElement
  focus: HTMLElement
  point: { x: number; y: number }
  items: ContextMenuItem[]
}
function restoreFocus(target: HTMLElement) {
  if (!target.isConnected) return
  const previous = target.getAttribute('tabindex')
  if (!target.matches('button,a[href],input,textarea,select,[tabindex]'))
    target.tabIndex = -1
  target.focus({ preventScroll: true })
  if (previous === null) target.removeAttribute('tabindex')
}

export function ContextMenuProvider({
  route,
  enabled = true,
  children,
}: {
  route: string
  enabled?: boolean
  children: ReactNode
}) {
  const registrations = useRef(new Map<HTMLElement, MenuRegistration>())
  const serial = useRef(0)
  const [open, setOpen] = useState<OpenMenu>()
  const register = useCallback((entry: MenuRegistration) => {
    registrations.current.set(entry.element, entry)
    return () => {
      if (registrations.current.get(entry.element) === entry)
        registrations.current.delete(entry.element)
      setOpen((current) =>
        current?.owner === entry.element ? undefined : current,
      )
    }
  }, [])
  const registry = useMemo(
    () => (enabled ? { route, register } : undefined),
    [enabled, route, register],
  )
  useEffect(() => {
    if (!enabled) return
    const request = (event: MouseEvent | KeyboardEvent) => {
      const keyboard = event instanceof KeyboardEvent
      if (
        event.defaultPrevented ||
        (keyboard &&
          event.key !== 'ContextMenu' &&
          !(event.shiftKey && event.key === 'F10'))
      )
        return
      const target =
        event.target instanceof HTMLElement
          ? event.target
          : event.target instanceof Element
            ? event.target.parentElement
            : null
      if (!target || target.closest('.menu1-surface')) return
      // A region with nothing to offer here leaves the place to the region around it:
      // a row list inside a page still gets the page's menu for French text.
      let entry = findMenuRegistration(registrations.current, target, route)
      let items = entry?.items({ target, keyboard }) ?? []
      while (entry && !items.some((item) => !item.disabled)) {
        const around: HTMLElement | null = entry.element.parentElement
        entry = around
          ? findMenuRegistration(registrations.current, around, route)
          : undefined
        items = entry?.items({ target, keyboard }) ?? []
      }
      if (!entry) {
        setOpen(undefined)
        return
      }
      event.preventDefault()
      const rect = target.getBoundingClientRect()
      const active = document.activeElement
      const focus =
        active instanceof HTMLElement &&
        active !== document.body &&
        entry.element.contains(active)
          ? active
          : (target.closest<HTMLElement>('button,a[href],[tabindex]') ??
            entry.element)
      setOpen({
        id: ++serial.current,
        route,
        owner: entry.element,
        focus,
        point: keyboard
          ? { x: rect.left + 12, y: rect.top + Math.min(rect.height, 24) }
          : { x: event.clientX, y: event.clientY },
        items,
      })
    }
    document.addEventListener('contextmenu', request)
    document.addEventListener('keydown', request)
    return () => {
      document.removeEventListener('contextmenu', request)
      document.removeEventListener('keydown', request)
    }
  }, [enabled, route])
  return (
    <ContextMenuRegistry.Provider value={registry}>
      {children}
      {enabled &&
        open?.route === route &&
        createPortal(
          <ContextMenu
            key={open.id}
            menu={open}
            onClosed={() =>
              setOpen((current) =>
                current?.id === open.id ? undefined : current,
              )
            }
          />,
          document.body,
        )}
    </ContextMenuRegistry.Provider>
  )
}

export function ContextMenu({
  menu,
  onClosed,
}: {
  menu: OpenMenu
  onClosed: () => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const rows = useRef<(HTMLButtonElement | null)[]>([])
  const animation = useRef<Animation | undefined>(undefined)
  const [active, setActive] = useState(() =>
    menu.items.findIndex((item) => !item.disabled),
  )
  const [panel, setPanel] = useState<ReactNode>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const closing = useRef(false)
  const morph = useRef<{ from: DOMRect; row: DOMRect } | undefined>(undefined)
  const initial = useRef(true)
  const reduced = useRef(reducedMotionQuery())
  const [highlight, setHighlight] = useState({ y: 4, height: 26 })

  const close = useCallback(
    (restore = true) => {
      const element = surface.current
      if (closing.current) return
      closing.current = true
      if (element) {
        element.inert = true
        element.setAttribute('aria-hidden', 'true')
      }
      if (restore)
        restoreFocus(menu.focus.isConnected ? menu.focus : menu.owner)
      const finish = () => onClosed()
      if (!element?.animate) {
        finish()
        return
      }
      const presented = getComputedStyle(element)
      const from = {
        opacity: presented.opacity,
        transform: presented.transform,
        filter: presented.filter,
      }
      animation.current?.cancel()
      // Closing is a 110 ms fade where it stands (150 ms when motion is reduced).
      animation.current = element.animate(reduced.current.matches ? [{ opacity: from.opacity }, { opacity: 0 }] : [{ opacity: from.opacity, transform: from.transform }, { opacity: 0, transform: from.transform }], {
        duration: reduced.current.matches ? 150 : 110,
        easing: 'ease-out',
        fill: 'forwards',
      })
      animation.current.onfinish = finish
    },
    [menu.focus, menu.owner, onClosed],
  )

  useLayoutEffect(() => {
    const element = surface.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    const place = menuPosition(menu.point, rect, {
      width: window.innerWidth,
      height: window.innerHeight,
    })
    element.style.left = `${place.left}px`
    element.style.top = `${place.top}px`
    element.style.transformOrigin = place.origin
    const token = panel ? '--ease-in-out' : '--ease-out'
    const easing =
      getComputedStyle(element).getPropertyValue(token).trim() ||
      motionTokens.out
    let frames: Keyframe[]
    if (reduced.current.matches) frames = [{ opacity: 0 }, { opacity: 1 }]
    else if (morph.current) {
      const target = element.getBoundingClientRect()
      const invert = (from: DOMRect) =>
        `translate(${from.left - target.left}px,${from.top - target.top}px) scale(${from.width / target.width},${from.height / target.height})`
      element.style.transformOrigin = 'top left'
      frames = [
        { transform: invert(morph.current.from), opacity: 1 },
        { transform: invert(morph.current.row), opacity: 1, offset: 0.2 },
        { transform: 'none', opacity: 1 },
      ]
      morph.current = undefined
    } else
      // Opening grows from where it was asked for: 4px down into place, 0.97 to 1, in 160 ms.
      frames = [
        { transform: 'translate3d(0, -4px, 0) scale(.97)', opacity: 0 },
        { opacity: 1, offset: 0.7 },
        { transform: 'none', opacity: 1 },
      ]
    const opening = !panel && !reduced.current.matches && frames.length === 3 && frames[0].opacity === 0
    animation.current?.cancel()
    animation.current = element.animate?.(frames, {
      duration: reduced.current.matches ? 150 : opening ? 160 : motionTokens.sm * 0.9,
      easing: opening ? 'cubic-bezier(0.2, 0.9, 0.3, 1)' : easing,
    })
    if (initial.current) {
      rows.current[active]?.focus({ preventScroll: true })
      initial.current = false
    }
    let previousSize = {
      width: element.offsetWidth,
      height: element.offsetHeight,
    }
    const resize = new ResizeObserver(() => {
      if (!panel || closing.current) return
      const width = element.offsetWidth,
        height = element.offsetHeight
      if (width === previousSize.width && height === previousSize.height) return
      const presented = element.getBoundingClientRect()
      const from = {
        left: presented.left,
        top: presented.top,
        width: (presented.width * previousSize.width) / width,
        height: (presented.height * previousSize.height) / height,
      }
      previousSize = { width, height }
      const next = menuPosition(
        menu.point,
        { width, height },
        { width: window.innerWidth, height: window.innerHeight },
      )
      element.style.left = `${next.left}px`
      element.style.top = `${next.top}px`
      const live = getComputedStyle(element)
      const first: Keyframe = reduced.current.matches
        ? { opacity: live.opacity }
        : {
            opacity: live.opacity,
            filter: live.filter,
            transform: `translate(${from.left - next.left}px,${from.top - next.top}px) scale(${from.width / width},${from.height / height})`,
          }
      animation.current?.cancel()
      animation.current = element.animate?.(
        [
          first,
          reduced.current.matches
            ? { opacity: 1 }
            : { transform: 'none', opacity: 1, filter: 'blur(0)' },
        ],
        {
          duration: motionTokens.sm * 0.9,
          easing:
            getComputedStyle(element)
              .getPropertyValue('--ease-in-out')
              .trim() || motionTokens.inOut,
        },
      )
    })
    if (panel) resize.observe(element)
    return () => {
      resize.disconnect()
      animation.current?.cancel()
    }
    // Each pane is one persistent surface; pointer/focus changes do not replay entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel])

  useLayoutEffect(() => {
    const row = rows.current[active]
    if (row && !panel)
      setHighlight({ y: row.offsetTop, height: row.offsetHeight || 26 })
  }, [active, panel])
  useEffect(() => {
    const preference = reduced.current
    const outside = (event: PointerEvent) => {
      if (!surface.current?.contains(event.target as Node)) close(false)
    }
    const blur = () => close(false)
    const change = () => {
      if (reduced.current.matches) animation.current?.finish()
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', blur)
    window.addEventListener('resize', blur)
    const scroll = (event: Event) => {
      if (
        event.target instanceof Node &&
        !surface.current?.contains(event.target)
      )
        close(false)
    }
    document.addEventListener('scroll', scroll, true)
    preference.addEventListener('change', change)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('blur', blur)
      window.removeEventListener('resize', blur)
      document.removeEventListener('scroll', scroll, true)
      preference.removeEventListener('change', change)
    }
  }, [close])

  const execute = async (item: ContextMenuItem, index: number) => {
    if (item.disabled || busy || closing.current) return
    if (item.panel && surface.current && rows.current[index]) {
      morph.current = {
        from: surface.current.getBoundingClientRect(),
        row: rows.current[index].getBoundingClientRect(),
      }
      setPanel(item.panel(() => close()))
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await item.run?.()
      if (result instanceof Error) throw result
      close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败，请重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      ref={surface}
      className={`menu1-surface${panel ? ' is-panel' : ''}`}
      role={panel ? undefined : 'menu'}
      aria-label={panel ? undefined : '功能菜单'}
      aria-busy={busy}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
          return
        }
        if (panel) return
        if (event.key === 'Tab') {
          close()
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        event.stopPropagation()
        const enabled = menu.items.flatMap((item, i) =>
          item.disabled ? [] : [i],
        )
        const index = enabled.indexOf(active)
        const next =
          event.key === 'Home'
            ? enabled[0]
            : event.key === 'End'
              ? enabled.at(-1)!
              : enabled[
                  (index +
                    (event.key === 'ArrowDown' ? 1 : enabled.length - 1)) %
                    enabled.length
                ]
        setActive(next)
        rows.current[next]?.focus({ preventScroll: true })
      }}
    >
      {panel ?? (
        <>
          <span
            className="menu1-highlight"
            aria-hidden="true"
            style={{
              transform: `translateY(${highlight.y}px) scaleY(${highlight.height})`,
            }}
          />
          {menu.items.map((item, index) => (
            <div
              key={item.id}
              className={item.separator ? 'menu1-separated' : undefined}
            >
              {item.separator && (
                <div role="separator" className="menu1-separator" />
              )}
              <button
                ref={(element) => {
                  rows.current[index] = element
                }}
                type="button"
                role="menuitem"
                tabIndex={index === active ? 0 : -1}
                aria-disabled={item.disabled || busy || undefined}
                className="menu1-item"
                data-danger={item.danger || undefined}
                onPointerEnter={() => {
                  if (!item.disabled) {
                    setActive(index)
                    rows.current[index]?.focus({ preventScroll: true })
                  }
                }}
                onFocus={() => setActive(index)}
                onClick={() => void execute(item, index)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            </div>
          ))}
        </>
      )}
      <p className="menu1-status" role="status">
        {busy ? '正在处理…' : ''}
      </p>
      {error && (
        <p className="menu1-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
