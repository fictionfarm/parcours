import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { OutboxNotice } from './OutboxNotice'

const quiet = { waiting: 0, stuck: 0, rejected: [], foreign: 0, storageFailed: false, full: false }

it('says nothing when everything is saved, and names each kind of trouble otherwise', async () => {
  const { container, rerender } = render(<OutboxNotice state={quiet} />)
  expect(container).toBeEmptyDOMElement()
  const retry = vi.fn(), discard = vi.fn()
  rerender(<OutboxNotice state={{ waiting: 2, stuck: 1, rejected: [{ id: 'x', kind: 'fluency', payload: {}, tries: 1, rejected: '这一轮还没有完成 10 题。' }], foreign: 3, storageFailed: true, full: true }} retry={retry} discard={discard} />)
  // Behind a stuck record the others wait for 现在重试, and the notice says so.
  expect(screen.getByText('后面还有 2 条记录排着，现在重试会按顺序一起发。')).toBeInTheDocument()
  expect(screen.getByText(/1 条记录多次没存上/u)).toBeInTheDocument()
  expect(screen.getByText('有 1 条记录被拒收：这一轮还没有完成 10 题。')).toBeInTheDocument()
  expect(screen.getByText(/3 条未存上的记录属于另一个学习记录文件夹/u)).toBeInTheDocument()
  expect(screen.getByText(/本机暂存写不进去/u)).toBeInTheDocument()
  expect(screen.getByText(/待存的记录已满/u)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '现在重试' }))
  await userEvent.click(screen.getByRole('button', { name: '放弃被拒收的记录' }))
  expect(retry).toHaveBeenCalledOnce(); expect(discard).toHaveBeenCalledOnce()
  rerender(<OutboxNotice state={{ ...quiet, waiting: 2 }} />)
  expect(screen.getByText('有 2 条记录还没存上，会自动重试。')).toBeInTheDocument()
})
