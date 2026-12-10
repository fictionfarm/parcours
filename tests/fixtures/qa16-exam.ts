// Entirely authored fixture; contains no imported exam or textbook content.
import type { Exam, ExamItem, ExamResult, ExamResultItem, ExamSection, MockState, SectionCode } from '../../src/v3/exams/types'

const items: ExamItem[] = [
  { itemId: 'match-one', exercise: '1', number: '1', type: 'matching', points: null, auto: true, options: ['1', '2', 'none'] },
  { itemId: 'choice-two', exercise: '1', number: '2', type: 'choice', points: 5, auto: true, options: ['A', 'B'] },
  { itemId: 'reason-three', exercise: '1', number: '3', type: 'boolean', points: 5, auto: false, options: ['true', 'false'], requiresJustification: true },
  { itemId: 'open-four', exercise: '1', number: '4', type: 'open', points: 15, auto: false, options: [] },
]
const section = (code: SectionCode): ExamSection => ({ code, pages: [], pagesLocated: true, rubricPages: [], practice: true, note: null, durationMinutes: 20, audio: [], total: 25, autoCount: 2, autoPoints: 5, reasons: [], scoreVerified: true, exercises: [{ number: '1', total: 25, page: null }], items })
export const qa16Exam: Exam = {
  id: 'delf-a1-qa16-authored', title: '自编交互夹具', level: 'A1', audience: 'tp', category: 'paper', sourceRef: { kind: 'exam', id: 'delf-a1-qa16-authored', label: '自编交互夹具' }, candidatePages: [],
  mock: { eligible: true, reasons: [], durations: { co: 20, ce: 30, pe: 30, po: { preparation: 10, exam: 7 } } },
  sections: { co: section('co'), ce: section('ce'), pe: section('pe'), po: section('po') },
}
export const qa16Start = { activityId: 'qa16-authored', sessionId: 'qa16-authored', section: 'co' as const, at: '2026-11-03T00:00:00Z', sourceRef: qa16Exam.sourceRef, timed: false }
export const qa16Items = (response: string): ExamResultItem[] => [
  { ...items[0], placeholder: true, points: 0, answer: 'none', reference: 'x'.repeat(6), response, correct: response === 'none', awarded: 0 },
  { ...items[1], points: 0, answer: 'A', reference: 'A. Satellite inventé.', response: 'A', correct: true, awarded: 0 },
]
export const qa16Result = (response = 'none'): Extract<ExamResult, { submitted: true }> => ({
  started: qa16Start, submitted: true, submittedAt: qa16Start.at, items: qa16Items(response), score: 0, total: 25, automatic: 0, manual: 0, complete: true, elapsedSeconds: 12, answerPages: [], transcriptPages: [],
})
export const qa16Mock = (response = 'none'): MockState => ({
  mockId: 'qa16-authored', sourceRef: qa16Exam.sourceRef, level: 'A1', at: qa16Start.at, serverNow: qa16Start.at, durations: qa16Exam.mock!.durations!,
  current: null, nextSection: null, submittedSections: ['co', 'ce', 'pe', 'po'], allSubmitted: true, complete: true,
  sections: { co: qa16Result(response) }, scores: { co: 0, ce: 0, pe: 0, po: 0 }, total: 0, passed: false, deficit: 50, belowMinimum: ['co', 'ce', 'pe', 'po'], pause: { count: 0, seconds: 0 }, elapsedSeconds: 12, completedAt: qa16Start.at,
})
