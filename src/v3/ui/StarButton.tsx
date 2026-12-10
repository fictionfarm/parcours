import type { ComponentProps } from 'react'
export function StarButton({ pressed, label = '星标', ...props }: Omit<ComponentProps<'button'>, 'children'> & { pressed: boolean; label?: string }) {
  return <button type="button" {...props} className={`btn3 quiet star5 ${props.className ?? ''}`} aria-pressed={pressed} aria-label={label}><span aria-hidden="true">{pressed ? '★' : '☆'}</span></button>
}
