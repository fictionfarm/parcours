import type { SourceRef } from '../../learn/sourceRef.mjs'

export type SectionCode = 'co' | 'ce' | 'pe' | 'po'
export const sectionNames: Record<SectionCode, string> = { co: '听力', ce: '阅读', pe: '写作', po: '口语' }
export interface ExamPage { file: string; number: number; image: string | null; examId?: string }
export interface ExamAudio { id: string; file: string; path: string | null; integral: boolean; exercise: string | null; exercises?: string[] }
export interface ExamItem {
  itemId: string; number: string; exercise: string; type: 'choice' | 'matching' | 'boolean' | 'judgement' | 'multi' | 'open' | 'other'
  points: number | null; referenceOnly?: boolean; auto: boolean; options: string[]; requiresJustification?: boolean
}
export interface ExamSection {
  hasPromptText?: boolean; hasRubricText?: boolean; rubricSource?: string | null; rubricSourceTitle?: string | null
  code: SectionCode; pages: ExamPage[]; pagesLocated: boolean; rubricPages: ExamPage[]; practice: boolean; missingAudio?: boolean; note: string | null
  durationMinutes: number | null; audio: ExamAudio[]; total: number; autoCount: number; autoPoints: number
  exercises: { number: string; total: number | null; page: ExamPage | null }[]
  reasons: string[]; scoreVerified: boolean; items: ExamItem[]
}
export interface Exam {
  id: string; title: string; level: string; audience: string; category: 'paper' | 'materials' | 'prep-book'; sourceRef: SourceRef; candidatePages: ExamPage[]; activityRange?: string
  sections: Record<SectionCode, ExamSection>
  mock?: { eligible: boolean; reasons: string[]; durations: MockDurations | null }
}
export interface ExamStart { at: string; activityId: string; sessionId: string; sourceRef: SourceRef; section: SectionCode; timed: boolean; mockId?: string }
export interface ExamResultItem extends ExamItem { placeholder?: boolean; response: string; answer: string | null; reference: string; correct: boolean | null; awarded: number | null; criteria?: (EstimateCriterion & { estimatedPoints: number })[] | null }
export type ExamResult = { started: ExamStart; submitted: false; oralExamAt?: string | null; recordings?: string[] } | {
  started: ExamStart; submitted: true; items: ExamResultItem[]; automatic: number; manual: number; score: number; total: number
  complete: boolean; transcriptPages: ExamPage[]; answerPages: ExamPage[]; elapsedSeconds: number; submittedAt: string
  reason?: 'manual' | 'time-up'; recordings?: string[]
  transcripts?: { id: string; exercises: string[]; text: string; label: string }[]
  estimate?: WritingEstimate | null; transcription?: OralTranscript | null; oralFeedback?: OralFeedback | null
}
export interface ExamScore { activityId: string; score: number; total: number; complete: boolean; at: string }
export interface ExamHistory { last: ExamScore | null; best: ExamScore | null; active: string | null; changed: boolean; oldCount?: number }
export interface MockDurations { co: number; ce: number; pe: number; po: { preparation: number; exam: number } }
export interface LevelProgress {
  completed: number; attempts: number; bestTotal: number | null; deficit: number | null; belowMinimum: SectionCode[]; passedAt: string | null
  bestSections: Partial<Record<SectionCode, { score: number; source: 'mock' | 'practice'; activityId: string; at: string }>>
}
export interface MockSummary { mockId: string; total: number; passed: boolean | null; complete: boolean; allSubmitted: boolean }
export interface ExamCatalogue {
  exams: Exam[]; results: Record<string, Partial<Record<SectionCode, ExamHistory>>>
  mocks?: Record<string, { active: MockSummary | null; last: MockSummary | null }>; levels?: Record<string, LevelProgress>
}
export interface MockState {
  mockId: string; sourceRef: SourceRef; level: string; at: string; durations: MockDurations; serverNow: string
  current: (ExamStart & { phase: 'preparation' | 'exam'; remainingSeconds: number; elapsedSeconds: number; paused: boolean; answers: Record<string, string>; recordings: string[] }) | null
  nextSection: SectionCode | null; submittedSections: SectionCode[]; allSubmitted: boolean; complete: boolean
  sections: Partial<Record<SectionCode, ExamResult>>; scores: Record<SectionCode, number | null>; total: number; passed: boolean | null
  deficit: number | null; belowMinimum: SectionCode[]; pause: { count: number; seconds: number }; elapsedSeconds: number; completedAt: string | null
}

export type ExamAIProvider = 'deepseek' | 'codex' | 'claude' | 'openai' | 'gemini'
export interface EstimateCriterion { nameFr: string; nameZh: string; maxPoints: number; points: number; reasonZh: string }
export interface EstimateExercise { itemId: string; exercise: string; maxPoints: number; criteria: EstimateCriterion[]; adviceZh: string }
export interface ExamAIMetadata { provider: ExamAIProvider; model: string; reasoningEffort: string; cached: boolean; attempts: number; rewritten: boolean; at: string }
export interface WritingEstimate extends ExamAIMetadata { estimateId: string; exercises: EstimateExercise[] }
export interface OralTranscript { text: string; model: string | null; edited: boolean; at: string; source?: 'whisper' | 'manual' | 'live' }
export interface OralFeedback extends ExamAIMetadata {
  transcriptText: string
  feedback: { coverage: { coveredZh: string[]; missingZh: string[] }; structureZh: string; improvements: { adviceZh: string; exampleFr: string }[] }
}
export interface CriterionConfirmation { estimateId: string; criterionPoints: number[] }
