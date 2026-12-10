import type { ReactNode } from 'react'

/** An empty or failed state: one line saying what is missing, and the one thing to do about it.
    Never a paragraph of explanation. Styles: .v8-empty in v8.css. */
export function Empty({ title, action, alert }: { title: string; action?: ReactNode; alert?: boolean }) {
  return <div className="v8-empty" role={alert ? 'alert' : 'status'}>
    <p>{title}</p>
    {action}
  </div>
}
