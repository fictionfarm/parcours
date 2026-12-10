import { useEffect, useState } from 'react'
import { localDate } from '@/v3/learn/schedule'
import type { LearnRecords } from '@/v3/learn/types'

/* 本本猪 shows two things only: whether you studied today (and in which of the four skills),
   and how it feels about your absence. No points, no levels. It gets tired after three days away
   and never dies. */

export const SKILLS = ['听', '说', '读', '写'] as const
export type Skill = typeof SKILLS[number]
export type PigMood = 'happy' | 'waiting' | 'tired'
export type PigTime = 'morning' | 'afternoon' | 'evening'
export type PigStage = 'idle' | 'partial' | 'done' | 'tired'
export interface Pig {
  today: Record<Skill, boolean>
  mood: PigMood
  away: number
}

/** Every record that makes a day a day of study, as 我的 › 进步's day summary reads them (daySummary.ts),
    with the skill it counts for. Ladder tasks, a finished round or unit quiz, and a wrong first answer
    make a day of study without lighting one of the four skills. */
function studied(records: LearnRecords): [Skill | undefined, string][] {
  const dated = <T extends { at: string }>(list: T[] | undefined) => (list ?? []).filter((record) => Number.isFinite(Date.parse(record.at)))
  return [
    ...dated(records.tasks).map((event): [undefined, string] => [undefined, event.at]),
    ...dated(records.mainline).filter((event) => event.type === 'core-complete' || event.type === 'quiz-finished').map((event): [undefined, string] => [undefined, event.at]),
    ...dated(records.attempts).filter((attempt) => !attempt.correct && attempt.kind === 'first').map((attempt): [undefined, string] => [undefined, attempt.at]),
    ...dated(records.listening).map((record): [Skill, string] => ['听', record.at]),
    ...dated(records.mainline).filter((event) => event.type === 'listened').map((event): [Skill, string] => ['听', event.at]),
    ...dated(records.reading).map((record): [Skill, string] => ['读', record.at]),
    ...dated(records.textbook).map((record): [Skill, string] => ['读', record.at]),
    ...dated(records.writing).map((record): [Skill, string] => ['写', record.at]),
    ...dated(records.attempts).filter((attempt) => attempt.correct && attempt.kind === 'first').map((attempt): [Skill, string] => ['写', attempt.at]),
    ...dated(records.speaking).map((record): [Skill, string] => ['说', record.at]),
    ...dated(records.fluency).map((record): [Skill, string] => ['说', record.at]),
  ]
}

/** Every local day with a record of study, and which of the four skills it has (possibly none). */
export function skillDays(records: LearnRecords) {
  const days = new Map<string, Set<Skill>>()
  for (const [skill, at] of studied(records)) {
    const day = localDate(at), skills = days.get(day) ?? new Set<Skill>()
    if (skill) skills.add(skill)
    days.set(day, skills)
  }
  return days
}

export function pigOf(records: LearnRecords, today: string): Pig {
  const all = studied(records).map(([skill, at]): [Skill | undefined, string] => [skill, localDate(at)])
  const done = Object.fromEntries(SKILLS.map((skill) => [skill, all.some(([name, day]) => name === skill && day === today)])) as Pig['today']
  const last = all.map(([, day]) => day).sort().at(-1)
  const away = last ? Math.max(0, Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${last}T12:00:00`)) / 86_400_000)) : 0
  return { today: done, away, mood: last === today ? 'happy' : away >= 3 ? 'tired' : 'waiting' }
}

/** For screen readers only; the pig's pose says the same on screen. */
export const MOOD_LABEL: Record<PigMood, string> = { happy: '今天学过了', waiting: '今天还没学', tired: '好几天没来' }

/** Local part of day driving 本本猪's subtle CSS cadence (早 05–11, 午 12–17, 晚 18–04). */
export function pigTimePeriod(date: Date = new Date()): PigTime {
  const hour = date.getHours()
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  return 'evening'
}

/** Visual animation stage for 本本猪: idle (今天还没学), partial (学了一部分), done (全部完成), tired (好几天没来). */
export function pigStage(pig: Pig, settled = false): PigStage {
  if (settled || SKILLS.every((skill) => pig.today[skill])) return 'done'
  if (pig.mood === 'tired') return 'tired'
  if (pig.mood === 'happy') return 'partial'
  return 'idle'
}

/** Tracks the current time-of-day period and only updates React state when 早/午/晚 actually transitions. */
export function usePigTime(): PigTime {
  const [time, setTime] = useState<PigTime>(() => pigTimePeriod())
  useEffect(() => {
    const sync = () => {
      const next = pigTimePeriod()
      setTime((current) => (current === next ? current : next))
    }
    const timer = window.setInterval(sync, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') sync() }
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return time
}
