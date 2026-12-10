import type { ReactNode, Ref } from 'react'
import { ToolbarActions, ToolbarLead } from '../shell/toolbarSlots'

/** `hideTitle` keeps the h1 for screen readers only, when the selected sidebar entry already names the page.
    `toolbar` (the readers) puts the actions in the window's toolbar, with the title beside the way
    back, and leaves the heading itself above the text. */
export function PageHead({ title, subtitle, info, actions, children, headingRef, titleLang, hideTitle = false, toolbar = false }: {
  title: string; subtitle?: string; info?: ReactNode; actions?: ReactNode; children?: ReactNode; headingRef?: Ref<HTMLHeadingElement>; titleLang?: 'fr' | 'zh'; hideTitle?: boolean; toolbar?: boolean
}) {
  return <header className="page3-head page5-head" data-toolbar={toolbar || undefined}>
    <div className="page5-title"><h1 lang={titleLang} ref={headingRef} tabIndex={-1} className={hideTitle ? 'sr-only' : undefined}>{title}</h1>
      {subtitle && <p className="page5-subtitle" lang="fr">{subtitle}</p>}{children}</div>
    {toolbar && <ToolbarLead><span className="v8-toolbar-title" lang={titleLang} aria-hidden="true">{title}</span></ToolbarLead>}
    {(info || actions) && <div className="page5-head-right">{info && <div className="page5-info">{info}</div>}{toolbar ? <ToolbarActions><span className="v8-toolbar-group">{actions}</span></ToolbarActions> : actions}</div>}
  </header>
}
