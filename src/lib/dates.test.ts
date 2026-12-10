import { describe, expect, it } from 'vitest'
import { addLocalDays, calendarDaysBetween, currentWeekId, isDue, isOverdue, isValidLocalISODate, toLocalISODate, weekStartDate } from '@/lib/dates'

describe('local calendar helpers', () => {
  it('formats and adds calendar days without UTC drift', () => {
    expect(toLocalISODate(new Date(2026, 6, 18, 23, 30))).toBe('2026-07-18')
    expect(addLocalDays('2026-02-28', 1)).toBe('2026-03-01')
    expect(weekStartDate('2026-07-18', 3)).toBe('2026-08-01')
    expect(weekStartDate('2026-07-18', 0)).toBe('2026-07-18')
  })

  it('clamps the active week to the 1–64 plan range', () => {
    expect(currentWeekId('2026-07-18', '2026-07-01')).toBe(1)
    expect(currentWeekId('2026-07-18', '2026-07-25')).toBe(2)
    expect(currentWeekId('2026-07-18', '2030-01-01')).toBe(64)
  })

  it('distinguishes due today from overdue', () => {
    expect(isDue('2026-07-18', '2026-07-18')).toBe(true)
    expect(isOverdue('2026-07-18', '2026-07-18')).toBe(false)
    expect(isOverdue('2026-07-17', '2026-07-18')).toBe(true)
    expect(isDue('', '2026-07-18')).toBe(false)
    expect(calendarDaysBetween('2026-07-01', '2026-07-15')).toBe(14)
  })

  it('rejects rollover and malformed calendar dates', () => {
    expect(isValidLocalISODate('2024-02-29')).toBe(true)
    expect(isValidLocalISODate('2026-02-29')).toBe(false)
    expect(isValidLocalISODate('2026-99-99')).toBe(false)
    expect(() => currentWeekId('2026-99-99', '2026-07-18')).toThrow(/无效日期/)
  })
})
