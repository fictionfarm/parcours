import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import { db } from '@/db/db'
import { LegacyListeningTaskBoundary } from './LegacyListeningTaskBoundary'

afterEach(async () => { cleanup(); await db.delete(); await db.open() })
function Destination() { const location = useLocation(); return <output>{location.pathname}{location.search}</output> }

it.each([
  ['/listening?week=3&task=task-w3-input', 3, 'planned'],
  ['/listening?source=edito-student&task=task-w3-input', 3, 'planned'],
  ['/listening/daily?week=3&task=task-w3-input', 3, 'planned'],
  ['/listening/dictation?week=3&task=task-w3-input', 3, 'planned'],
  ['/listening/dictation?week=4&task=task-w3-input', 3, 'completed'],
  ['/listening/daily?week=64&task=task-w64-input', 64, 'planned'],
] as const)('resolves the actual lesson task before mounting free audio at %s', async (entry, week, status) => {
  const task = { id: `task-w${week}-input`, weekId: week, category: 'input' as const, title: '历史自定义听读名', required: true, plannedMinutes: 20, actualMinutes: status === 'completed' ? 12 : 0, scheduledDate: '2026-09-05', status, updatedAt: '2026-09-05T00:00:00Z', ...(status === 'completed' ? { completedAt: '2026-09-05T01:00:00Z' } : {}) }
  await db.tasks.add(task)
  render(<MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/listening" element={<LegacyListeningTaskBoundary>{() => <button>播放今日节目</button>}</LegacyListeningTaskBoundary>} />
    <Route path="/listening/daily" element={<LegacyListeningTaskBoundary>{() => <button>播放今日节目</button>}</LegacyListeningTaskBoundary>} />
    <Route path="/listening/dictation" element={<LegacyListeningTaskBoundary>{() => <button>播放今日节目</button>}</LegacyListeningTaskBoundary>} />
    <Route path="/listening/lesson/:weekId" element={<Destination />} />
  </Routes></MemoryRouter>)
  expect(await screen.findByText(`/listening/lesson/${week}?task=${task.id}`)).toBeVisible()
  expect(await db.tasks.get(task.id)).toEqual(task)
  expect(await db.sessions.count()).toBe(0)
  expect(await db.listeningAttempts.count()).toBe(0)
  expect(screen.queryByRole('button', { name: '播放今日节目' })).not.toBeInTheDocument()
})
