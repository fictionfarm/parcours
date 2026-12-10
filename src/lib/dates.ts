import { addDays, differenceInCalendarDays, format, isValid, parseISO } from 'date-fns'

const ISO_DATE = 'yyyy-MM-dd'

export function toLocalISODate(date = new Date()): string {
  return format(date, ISO_DATE)
}

export function isValidLocalISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = parseISO(value)
  return isValid(parsed) && format(parsed, ISO_DATE) === value
}

export function addLocalDays(isoDate: string, days: number): string {
  if (!isValidLocalISODate(isoDate)) throw new Error(`无效本地日期：${isoDate}`)
  return format(addDays(parseISO(isoDate), days), ISO_DATE)
}

export function weekStartDate(startDate: string, weekId: number): string {
  return addLocalDays(startDate, Math.max(0, weekId - 1) * 7)
}

export function currentWeekId(startDate: string, today = toLocalISODate()): number {
  if (!isValidLocalISODate(startDate) || !isValidLocalISODate(today)) {
    throw new Error('无法用无效日期计算当前周')
  }
  const elapsed = differenceInCalendarDays(parseISO(today), parseISO(startDate))
  return Math.min(64, Math.max(1, Math.floor(elapsed / 7) + 1))
}

export function isDue(dueDate: string, today = toLocalISODate()): boolean {
  return dueDate !== '' && dueDate <= today
}

export function isOverdue(dueDate: string, today = toLocalISODate()): boolean {
  return dueDate !== '' && dueDate < today
}

export function calendarDaysBetween(from: string, to: string): number {
  if (!isValidLocalISODate(from) || !isValidLocalISODate(to)) {
    throw new Error('无法用无效日期计算间隔')
  }
  return differenceInCalendarDays(parseISO(to), parseISO(from))
}
