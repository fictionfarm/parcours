import { expect, it } from 'vitest'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import { registerUnitExerciseSource } from '@/learn/unitExercises.mjs'
import { calculateTodayPlan } from './useTodayPlan'
import type { BankItem } from './types'

it('resolves cross-level review labels from the same prior-unit pool as the runner', () => {
  const ref = { kind: 'textbook' as const, id: 'latelier-a2', unit: '0', label: '自编 A2' }
  const question: BankItem & { sourceRef: typeof ref } = { id: 'authored-review-a2', level: 'A2', point: 'present', type: 'choice', prompt: 'Lina ___ ici.',
    answer: 'habite', accept: [], options: ['habite', 'habites'], explanationZh: '自编测试', source: 'acfle', sourceRef: ref }
  const remove = registerUnitExerciseSource('phase11d-review', ({ book }) => book === 'latelier-a2' ? [question] : [])
  try {
    const records = emptyRecords()
    records.attempts.push({ itemId: question.id, sourceRef: ref, answer: question.answer, correct: true, kind: 'first', ms: 1000, at: '2026-11-01T10:00:00Z', sessionId: 'authored' })
    const plan = calculateTodayPlan(records, '2026-11-07', [fixtureBook('latelier-a1', ['0'])])
    expect(plan.tasks[1].description).toBe('这一轮：本单元 6 题 · 到期复习 1 题（含 A2）')
    expect(plan.tasks[1].reviewIds).toEqual([question.id])
  } finally { remove() }
})
