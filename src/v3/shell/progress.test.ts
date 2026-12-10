import { afterEach, describe, expect, it, vi } from 'vitest'
import { readPreference, savePreference, sidebarCollapsed, studyStreak } from './progress'
import type { LearnRecords } from '../learn/types'
afterEach(() => vi.unstubAllGlobals())
const records = (days: string[]) => ({ attempts: days.map((at) => ({ at, kind: 'first', correct: true })), fluency: [], reading: [], listening: [], writing: [], speaking: [] }) as unknown as LearnRecords

describe('study days and sidebar preference', () => {
  it('counts local dates once across study kinds and carries yesterday until today is studied', () => {
    const r = records(['2026-10-28T12:00:00', '2026-10-28T16:00:00', '2026-10-27T12:00:00', 'invalid'])
    r.reading = [{ at: '2026-10-26T12:00:00' }] as LearnRecords['reading']
    expect(studyStreak(r, new Date('2026-10-29T10:00:00'))).toBe(3)
    expect(studyStreak(r, new Date('2026-10-30T10:00:00'))).toBe(0)
    expect(studyStreak(records(['2026-10-29T12:00:00', '2026-10-27T12:00:00']), new Date('2026-10-29T15:00:00'))).toBe(1)
  })
  it('counts the days 我的 › 进步 counts: a ladder task, a wrong answer or textbook pages make a day of study', () => {
    const r = records([])
    r.tasks = [{ at: '2026-10-28T12:00:00' }] as LearnRecords['tasks']
    r.attempts = [{ at: '2026-10-27T12:00:00', kind: 'first', correct: false }] as LearnRecords['attempts']
    r.textbook = [{ at: '2026-10-26T12:00:00' }] as LearnRecords['textbook']
    expect(studyStreak(r, new Date('2026-10-28T18:00:00'))).toBe(3)
  })
  it('crosses month boundaries without fixed 24-hour arithmetic', () => {
    expect(studyStreak(records(['2026-03-01T12:00:00', '2026-02-28T12:00:00']), new Date('2026-03-01T17:00:00'))).toBe(2)
  })
  it('only auto-collapses the narrow reader, and preserves explicit choices', () => {
    expect(sidebarCollapsed(null, 1040, '/library/textbooks/a1/page-2')).toBe(true)
    expect(sidebarCollapsed(null, 1440, '/library/textbooks/a1/page-2')).toBe(false)
    expect(sidebarCollapsed(null, 1040, '/library/textbooks/a1')).toBe(false)
    expect(sidebarCollapsed('false', 1040, '/library/textbooks/a1/page-2')).toBe(false)
    expect(sidebarCollapsed('true', 1440, '/')).toBe(true)
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) })
    savePreference('shell-test', 'false'); expect(readPreference('shell-test')).toBe('false'); localStorage.removeItem('shell-test')
  })
})
