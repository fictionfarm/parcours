import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import { emptyRecords } from '@/learn/mainlineFixture'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { ListeningSavedResult } from './ListeningSavedResult'

afterEach(cleanup)

it('leads back to 档案 › 听 by its own address, not the old 我的 tab', () => {
  render(<MemoryRouter><RecordsContext.Provider value={{ records: emptyRecords() } as RecordsState}><ListeningSavedResult sessionId="l-missing" /></RecordsContext.Provider></MemoryRouter>)
  expect(screen.getByText('没有找到这次听力记录。')).toBeVisible()
  expect(screen.getByRole('link', { name: '回到我的听力记录' })).toHaveAttribute('href', `/me/archive?tab=${encodeURIComponent('听')}`)
})
