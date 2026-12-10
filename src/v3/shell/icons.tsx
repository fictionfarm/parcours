import type { ReactNode, SVGProps } from 'react'
import type { NavigationIcon } from './navigation'

/* The shell's own line icons (Neon): 16 px, 1.45 px strokes, round ends. Drawn here, not taken
   from the icon set, so the six entries, the gear and the sidebar toggle share one weight. */
function Line({ children, ...rest }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{children}</svg>
}
const entries: Record<NavigationIcon, ReactNode> = {
  today: <><circle cx="8" cy="8" r="3" /><path d="M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M12.5 3.5l-1.1 1.1M4.6 11.4l-1.1 1.1" /></>,
  shelf: <path d="M3 2.5h3v11H3zM6 3.5h3v10H6zM9.2 4.2l2.8-.8 2 10.1-2.8.8z" />,
  listening: <><path d="M2.5 9.5V8a5.5 5.5 0 0 1 11 0v1.5" /><rect x="2" y="9" width="2.6" height="4.2" rx="1.2" /><rect x="11.4" y="9" width="2.6" height="4.2" rx="1.2" /></>,
  practice: <><path d="M3 4.5h6M3 8h10M3 11.5h7" /><path d="M11.5 3l1.8 1.8-3 3H8.5V6l3-3z" /></>,
  me: <><circle cx="8" cy="5.2" r="2.6" /><path d="M3 13.4c.7-2.4 2.6-3.7 5-3.7s4.3 1.3 5 3.7" /></>,
  ai: <><path d="M8 2l1.4 3.9L13.5 7.3 9.4 8.7 8 12.8 6.6 8.7 2.5 7.3l4.1-1.4L8 2z" /><path d="M12.6 11.2l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5.5-1.3z" /></>,
}
export const EntryIcon = ({ name }: { name: NavigationIcon }) => <Line>{entries[name]}</Line>
export const GearIcon = () => <Line strokeWidth="1.4"><circle cx="8" cy="8" r="2.3" /><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" /></Line>
export const SidebarIcon = () => <Line strokeWidth="1.4"><rect x="2" y="2.6" width="12" height="10.8" rx="2.2" /><path d="M6.2 2.6v10.8" /></Line>
export const BackIcon = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5" /></svg>
export const CloseIcon = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
