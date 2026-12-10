import { db, type ParcoursDatabase } from '@/db/db'
import { toLocalISODate } from '@/lib/dates'
import { createId } from '@/lib/ids'
import { audioCoverageRatio, hasCompletedAudioCoverage } from '@/lib/audioCoverage'
import { materialSourceLocation, materialSourceUrl } from '@/lib/materialSource'
import type { MaterialLesson, MaterialQuestion, MaterialStudy } from '@/types/materialLesson'
import type { VocabularyEntry } from '@/types/domain'

export type MaterialStudyPatch = Pick<Partial<MaterialStudy>, 'stepId' | 'questionId' | 'answers' | 'outputDraft' | 'readingPosition' | 'phraseId'>

/** Saved interaction makes a material resumable; it is not a mastery claim. */
export function hasRecentMaterialWork(study: MaterialStudy) {
  return !!(study.readingPosition || study.attempts.length || study.outputDraft.trim() || study.savedOutput?.body.trim()
    || study.collectedPhraseIds.length || Object.values(study.answers).some((answer) => answer.trim())
    || study.audio?.ranges.some((range) => range.end > range.start))
}

export function materialStudyId(lesson: MaterialLesson) {
  return JSON.stringify(['material-study', lesson.id, lesson.version, lesson.source.sha256])
}

function emptyStudy(lesson: MaterialLesson): MaterialStudy {
  const now = new Date().toISOString()
  return { id: materialStudyId(lesson), lessonId: lesson.id, lessonVersion: lesson.version, sourceSha256: lesson.source.sha256,
    stepId: lesson.steps[0]?.id ?? 'read', answers: {}, attempts: [], revealedQuestionIds: [], outputDraft: '', collectedPhraseIds: [], createdAt: now, updatedAt: now }
}

export async function loadMaterialStudy(lesson: MaterialLesson, database: ParcoursDatabase = db): Promise<MaterialStudy> {
  return (await database.materialStudies.get(materialStudyId(lesson))) ?? emptyStudy(lesson)
}

// Keep a failed operation at the head. A retry must not silently discard an earlier answer.
type PendingWrite = { run: () => Promise<MaterialStudy>; result?: MaterialStudy }
const pending: PendingWrite[] = []
let writes: Promise<unknown> = Promise.resolve()
function enqueue(operation: () => Promise<MaterialStudy>): Promise<MaterialStudy> {
  const job: PendingWrite = { run: operation }
  pending.push(job)
  const next = writes.catch(() => undefined).then(async () => {
    if (job.result) return job.result
    while (pending.length) {
      const first = pending[0]
      const result = await first.run()
      first.result = result
      pending.shift()
      // A later operation's failure must not report an already committed answer as failed.
      if (first === job) return result
    }
    if (job.result) return job.result
    throw new Error('教材保存队列状态无效。')
  })
  writes = next
  return next
}

/** Retry pending writes, then wait until all changes enqueued during the flush have settled. */
export async function flushMaterialStudyWrites(): Promise<void> {
  writes = writes.catch(() => undefined).then(async () => {
    while (pending.length) {
      const first = pending[0]
      first.result = await first.run()
      pending.shift()
    }
  })
  let current: Promise<unknown>
  do {
    current = writes
    await current
  } while (current !== writes)
}

function questions(lesson: MaterialLesson) { return lesson.steps.flatMap((step) => step.questions ?? []) }
function question(lesson: MaterialLesson, id: string): MaterialQuestion {
  const found = questions(lesson).find((item) => item.id === id)
  if (!found) throw new Error('本教材没有这道题，无法保存作答。')
  return found
}
// Keep accents and words meaningful; typography, case and whitespace are not target errors.
function normalized(value: string) { return value.normalize('NFC').trim().toLocaleLowerCase('fr').replace(/[’‘]/g, "'").replace(/\s+/g, ' ') }
function update(lesson: MaterialLesson, mutate: (study: MaterialStudy) => void, database: ParcoursDatabase) {
  return enqueue(() => database.transaction('rw', database.materialStudies, async () => {
    const study = await loadMaterialStudy(lesson, database)
    mutate(study)
    study.updatedAt = new Date().toISOString()
    await database.materialStudies.put(study)
    return study
  }))
}

