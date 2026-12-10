import { toLocalISODate } from '@/lib/dates'
import type { LearningSession } from '@/types/domain'

export function studyMinutesOnDate(sessions: LearningSession[], date: string): number {
  const seconds = sessions.reduce((total, session) => {
    const dated = session.activeSecondsByDate
    const started = new Date(session.startedAt)
    const lastActive = new Date(session.lastActiveAt)
    // Legacy records have no daily slices: only a same-day session has an
    // unambiguous date. Match the native dashboard summary's conservative rule.
    const legacyDate = Number.isFinite(started.getTime()) && Number.isFinite(lastActive.getTime())
      && toLocalISODate(started) === toLocalISODate(lastActive)
      ? toLocalISODate(started)
      : undefined
    const active = dated
      ? dated[date] ?? 0
      : legacyDate === date ? session.activeSeconds : 0
    return total + Math.max(0, active)
  }, 0)
  return Math.round(seconds / 60)
}
