import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { OpenSettingsContext } from './settingsContext'
import { SettingsLink } from './settingsLink'

it('opens 设置 where you are instead of following the address', () => {
  const open = vi.fn()
  render(<OpenSettingsContext.Provider value={open}><SettingsLink>设置 › AI 服务</SettingsLink></OpenSettingsContext.Provider>)
  const link = screen.getByRole('link', { name: '设置 › AI 服务' })
  expect(link).toHaveAttribute('href', '#/settings')
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
  fireEvent(link, click)
  expect(open).toHaveBeenCalledTimes(1)
  expect(click.defaultPrevented).toBe(true)
})

it('is a plain link outside the shell and for a modified click', () => {
  const open = vi.fn()
  const { rerender } = render(<SettingsLink>设置</SettingsLink>)
  const outside = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
  fireEvent(screen.getByRole('link', { name: '设置' }), outside)
  expect(outside.defaultPrevented).toBe(false)
  rerender(<OpenSettingsContext.Provider value={open}><SettingsLink>设置</SettingsLink></OpenSettingsContext.Provider>)
  const modified = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true })
  fireEvent(screen.getByRole('link', { name: '设置' }), modified)
  expect(open).not.toHaveBeenCalled()
  expect(modified.defaultPrevented).toBe(false)
})