export async function queueMaterialStudyPatch(lesson: MaterialLesson, patch: MaterialStudyPatch, database: ParcoursDatabase = db): Promise<MaterialStudy> {
  if (Object.keys(patch).some((key) => !['stepId', 'questionId', 'answers', 'outputDraft', 'readingPosition', 'phraseId'].includes(key))) throw new Error('只能保存教材草稿，不能通过草稿修改学习结果。')
  if (patch.stepId !== undefined && !lesson.steps.some((step) => step.id === patch.stepId)) throw new Error('教材步骤不存在。')
  if (patch.questionId !== undefined) question(lesson, patch.questionId)
  if (patch.phraseId !== undefined && !lesson.phrases.some((phrase) => phrase.id === patch.phraseId)) throw new Error('本教材没有这个词组，无法保存位置。')
  if (patch.readingPosition !== undefined) {
    const position = patch.readingPosition
    if (!position || typeof position !== 'object' || Array.isArray(position)
      || Object.keys(position).some((key) => !['stepId', 'questionId', 'blockId', 'page'].includes(key))
      || !Number.isSafeInteger(position.page) || position.page < 0) throw new Error('教材阅读位置格式无效。')
    const step = lesson.steps.find((item) => item.id === position.stepId)
    if (!step || !step.blockIds.includes(position.blockId) || !lesson.blocks.some((block) => block.id === position.blockId)
      || position.questionId !== undefined && !step.questions?.some((item) => item.id === position.questionId)) throw new Error('教材阅读位置与本课步骤、题目或原段不一致。')
  }
  if (patch.outputDraft !== undefined && typeof patch.outputDraft !== 'string') throw new Error('输出草稿必须是文字。')
  if (patch.answers !== undefined) {
    if (!patch.answers || typeof patch.answers !== 'object' || Array.isArray(patch.answers)) throw new Error('作答草稿格式无效。')
    for (const [id, answer] of Object.entries(patch.answers)) {
      question(lesson, id)
      if (typeof answer !== 'string') throw new Error('作答草稿必须是文字。')
    }
  }
  // Snapshot caller-owned maps before asynchronous writes.
  const captured = { ...patch, answers: patch.answers ? { ...patch.answers } : undefined,
    readingPosition: patch.readingPosition ? { ...patch.readingPosition } : undefined }
  return update(lesson, (study) => {
    if (captured.stepId !== undefined) study.stepId = captured.stepId
    if (Object.hasOwn(captured, 'questionId')) study.questionId = captured.questionId
    if (captured.outputDraft !== undefined) study.outputDraft = captured.outputDraft
    if (captured.answers) study.answers = { ...study.answers, ...captured.answers }
    if (captured.readingPosition) study.readingPosition = captured.readingPosition
    if (captured.phraseId !== undefined) study.phraseId = captured.phraseId
  }, database)
}

export async function submitMaterialAnswer(lesson: MaterialLesson, questionId: string, answer: string, database: ParcoursDatabase = db): Promise<MaterialStudy> {
  const item = question(lesson, questionId)
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('请先填写答案。')
  if (item.kind === 'choice' && !item.options?.some((option) => normalized(option) === normalized(answer))) throw new Error('请选择本题提供的选项。')
  const attemptId = createId('material-attempt')
  return update(lesson, (study) => {
    if (study.attempts.some((attempt) => attempt.id === attemptId)) return
    study.answers[questionId] = answer
    study.questionId = questionId
    study.attempts.push({ id: attemptId, questionId, answer, correct: item.answers.some((accepted) => normalized(accepted) === normalized(answer)),
      assisted: study.revealedQuestionIds.includes(questionId) || study.attempts.some((attempt) => attempt.questionId === questionId), attemptedAt: new Date().toISOString() })
  }, database)
}

export async function revealMaterialQuestion(lesson: MaterialLesson, questionId: string, database: ParcoursDatabase = db): Promise<MaterialStudy> {
  question(lesson, questionId)
  return update(lesson, (study) => { if (!study.revealedQuestionIds.includes(questionId)) study.revealedQuestionIds.push(questionId) }, database)
}

function validOutput(lesson: MaterialLesson, body: string) {
  return body.split(/\r?\n/).filter((line) => line.trim()).length >= lesson.output.minimumLines
}
export async function saveMaterialOutput(lesson: MaterialLesson, body: string, database: ParcoursDatabase = db): Promise<MaterialStudy> {
  if (typeof body !== 'string' || !validOutput(lesson, body)) throw new Error(`请至少写 ${lesson.output.minimumLines} 行非空文字。这里只保存输出，不代表语言已经通过。`)
  return update(lesson, (study) => { study.outputDraft = body; study.savedOutput = { body, savedAt: new Date().toISOString() } }, database)
}

