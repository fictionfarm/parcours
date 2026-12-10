import { describe, expect, it } from 'vitest'
import { OFFLINE_GRAMMAR_QUESTIONS } from '@/data/offlineGrammarQuestions'
import { STUDY_UNITS } from '@/legacy/studyCatalog'
import type { PracticeLearnerContext } from '@/lib/adaptivePractice'
import { isCorrectExerciseAnswer } from '@/lib/adaptivePractice'
import { localPracticeCoverage, replaceRejectedAIQuestions } from '@/lib/localPractice'
import type { ExerciseQuestion } from '@/types/domain'

const lesson = STUDY_UNITS.find((unit) => unit.id === 'grammar-week-21')!
const context: PracticeLearnerContext = {
  scope: 'unit', targetQuestionCount: 25, durationMinutes: 25, skillStates: [],
  recentFingerprints: [], recentPrompts: [], pendingErrors: [], contextHash: 'w21-reviewed-pool',
  generationReason: '本课精确槽位替换',
}
const additions = OFFLINE_GRAMMAR_QUESTIONS.filter((question) => /^w21-(mc|fill|rewrite)-/.test(question.id))
const slot = (type: ExerciseQuestion['type'], difficulty: 3 | 4, index = 0): ExerciseQuestion => ({
  id: `rejected-${index}`, type, difficulty, replacementType: type, replacementDifficulty: difficulty,
  prompt: `未通过审校的槽位 ${index}`, answer: 'invalid', options: [], explanation: '需替换',
  qualityStatus: 'rejected', acceptableAnswers: [], conceptKey: '叙事视角',
})

describe('reviewed W21 PC/IMP replacement pool', () => {
  it('adds exactly the approved type/difficulty mix without upgrading the two basic event contrasts', () => {
    expect(additions).toHaveLength(16)
    expect(additions.every((q) => q.level === 'B1' && q.unitIds.includes(lesson.id) && q.qualityStatus === 'validated')).toBe(true)
    expect(localPracticeCoverage(lesson, additions).relevantQuestionCount).toBe(16)
    expect(additions.filter((q) => q.type === 'multiple-choice' && q.difficulty === 3)).toHaveLength(8)
    expect(additions.filter((q) => q.type === 'multiple-choice' && q.difficulty === 4)).toHaveLength(4)
    expect(additions.filter((q) => q.type === 'fill-blank' && q.difficulty === 4)).toHaveLength(2)
    expect(additions.filter((q) => q.type === 'rewrite' && q.difficulty === 4)).toHaveLength(2)
    for (const id of ['w21-mc-background-discovery', 'w21-mc-duration-change']) {
      expect(additions.find((q) => q.id === id)?.difficulty).toBe(3)
    }
  })

  it.each([
    ['multiple-choice', 3, 8], ['multiple-choice', 4, 4], ['fill-blank', 4, 2], ['rewrite', 4, 2],
  ] as const)('actually fills all %s d%s slots with distinct exact-difficulty items', (type, difficulty, count) => {
    const original = Array.from({ length: count }, (_, index) => slot(type, difficulty, index))
    const result = replaceRejectedAIQuestions(lesson, context, original)
    expect(result.replacedCount).toBe(count)
    expect(new Set(result.questions.map((q) => q.fingerprint)).size).toBe(count)
    for (const replacement of result.questions) {
      expect(replacement).toMatchObject({ type, difficulty, qualityStatus: 'validated' })
      const source = additions.find((q) => replacement.id.endsWith(q.id))
      expect(source).toBeDefined()
      expect(replacement.prompt).toBe(source?.prompt)
      expect(replacement.answer).toBe(source?.answer)
      expect(replacement.acceptableAnswers).toEqual(source?.acceptableAnswers)
    }
    expect(original.every((q) => q.qualityStatus === 'rejected')).toBe(true)
    // One more slot cannot borrow another type/difficulty or repeat a used item.
    expect(() => replaceRejectedAIQuestions(lesson, context, [...result.questions, slot(type, difficulty, count)]))
      .toThrow(new RegExp(`同类型且难度 ${difficulty}.*完整的 25 题`))
  })

  it('repairs a mixed four-slot set without altering a retained AI question', () => {
    const retained: ExerciseQuestion = {
      id: 'accepted-ai', type: 'fill-blank', difficulty: 3, conceptKey: '复合过去时深化',
      prompt: '用复合过去时填空：Vous ___ le colis ce matin.（recevoir）', answer: 'avez reçu',
      options: [], acceptableAnswers: [], explanation: 'recevoir的过去分词为reçu。', qualityStatus: 'validated',
    }
    const slots = [slot('multiple-choice', 3), slot('multiple-choice', 4, 1), slot('fill-blank', 4, 2), slot('rewrite', 4, 3)]
    const result = replaceRejectedAIQuestions(lesson, context, [retained, ...slots])
    expect(result.replacedCount).toBe(4)
    expect(result.questions[0]).toEqual(retained)
    expect(result.questions.slice(1).map((q) => [q.type, q.difficulty]))
      .toEqual(slots.map((q) => [q.type, q.difficulty]))
    expect(localPracticeCoverage(lesson, result.questions).relevantQuestionCount).toBe(5)
  })

  it('fills the current mixed 22-slot pool but cannot recover 25 rejected questions', () => {
    const counts = [
      ['multiple-choice', 3, 8], ['multiple-choice', 4, 4],
      ['fill-blank', 3, 5], ['fill-blank', 4, 2], ['rewrite', 3, 1], ['rewrite', 4, 2],
    ] as const
    const requests = counts.flatMap(([type, difficulty, count]) =>
      Array.from({ length: count }, () => slot(type, difficulty)))
      .map((question, index) => ({ ...question, id: `rejected-${index}` }))
    const result = replaceRejectedAIQuestions(lesson, context, requests)
    expect(result.replacedCount).toBe(22)
    expect(new Set(result.questions.map((q) => q.fingerprint)).size).toBe(22)
    expect(result.questions.map((q) => [q.type, q.difficulty]))
      .toEqual(requests.map((q) => [q.type, q.difficulty]))
    expect(localPracticeCoverage(lesson, result.questions).relevantQuestionCount).toBe(22)
    const before = structuredClone(requests)
    expect(() => replaceRejectedAIQuestions(lesson, context, [
      ...requests, slot('rewrite', 4, 22), slot('multiple-choice', 3, 23), slot('fill-blank', 4, 24),
    ])).toThrow(/不重复.*同类型且难度 4.*完整的 25 题/)
    expect(requests).toEqual(before)
  })

  it('retains the explicit crossing perspective and accepted output variants', () => {
    expect(additions.find((q) => q.id === 'w21-mc-unfinished-crossing')?.prompt)
      .toContain('Présentez le demi-tour comme l’événement qui interrompt la traversée')
    expect(additions.find((q) => q.id === 'w21-rewrite-person-agreement')?.prompt)
      .toContain('« Nous » désigne Emma et Zoé')
    for (const question of additions) {
      expect(question.prompt).not.toContain(question.answer)
      for (const answer of [question.answer, ...(question.acceptableAnswers ?? [])]) {
        expect(isCorrectExerciseAnswer(question, answer), `${question.id}: ${answer}`).toBe(true)
      }
      expect(isCorrectExerciseAnswer(question, ''), question.id).toBe(false)
    }
  })
})
