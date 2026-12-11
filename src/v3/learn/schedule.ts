import { itemExcluded, practiceExclusions, type PruningDecision } from '../../learn/pruning.mjs'
// Which items to practise today. Each item keeps a streak of first answers that
// were right; after each right answer it comes back later (1, 3, 7, 16, 35
// days), after a wrong one it is due again at once. A retry inside the same
// session, after the key was shown, does not move the schedule.
import type { BankItem, GrammarPoint } from './types'

import type { ItemState } from '../../learn/schedule.mjs'
export { itemStates, answeredItemStates, localDate } from '../../learn/schedule.mjs'
export type { ItemState } from '../../learn/schedule.mjs'

/**
 * What the learner wrote the last time an item was answered for the first time in a session, by item id. The mistakes
 * list shows this beside the key: a retry made after the key was shown is right by construction, so showing the latest
 * attempt crossed out the correct answer itself.
 */
export function lastFirstAnswers(attempts: { itemId: string; kind: string; at: string; answer?: string }[]): Map<string, string> {
  const answers = new Map<string, string>()
  for (const attempt of [...attempts].filter((entry) => entry.kind === 'first').sort((x, y) => x.at.localeCompare(y.at))) {
    if (attempt.answer) answers.set(attempt.itemId, attempt.answer); else answers.delete(attempt.itemId)
  }
  return answers
}

/** Phase 4: every grammar group has ten items, independent of old settings. */
export const sessionSize = () => 10

export type SessionSource = { kind: 'today' } | { kind: 'point'; point: string } | { kind: 'mistakes' }

export interface SessionPlan {
  items: BankItem[]
  due: number
  fresh: number
  /** The first grammar point that still has unseen items. */
  currentPoint?: string
}

function planGrammarSession({ bank, points, states, answered = states, flagged, today, size, source, decisions, level }: {
  bank: BankItem[]
  /** The learner's level: new items of this level come first, then the levels below it, nearest first. */
  level?: BankItem['level']
  decisions?: PruningDecision[]
  points: GrammarPoint[]
  states: Map<string, ItemState>
  answered?: Map<string, ItemState>
  flagged: Set<string>
  today: string
  size: number
  source: SessionSource
}): SessionPlan {
  flagged = practiceExclusions(flagged, decisions)
  const eligible = bank.filter((item) => !flagged.has(item.id) && !itemExcluded(decisions, item.id))
  const dueItems = (pool: BankItem[]) => pool
    .filter((item) => { const state = states.get(item.id); return state !== undefined && state.dueOn <= today })
    .sort((a, b) => states.get(a.id)!.dueOn.localeCompare(states.get(b.id)!.dueOn) || states.get(a.id)!.lastAt.localeCompare(states.get(b.id)!.lastAt))
  const unseen = (pool: BankItem[]) => pool.filter((item) => !answered.has(item.id))
  const order = new Map(points.map((point, index) => [point.key, index]))
  // Points are listed from A1 up. A B1 learner starts on B1 points, not on the A1 ones still unseen.
  const levels = ['A1', 'A2', 'B1', 'B2', 'C1']
  const distance = (item: BankItem) => level ? Math.abs(levels.indexOf(level) - levels.indexOf(item.level)) : 0
  const byPoint = (pool: BankItem[]) => [...pool].sort((a, b) => distance(a) - distance(b) || (order.get(a.point) ?? 999) - (order.get(b.point) ?? 999))
  const currentPoint = byPoint(unseen(eligible))[0]?.point

  if (source.kind === 'mistakes') {
    const wrong = eligible.filter((item) => answered.get(item.id)?.lastCorrect === false)
      .sort((a, b) => answered.get(b.id)!.lastAt.localeCompare(answered.get(a.id)!.lastAt))
    return { items: wrong.slice(0, size), due: Math.min(wrong.length, size), fresh: 0, currentPoint }
  }

  if (source.kind === 'point') {
    const pool = eligible.filter((item) => pointOf(item) === source.point)
    const due = dueItems(pool)
    const fresh = unseen(pool)
    // Then the items of this point still being learnt, earliest due first.
    const ahead = pool.filter((item) => answered.has(item.id) && !due.includes(item))
      .sort((a, b) => (states.get(a.id)?.dueOn ?? '9999').localeCompare(states.get(b.id)?.dueOn ?? '9999'))
    const items = [...due, ...fresh, ...ahead].slice(0, size)
    return { items, due: Math.min(due.length, size), fresh: items.filter((item) => fresh.includes(item)).length, currentPoint }
  }

  // Today: reviews first (at most half the session while new items remain), then new items point by point.
  const due = dueItems(eligible)
  const fresh = byPoint(unseen(eligible))
  const dueCount = Math.min(due.length, fresh.length ? Math.ceil(size / 2) : size)
  const freshCount = Math.min(fresh.length, size - dueCount)
  const items = [...due.slice(0, dueCount), ...fresh.slice(0, freshCount), ...due.slice(dueCount)].slice(0, size)
  return { items, due: items.filter((item) => due.includes(item)).length, fresh: freshCount, currentPoint }
}

/** Accepted writing corrections join every grammar group before new bank items. */
export function planSession(options: Parameters<typeof planGrammarSession>[0] & { writingItems?: BankItem[] }): SessionPlan {
  const { writingItems = [], states, today, source, size } = options
  const flagged = practiceExclusions(options.flagged, options.decisions)
  const reviews = writingItems.filter((item) => !flagged.has(item.id) && !itemExcluded(options.decisions, item.id) && (source.kind === 'mistakes'
    ? states.get(item.id)?.lastCorrect === false
    : (states.get(item.id)?.dueOn ?? item.correction!.availableOn) <= today))
    .sort((a, b) => (states.get(a.id)?.dueOn ?? a.correction!.availableOn).localeCompare(states.get(b.id)?.dueOn ?? b.correction!.availableOn))
    .slice(0, Math.min(3, size))
  const grammar = planGrammarSession({ ...options, size: size - reviews.length })
  return { ...grammar, items: [...reviews, ...grammar.items], due: reviews.length + grammar.due }
}

export interface PointProgress {
  key: string
  total: number
  seen: number
  /** Right at least twice in a row on separate sessions. */
  steady: number
  due: number
}

/** The point an item is practised under: a content-library item's place on the practice page, otherwise its own. */
export const pointOf = (item: BankItem) => item.practicePoint ?? item.point

export function pointProgress(bank: BankItem[], states: Map<string, ItemState>, today: string, flagged: Set<string>, answered = states): Map<string, PointProgress> {
  const progress = new Map<string, PointProgress>()
  for (const item of bank) {
    if (flagged.has(item.id)) continue
    const key = pointOf(item)
    const entry = progress.get(key) ?? { key, total: 0, seen: 0, steady: 0, due: 0 }
    const state = states.get(item.id)
    entry.total += 1
    if (answered.has(item.id)) entry.seen += 1
    if (state) {
      if (state.streak >= 2) entry.steady += 1
      if (state.dueOn <= today) entry.due += 1
    }
    progress.set(key, entry)
  }
  return progress
}
