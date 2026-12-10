import { expect, it } from 'vitest'
import { latestDailyListening } from './session'
import type { ListeningRecord } from '../learn/types'

it('selects the latest explicitly daily submission by local date, including either side of midnight', () => {
  const now = new Date(2026, 10, 6, 0, 30)
  const row = (sessionId: string, day: number, hour: number, dailyPractice?: boolean): ListeningRecord => ({
    sessionId, at: new Date(2026, 10, day, hour).toISOString(), dailyPractice, kind: 'blind', sourceId: 'authored',
    episodeId: sessionId, title: '自编', total: 1, correct: 1, seconds: 1, replayed: false,
  })
  const older = row('older', 6, 0, true), latest = { ...older, sessionId: 'latest', at: new Date(2026, 10, 6, 0, 20).toISOString() }
  const other = [row('yesterday', 5, 23, true), row('old-unidentified', 6, 0), row('explicit-source', 6, 0, false)]
  expect(latestDailyListening(other, now)).toBeUndefined()
  expect(latestDailyListening([latest, ...other, older], now)?.sessionId).toBe('latest')
  expect(latestDailyListening([latest], new Date(2026, 10, 7))).toBeUndefined()
})