/** Playback observations, not a manual completion switch. Position alone earns no coverage. */
export async function saveMaterialAudioProgress(lesson: MaterialLesson, input: { duration: number; position: number; ranges: Array<{ start: number; end: number }> }, database: ParcoursDatabase = db): Promise<MaterialStudy> {
  const audio = lesson.audio
  if (!audio || !Number.isFinite(input.duration) || input.duration <= 0 || Math.abs(input.duration - audio.expectedDurationSeconds) > 1
    || !Number.isFinite(input.position) || input.position < 0 || input.position > input.duration + 0.1
    || !Array.isArray(input.ranges) || input.ranges.some((range) => !Number.isFinite(range.start) || !Number.isFinite(range.end)
      || range.start < 0 || range.end <= range.start || range.end > input.duration + 0.1)) throw new Error('音轨学习记录与本课来源不一致，无法保存。')
  const duration = audio.expectedDurationSeconds
  const position = Math.min(duration, input.position)
  const captured = input.ranges.map((range) => ({ start: Math.min(duration, range.start), end: Math.min(duration, range.end) }))
  return update(lesson, (study) => {
    const previous = study.audio?.sourceSha256 === audio.sha256 ? study.audio.ranges : []
    const ranges: Array<{ start: number; end: number }> = []
    for (const range of [...previous, ...captured].filter((range) => range.end > range.start).sort((a, b) => a.start - b.start)) {
      const last = ranges.at(-1)
      if (last && range.start <= last.end + 0.05) last.end = Math.max(last.end, range.end)
      else ranges.push({ ...range })
    }
    study.audio = { sourceSha256: audio.sha256, duration, position, ranges, updatedAt: new Date().toISOString() }
  }, database)
}

export async function collectMaterialPhrase(lesson: MaterialLesson, phraseId: string, database: ParcoursDatabase = db): Promise<MaterialStudy> {
  const phrase = lesson.phrases.find((item) => item.id === phraseId)
  if (!phrase || !phrase.term.trim() || !phrase.meaning.trim()) throw new Error('本教材没有可收藏的这条表达。')
  const block = lesson.blocks.find((item) => item.id === phrase.blockId)
  if (!block) throw new Error('表达缺少教材来源，无法收藏。')
  return enqueue(() => database.transaction('rw', [database.materialStudies, database.vocabulary], async () => {
    const study = await loadMaterialStudy(lesson, database)
    if (study.collectedPhraseIds.includes(phraseId)) return study
    const existing = await database.vocabulary.filter((entry) => normalized(entry.term) === normalized(phrase.term)).first()
    const now = new Date().toISOString()
    if (!existing) {
      const today = toLocalISODate()
      const entry: VocabularyEntry = { id: createId('vocab'), term: phrase.term, meaning: phrase.meaning,
        partOfSpeech: '', genderOrConjugation: '', fixedPreposition: '', collocations: ['', ''], wordFamily: '', antonymOrConfusable: '', personalExample: phrase.example,
        register: phrase.register, topic: lesson.title, level: lesson.level === 'diagnostic' ? 'A1' : lesson.level,
        source: `${lesson.source.title} · ${materialSourceLocation(block)} · ${block.exercise}`, sourceContext: block.text, recallPrompt: phrase.recallPrompt, sourceUrl: materialSourceUrl(lesson, block), captureMethod: 'selection',
        isWritingChunk: true, epoch: 1, epochStartedAt: today, checkpointIndex: 0, initialRecallPending: true, nextReviewDate: today, status: 'learning', createdAt: now, updatedAt: now }
      await database.vocabulary.add(entry)
    }
    study.collectedPhraseIds.push(phraseId)
    study.updatedAt = now
    await database.materialStudies.put(study)
    return study
  }))
}

export function materialLessonProgress(lesson: MaterialLesson, study: MaterialStudy) {
  const items = questions(lesson)
  const matching = study.id === materialStudyId(lesson)
  let answered = 0, correctFirstTry = 0, assistedCorrect = 0
  for (const item of items) {
    const attempts = matching ? study.attempts.filter((attempt) => attempt.questionId === item.id) : []
    if (attempts.length) answered += 1
    if (attempts.some((attempt) => attempt.correct && !attempt.assisted)) correctFirstTry += 1
    else if (attempts.some((attempt) => attempt.correct)) assistedCorrect += 1
  }
  const outputSaved = matching && !!study.savedOutput && validOutput(lesson, study.savedOutput.body)
  const audio = matching && lesson.audio && study.audio?.sourceSha256 === lesson.audio.sha256 ? study.audio : undefined
  const audioRatio = audio ? audioCoverageRatio(audio) : 0
  const audioCompleted = !lesson.audio || !!audio && hasCompletedAudioCoverage(audio)
  return { answered, correctFirstTry, assistedCorrect, total: items.length, outputSaved, audioRatio, audioCompleted,
    completed: items.length > 0 && correctFirstTry + assistedCorrect === items.length && outputSaved && audioCompleted }
}
