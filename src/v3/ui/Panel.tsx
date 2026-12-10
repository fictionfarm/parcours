import { createContext, useContext, useEffect, useId, type ComponentProps } from 'react'

const InPanel = createContext(false)
export function Panel({ tone = 'paper', title, children, className = '', ...props }: ComponentProps<'section'> & {
  tone?: 'sage' | 'oat' | 'rose' | 'paper'; title?: string
}) {
  const nested = useContext(InPanel), titleId = useId()
  useEffect(() => {
    if (import.meta.env.DEV && nested) console.warn('Panel 不应嵌套：请将内容直接排在同一区域内。')
  }, [nested])
  return <InPanel.Provider value={true}><section aria-labelledby={title ? titleId : undefined} {...props} className={`panel5 panel5-${tone} ${className}`}>
    {title && <h2 id={titleId}>{title}</h2>}{children}
  </section></InPanel.Provider>
}
