import { pruningState, practiceExclusions, type PruningDecision } from '../../learn/pruning.mjs'
import { levelAllows } from '../../learn/unitSteps.mjs'
import type { MainlineLevel } from '../../learn/mainline.mjs'
import type { Attempt, BankItem } from './types'
import { itemStates, localDate } from './schedule'

/** Starting values from plan 1 §7.1; recalibrate after three months of real data. */
export const ROTATION_RULES = Object.freeze({ windowDays: 14, minAttempts: 6, harderAt: 0.85, easierBelow: 0.60, reuseAfterDays: 7 })
export const ROTATION_TYPES = ['choice', 'cloze', 'form'] as const
export type RotationType = typeof ROTATION_TYPES[number]
export interface Rotation { forItemId: string; fromType: RotationType; toType: RotationType; topic: string }
export const TYPE_LABELS: Record<RotationType, string> = { choice: '选择题', cloze: '填空题', form: '写出完整形式' }
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000
const rotatable = (item: BankItem): item is BankItem & { type: RotationType } =>
  ROTATION_TYPES.some((type) => item.type === type) && !/^(ux|wc)-/u.test(item.id)

export function rotateReviews({ reviewIds, itemIds, pool, attempts, flagged, today, level, decisions }: {
  reviewIds: string[]; itemIds: string[]; pool: BankItem[]; attempts: Attempt[]; flagged: Set<string>; today: string; level: MainlineLevel; decisions?: PruningDecision[]
}): { reviewIds: string[]; rotations: Record<string, Rotation> } {
  flagged = practiceExclusions(flagged, decisions)
  const { excluded } = pruningState(decisions)
  reviewIds = reviewIds.filter((id) => !excluded.has(id))
  pool = pool.filter((item) => !excluded.has(item.id))
  const lookup = new Map(pool.map((item) => [item.id, item])), states = itemStates(attempts)
  const reserved = new Set([...reviewIds, ...itemIds]), rotations: Record<string, Rotation> = {}
  const history = [...attempts].filter((a) => localDate(a.at) <= today).sort((a, b) => compare(a.at, b.at))
  const lastShown = new Map<string, string>(), ownLast = new Map<string, Attempt>()
  for (const answer of history) {
    lastShown.set(answer.itemId, answer.at)
    if (answer.kind === 'first') ownLast.set(answer.rotation?.forItemId ?? answer.itemId, answer)
  }
  const day = dayNumber(today)
  const eligible = [...lookup.values()].filter((item) => rotatable(item) && item.grammarTopic && item.status !== 'held'
    && !flagged.has(item.id) && !reserved.has(item.id) && !states.has(item.id) && levelAllows(level, item.level)
    && Boolean(item.answer?.trim()) && Array.isArray(item.accept) && (item.type !== 'choice' || item.options?.includes(item.answer))
    && (!lastShown.has(item.id) || history.some((a) => a.itemId === item.id && a.rotation)
      && day - dayNumber(localDate(lastShown.get(item.id)!)) >= ROTATION_RULES.reuseAfterDays))
  return { rotations, reviewIds: reviewIds.map((id) => {
    const original = lookup.get(id)
    if (!original?.grammarTopic || !rotatable(original)) return id
    const previous = lookup.get(ownLast.get(id)?.itemId ?? id)
    const fromType = previous && rotatable(previous) ? previous.type : original.type
    const topic = original.grammarTopic
    const recent = history.filter((a) => a.kind === 'first' && lookup.get(a.itemId)?.grammarTopic === topic
      && day - dayNumber(localDate(a.at)) < ROTATION_RULES.windowDays)
    const lastType = new Map<RotationType, string>()
    for (const a of history) {
      const item = lookup.get(a.itemId)
      if (item?.grammarTopic === topic && rotatable(item)) lastType.set(item.type, a.at)
    }
    const types = ROTATION_TYPES.filter((type) => type !== fromType)
      .sort((a, b) => compare(lastType.get(a) ?? '', lastType.get(b) ?? '') || ROTATION_TYPES.indexOf(a) - ROTATION_TYPES.indexOf(b))
    if (recent.length >= ROTATION_RULES.minAttempts) {
      const accuracy = recent.filter((a) => a.correct).length / recent.length
      const offset = accuracy >= ROTATION_RULES.harderAt ? 1 : accuracy < ROTATION_RULES.easierBelow ? -1 : 0
      const target = ROTATION_TYPES[ROTATION_TYPES.indexOf(fromType) + offset]
      if (offset && target && target !== fromType) types.sort((a, b) => Number(b === target) - Number(a === target))
    }
    for (const type of types) {
      const replacement = eligible.filter((item) => !reserved.has(item.id) && item.grammarTopic === topic && item.type === type)
        .sort((a, b) => compare(lastShown.get(a.id) ?? '', lastShown.get(b.id) ?? '') || compare(a.id, b.id))[0]
      if (!replacement) continue
      reserved.add(replacement.id)
      rotations[replacement.id] = { forItemId: id, fromType, toType: type, topic }
      return replacement.id
    }
    return id
  }) }
}
