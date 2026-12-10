import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { referenceApi } from '../api'
import type { TenseReference } from '../words/types'
import { TensesPage } from './Tenses'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('keeps all 18 authored tense entries in one keyboard-reachable index and opens the last detail', async () => {
  const entries: TenseReference[] = Array.from({ length: 18 }, (_, index) => ({
    key: `tense-${index + 1}`, labelZh: `自编时态 ${index + 1}`, level: 'A1', engineTense: null,
    formationZh: `构成说明 ${index + 1}`, formationExamples: [], uses: [], contrastZh: '自编对照', pitfalls: [], points: [],
  }))
  vi.spyOn(referenceApi, 'tenses').mockResolvedValue(entries)
  const user = userEvent.setup()
  render(<MemoryRouter initialEntries={['/tenses']}><Routes>
    <Route path="/tenses" element={<TensesPage />} />
    <Route path="/tenses/:key" element={<TensesPage />} />
  </Routes></MemoryRouter>)
  const list = screen.getByRole('navigation', { name: '时态索引' })
  await within(list).findByRole('link', { name: /^自编时态 18/ })
  expect(within(list).getAllByRole('link')).toHaveLength(18)
  expect(screen.queryByRole('navigation', { name: '时态列表分页' })).toBeNull()
  // The level control sits over the index; the index's links follow it in the Tab order.
  screen.getByRole('radio', { name: '全部' }).focus()
  for (const entry of entries) {
    await user.tab()
    const link = within(list).getByRole('link', { name: new RegExp(`^${entry.labelZh}\\s*A1$`) })
    expect(link).toHaveFocus()
    expect(link).toHaveAttribute('href', `/tenses/${entry.key}`)
  }
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('heading', { level: 2, name: '自编时态 18' })).toHaveFocus()
  expect(screen.getByText('构成说明 18')).toBeVisible()
})
