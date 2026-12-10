// Authored data for quiz unit and component tests; never a private content source.
import { emptyRecords, fixtureBook } from './mainlineFixture'
import { QUIZ_RECORD_STREAMS, type QuizStarted } from './unitQuiz.mjs'
import type { LearnRecords } from '../v3/learn/types'
import type { UnitExercise } from './unitExercises.mjs'

export const quizAt = '2026-10-29T10:00:00.000Z'
export const quizRef = { kind: 'textbook' as const, id: 'latelier-a1', unit: '0', label: 'Livre inventé A1' }
export const quizItems = (count = 30): UnitExercise[] => Array.from({ length: count }, (_, i) => ({
  id: `quiz-item-${i}`, type: 'cloze', prompt: `Phrase inventée ${i} : le jardin est ___.`, answer: 'calme', accept: [],
  level: 'A1', point: 'invented', explanationZh: '自编夹具。', source: i % 3 === 0 ? 'books' : i % 3 === 1 ? 'acfle' : 'grammar',
  sourceRef: { kind: i % 3 === 0 ? 'book' : i % 3 === 1 ? 'acfle' : 'free', id: 'invented-quiz', label: '自编夹具' },
  exerciseKind: i % 3 === 2 ? 'grammar' : 'external',
}))
export function addQuizPolicy(records: LearnRecords) {
  records.mainline!.push({ type: 'quiz-policy-started', at: quizAt, sessionId: 'policy', version: 1,
    recordCounts: Object.fromEntries(QUIZ_RECORD_STREAMS.map((key) => [key, (records[key as keyof LearnRecords] as unknown[] | undefined)?.length ?? 0])) })
}
export function quizFixture(items = quizItems()) {
  const book = fixtureBook(), records = emptyRecords()
  addQuizPolicy(records)
  completeQuizPrerequisites(records, items)
  return { book, records, items }
}
export function completeQuizPrerequisites(records: LearnRecords, items: UnitExercise[]) {
  const book = fixtureBook()
  records.textbook!.push(...book.pages.filter((p) => p.sourceRef.unit === '0').map((p) => ({ type: 'page-view' as const, at: quizAt, sessionId: 'read', sourceRef: p.sourceRef })))
  records.mainline!.push({ type: 'listened', at: quizAt, sessionId: 'audio', sourceRef: { ...quizRef, media: 'audio-0' } })
  records.attempts.push(...items.slice(0, 60).map((item, i) => ({ at: quizAt, sessionId: 'practice', itemId: item.id, answer: 'calme', correct: i % 3 !== 0, kind: 'first' as const, ms: 100, unitRef: quizRef, sourceRef: item.sourceRef })))
  records.writing.push({ kind: 'piece', at: quizAt, sessionId: 'write', sourceRef: quizRef, mode: 'daily', sujetId: 'invented-write', text: 'Bonjour.', words: 40, seconds: 1, provider: 'codex', corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } })
  records.speaking.push({ kind: 'debate', at: quizAt, sessionId: 'speak', sourceRef: quizRef, documentId: 'invented-speak', seconds: 60, transcript: 'Bonjour.', recognized: null, structure: null, followUps: [] })
  records.fluency.push({ kind: 'round-complete', at: quizAt, sessionId: 'fluency', sourceRef: quizRef, count: 10 })
}
export function quizStart(items = quizItems()): QuizStarted {
  return { type: 'quiz-started', at: quizAt, sessionId: 'quiz-invented-0', activityId: 'quiz-invented-0', sourceRef: quizRef, itemIds: items.slice(0, 20).map((item) => item.id) }
}
export function quizAnswers(start: QuizStarted, correct: number) {
  return start.itemIds.map((itemId, i) => ({ itemId, at: quizAt, sessionId: start.sessionId, activityId: start.activityId, unitRef: start.sourceRef,
    sourceRef: quizItems()[0].sourceRef, answer: i < correct ? 'calme' : 'faux', correct: i < correct, ms: 100, kind: 'first' as const }))
}
