import type { ReactNode } from 'react'
import { Panel } from './Panel'
import { ScrollArea } from './ScrollArea'

export function Workspace({ children, aside, footer, label = '工作区', asideLabel = '提示与反馈', fitAside = false }: {
  children: ReactNode; aside: ReactNode; footer?: ReactNode; label?: string; asideLabel?: string; fitAside?: boolean
}) {
  return <div className="page5-columns workspace5">
    <section className="page5-stack" aria-label={label}><ScrollArea className="page5-scroll" label={`${label}内容`}>{children}</ScrollArea>{footer && <div className="page5-footer">{footer}</div>}</section>
    <Panel tone="rose" className={`page5-stack${fitAside ? ' page5-fit-panel' : ''}`} aria-label={asideLabel}><ScrollArea className="page5-scroll" label={`${asideLabel}内容`}>{aside}</ScrollArea></Panel>
  </div>
}
