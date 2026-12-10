import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react'

export interface ContextMenuItem {
  id: string
  label: string
  icon?: ReactNode
  disabled?: boolean
  danger?: boolean
  separator?: boolean
  run?: () => void | Promise<unknown>
  panel?: (close: () => void) => ReactNode
}
export interface MenuRequest {
  target: HTMLElement
  keyboard: boolean
}
export type MenuItems = (request: MenuRequest) => ContextMenuItem[]
export interface MenuRegistration {
  element: HTMLElement
  items: MenuItems
  route: string
}
export const ContextMenuRegistry = createContext<
  | {
      route: string
      register: (entry: MenuRegistration) => () => void
    }
  | undefined
>(undefined)

/** A registration belongs to this mounted route and this exact DOM region. */
export function useContextMenuRegion<T extends HTMLElement>(
  root: RefObject<T | null>,
  items: MenuItems,
) {
  const registry = useContext(ContextMenuRegistry)
  const latest = useRef(items)
  useLayoutEffect(() => {
    latest.current = items
  })
  const registered = useRef<
    | { element: HTMLElement; registry: typeof registry; dispose: () => void }
    | undefined
  >(undefined)
  useEffect(() => {
    const element = root.current
    if (
      registered.current?.element === element &&
      registered.current?.registry === registry
    )
      return
    registered.current?.dispose()
    registered.current = undefined
    if (registry && element)
      registered.current = {
        element,
        registry,
        dispose: registry.register({
          element,
          route: registry.route,
          items: (request) => latest.current(request),
        }),
      }
  })
  // StrictMode replays unmount/mount: clear the marker so the next effect registers again.
  useLayoutEffect(() => () => {
    registered.current?.dispose()
    registered.current = undefined
  }, [])
}
export const preservesSystemMenu = (target: Element) =>
  Boolean(
    target.closest(
      'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[data-context-menu="system"],nav,[hidden],[inert]',
    ),
  )

export function findMenuRegistration(
  registry: Map<HTMLElement, MenuRegistration>,
  target: HTMLElement,
  route: string,
) {
  if (preservesSystemMenu(target)) return undefined
  for (
    let element: HTMLElement | null = target;
    element;
    element = element.parentElement
  ) {
    const entry = registry.get(element)
    if (entry?.route === route) return entry
  }
  return undefined
}

export function menuPosition(
  point: { x: number; y: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
) {
  const flipX = point.x + size.width > viewport.width - 8
  const flipY = point.y + size.height > viewport.height - 8
  return {
    left: Math.max(
      8,
      Math.min(
        flipX ? point.x - size.width : point.x,
        viewport.width - size.width - 8,
      ),
    ),
    top: Math.max(
      8,
      Math.min(
        flipY ? point.y - size.height : point.y,
        viewport.height - size.height - 8,
      ),
    ),
    origin: `${flipX ? 'right' : 'left'} ${flipY ? 'bottom' : 'top'}`,
  }
}
