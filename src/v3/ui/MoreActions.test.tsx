import { useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { MoreActions } from './MoreActions'

afterEach(cleanup)
it('opens with Enter/Space, tabs through tools, and returns focus on Escape without bubbling', async () => {
  const user = userEvent.setup(), outerKey = vi.fn()
  render(<div onKeyDown={outerKey}><MoreActions><a href="#contents">目录</a><button>单双页</button></MoreActions><button>下一项</button></div>)
  const trigger = screen.getByRole('button', { name: '更多' })
  expect(screen.queryByRole('link', { name: '目录' })).toBeNull()
  await user.tab(); expect(trigger).toHaveFocus()
  await user.keyboard('{Enter}'); expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await user.tab(); expect(screen.getByRole('link', { name: '目录' })).toHaveFocus()
  await user.tab(); expect(screen.getByRole('button', { name: '单双页' })).toHaveFocus()
  outerKey.mockClear()
  await user.keyboard('{Escape}'); expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false'); expect(outerKey).not.toHaveBeenCalled()
  await user.keyboard(' '); expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await user.tab(); await user.tab(); await user.tab()
  expect(screen.getByRole('button', { name: '下一项' })).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
})
it('runs a tool before closing, leaves repeatable tools open, and closes on outside click', async () => {
  const user = userEvent.setup()
  function Tools() {
    const [double, setDouble] = useState(false)
    return <><MoreActions><button data-keep-open>字号</button><button aria-pressed={double} onClick={() => setDouble(!double)}>单双页</button></MoreActions><p>{double ? '双页已选' : '单页已选'}</p><button>外面</button></>
  }
  render(<Tools />)
  const trigger = screen.getByRole('button', { name: '更多' })
  await user.click(trigger); await user.click(screen.getByRole('button', { name: '字号' }))
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await user.tab(); await user.keyboard('{Enter}')
  expect(screen.getByText('双页已选')).toBeVisible(); expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await user.click(trigger); await user.click(screen.getByRole('button', { name: '外面' }))
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
})
it('submits a page jump by keyboard and closes the disclosure', async () => {
  const user = userEvent.setup(), submit = vi.fn()
  render(<MoreActions><form onSubmit={(event) => { event.preventDefault(); submit(new FormData(event.currentTarget).get('page')) }}>
    <input name="page" aria-label="页码" /><button type="submit">跳转</button>
  </form></MoreActions>)
  await user.tab(); await user.keyboard('{Enter}'); await user.tab(); await user.type(screen.getByRole('textbox', { name: '页码' }), '5{Enter}')
  expect(submit).toHaveBeenCalledWith('5')
  expect(screen.getByRole('button', { name: '更多' })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('button', { name: '更多' })).toHaveFocus()
})
