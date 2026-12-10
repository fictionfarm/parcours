import { useRef, useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { useDialogFocus } from '@/legacy/useArchiveDialogFocus'

afterEach(cleanup)

function Reader() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLElement>(null)
  useDialogFocus(open, dialog, trigger)
  return <>
    <button ref={trigger} onClick={() => setOpen(true)}>继续阅读</button>
    <a href="#outside">其他学习</a>
    {open && <section ref={dialog} role="dialog" aria-label="阅读" tabIndex={-1}>
      <button>文章目录</button>
      <button onClick={() => setOpen(false)}>关闭阅读</button>
    </section>}
  </>
}

describe('reading layer keyboard continuity', () => {
  it('contains forward and backward tab navigation and returns focus to the reading entry', async () => {
    const user = userEvent.setup()
    render(<Reader />)
    await user.click(screen.getByRole('button', { name: '继续阅读' }))
    expect(screen.getByRole('button', { name: '文章目录' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: '关闭阅读' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: '文章目录' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: '关闭阅读' }))
    expect(screen.getByRole('button', { name: '继续阅读' })).toHaveFocus()
  })
})
