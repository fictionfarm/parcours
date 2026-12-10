import { localDate } from '../learn/schedule'
import type { LearnRecords } from '../learn/types'
import { skillDays } from '../learn/pig'

/** Local calendar days, so DST and time-zone boundaries do not break a streak. The days are the
    calendar's (skillDays): a day 我的 › 进步 shows as studied counts towards the streak. */
export function studyStreak(records: LearnRecords, now = new Date()) {
  const days = new Set(skillDays(records).keys())
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
  if (!days.has(localDate(cursor))) cursor.setDate(cursor.getDate() - 1)
  let count = 0
  while (days.has(localDate(cursor))) { count++; cursor.setDate(cursor.getDate() - 1) }
  return count
}

export const COLLAPSE_KEY = 'parcours.v4.sidebar.collapsed'
export function sidebarCollapsed(preference: string | null, width: number, pathname: string) {
  if (preference === 'true' || preference === 'false') return preference === 'true'
  return width < 1200 && /^\/library\/textbooks\/[^/]+\/[^/]+$/u.test(pathname)
}
export function readPreference(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}
export function savePreference(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* Still usable when local storage is unavailable. */ }
}
