import { useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ToolbarContext } from './toolbarContext'

function Slot({ name, children }: { name: 'lead' | 'actions'; children: ReactNode }) {
  const toolbar = useContext(ToolbarContext), node = toolbar[name]
  // Outside the shell (a page rendered alone in a test) the content stays where the page is.
  return node ? createPortal(children, node) : <>{children}</>
}
/** After the toolbar's tabs or back control. */
export const ToolbarLead = ({ children }: { children: ReactNode }) => <Slot name="lead">{children}</Slot>
/** At the toolbar's right, before the player. */
export const ToolbarActions = ({ children }: { children: ReactNode }) => <Slot name="actions">{children}</Slot>
