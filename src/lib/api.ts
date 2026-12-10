import { db } from '@/db/db'
import { CODEX_MODEL, validateCodexEffort, type CodexReasoningEffort } from '../../server/codexPreferences.mjs'
import { exercisePedagogyRubric } from '../../server/exercisePedagogyRubrics.mjs'
import { z } from 'zod'
import { parsePrivateMaterialLesson, privateMaterialCatalogSchema } from '@/lib/materialLessonValidation'
import type { ExerciseSet, StudyUnit } from '@/types/domain'
import type { PracticeLearnerContext } from '@/lib/adaptivePractice'
import { replaceRejectedAIQuestions } from '@/lib/localPractice'
import { exercisePedagogyReviewSchema, pedagogyReviewMatchesQuestions } from '@/lib/exercisePedagogyReview'
import { prepareExerciseAnswerReview, type ExerciseAnswerReviewInput } from '../../server/exerciseAnswerReview.mjs'
export type { ExerciseAnswerReviewInput, ExerciseAnswerReviewResult } from '../../server/exerciseAnswerReview.mjs'

// Read once at the start of each action; all stages of one exercise keep the
// same selection even if settings change while it is running.
async function aiSettings(legacyModel?: string) {
  void legacyModel // Older saved sets may still carry a DeepSeek model name.
  const preference = await db.preferences.get('primary')
  return { model: CODEX_MODEL, reasoningEffort: validateCodexEffort(preference?.aiReasoningEffort) }
}

const questionSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['multiple-choice', 'fill-blank', 'rewrite']),
  prompt: z.string().min(1),
  options: z.array(z.string()).default([]),
  answer: z.string().min(1),
  acceptableAnswers: z.array(z.string()).default([]),
  explanation: z.string().min(1),
  conceptKey: z.string().min(1),
  fingerprint: z.string().min(1),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  qualityStatus: z.enum(['validated', 'rejected']),
  qualityIssues: z.array(z.string()).default([]),
  replacementType: z.enum(['multiple-choice', 'fill-blank', 'rewrite']).optional(),
  replacementDifficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(),
  answerUnit: z.enum(['sentence', 'fragment']).optional(),
})
const exerciseSchema = z.object({
  title: z.string().min(1), instructions: z.string().min(1), questions: z.array(questionSchema).min(3).max(75),
})
const repairCountsSchema = z.object({ repairAttempts: z.number().int().nonnegative().optional(), repairedQuestionCount: z.number().int().nonnegative().optional() })
const reviewedExerciseResponseSchema = z.object({
  model: z.string().min(1),
  localReplacementsRetained: z.number().int().nonnegative(),
  recovery: z.object({ repairAttempts: z.number().int().nonnegative(), repairedQuestionCount: z.number().int().nonnegative(), localReplacementRequired: z.literal(0) }),
  data: exerciseSchema.extend({ pedagogyReview: exercisePedagogyReviewSchema }),
})
const vocabularySuggestionSchema = z.object({
  term: z.string().min(1), lemma: z.string().min(1), meaningZh: z.string().min(1), partOfSpeech: z.string().min(1),
  genderOrConjugation: z.string().min(1), fixedPreposition: z.string().min(1), collocations: z.tuple([z.string().min(1), z.string().min(1)]),
  wordFamily: z.string().min(1), etymology: z.string().min(1), roots: z.array(z.string()), derivations: z.array(z.string()), confusables: z.array(z.string()),
  register: z.enum(['formal', 'neutral', 'informal']), topic: z.string(), personalExample: z.string().min(1),
})
export type VocabularySuggestion = z.infer<typeof vocabularySuggestionSchema>

export interface AIStatus {
  configured: boolean
  answerReviewEnabled?: boolean
  reachable?: boolean
  source: 'keychain' | 'environment' | 'codex' | null
  reasoningEfforts?: string[]
  models: string[]
  message?: string
}

export interface PrivateLibraryMagazine {
  id: string
  title: string
  period: string
  localPath: string
  bytes: number
}

export interface PrivateLibraryCatalog {
  configured: boolean
  items: Array<{
    id: string
    title: string
    type: 'course' | 'exam' | 'magazine'
    levels: Array<'diagnostic' | 'A1' | 'A2' | 'B1' | 'B2'>
    topics: string[]
    source: 'Local'
    status: 'available'
    license: string
    tags: string[]
    weekIds: number[]
    note: string
    localPath: string
    documentFormat?: 'pdf' | 'text' | 'html'
  }>
  magazines: PrivateLibraryMagazine[]
  counts: { personalDocuments: number; magazines: number }
}

export interface CahiersArticleSummary {
  id: string
  section?: string
  issueId: string
  title: string
  author: string
  level: 'B1' | 'B2'
  pages: number[]
  readMinutes: number
  cadenceDays: 1 | 2
  wordCount: number
  focusZh: string
  questionZh: string
}

export interface CahiersIssueSummary {
  id: string
  documentId: string
  title: string
  number: string
  pageCount: number
  indexedThroughPage: number
  articles: CahiersArticleSummary[]
}

export interface CahiersArchiveIndex {
  generatedAt: string
  counts: { issues: number; articles: number; readingDays: number }
  issues: CahiersIssueSummary[]
}

export interface CahiersArticleReading {
  issue: Pick<CahiersIssueSummary, 'id' | 'title' | 'number' | 'documentId'> & { textSource?: 'ocr' }
  article: CahiersArticleSummary & {
    /** A review's film sheet (title, country, crew, running time, release), kept out of the body. */
    credits?: string
    spreads: Array<{
      page: number
      text: string
      wordCount: number
      illustratedOpener?: boolean
      standfirst?: string
      section?: string
    }>
  }
  originalUrl: string
  sequence: { index: number; total: number }
}

export interface CodexStatus {
  configured: boolean
  signedIn: boolean
  accountType?: 'chatgpt' | 'apiKey'
  planType?: string
  message: string
}

export interface SpeechStatus {
  available: boolean
  message?: string
  voice: {
    id: string
    name: string
    language: string
    gender: string
    sampleRate: number
    modelBytes: number
    license: string
    source: string
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    })
  } catch (error) {
    init?.signal?.throwIfAborted()
    throw new Error('Parcours 本地服务未启动。请使用项目的启动器或运行 pnpm dev。', { cause: error })
  }
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    if (!response.ok) throw new Error(`请求失败（${response.status}）。`)
    throw new Error('本地服务返回了无法读取的 JSON 数据；请确认 Parcours 本地服务正在运行。')
  }
  const errorMessage = typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string' ? payload.error : undefined
  if (!response.ok) throw new Error(errorMessage ?? `请求失败（${response.status}）。`)
  return payload as T
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isPrivateLibraryCatalog(value: unknown): value is PrivateLibraryCatalog {
  if (!isRecord(value) || typeof value.configured !== 'boolean'
    || !Array.isArray(value.items) || !Array.isArray(value.magazines) || !isRecord(value.counts)) return false
  const isCount = (count: unknown) => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
  if (!isCount(value.counts.personalDocuments) || !isCount(value.counts.magazines)) return false
  return value.items.every((item: unknown) => isRecord(item)
    && ['id', 'title', 'license', 'note', 'localPath'].every((key) => typeof item[key] === 'string')
    && ['course', 'exam', 'magazine'].includes(String(item.type))
    && item.source === 'Local' && item.status === 'available'
    && (item.documentFormat === undefined || (typeof item.documentFormat === 'string' && ['pdf', 'text', 'html'].includes(item.documentFormat)))
    && isStringList(item.levels) && item.levels.every((level) => ['diagnostic', 'A1', 'A2', 'B1', 'B2'].includes(level))
    && isStringList(item.topics) && isStringList(item.tags)
    && Array.isArray(item.weekIds) && item.weekIds.every((week: unknown) => typeof week === 'number' && Number.isInteger(week) && week >= 1 && week <= 64))
    && value.magazines.every((item: unknown) => isRecord(item)
      && ['id', 'title', 'period', 'localPath'].every((key) => typeof item[key] === 'string') && isCount(item.bytes))
}

async function uploadModel<T>(modelId: string, file: File): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api/transcription/models/import', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Parcours-Model-Id': modelId,
      },
      body: file,
    })
  } catch {
    throw new Error('Parcours 本地服务未启动。请使用项目的启动器或运行 pnpm dev。')
  }
  const payload: unknown = await response.json().catch(() => ({}))
  const errorMessage = typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string' ? payload.error : undefined
  if (!response.ok) throw new Error(errorMessage ?? `模型导入失败（${response.status}）。`)
  return payload as T
}

async function fetchAudio(url: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Blob> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('Parcours 本地语音服务未启动。', { cause: error })
  }
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => ({}))
    const message = typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
      ? payload.error
      : `朗读失败（${response.status}）。`
    throw new Error(message)
  }
  return response.blob()
}

export interface ExerciseGenerationProgress {
  stage?: 'generating' | 'reviewing' | 'repairing' | 'rechecking'
  completedQuestions: number
  totalQuestions: number
  batchIndex: number
  batchCount: number
  reviewedQuestions?: number
  reviewTotal?: number
  reviewBatchIndex?: number
  reviewBatchCount?: number
  reviewCompletedBatches?: number
  repairQuestions?: number
}
interface ExerciseGenerationOptions {
  reasoningEffort?: CodexReasoningEffort
  signal?: AbortSignal
  onProgress?: (progress: ExerciseGenerationProgress) => void
}
interface ExerciseGenerationResponse {
  model: string
  reviewModel?: string
  pedagogyReviewRequired?: boolean
  draftRepairedQuestionIds?: string[]
  localReplacementsRetained?: number
  recovery?: { repairAttempts?: number; repairedQuestionCount?: number; localReplacementRequired?: number }
  data: unknown
}

async function fetchExercise(body: unknown, options: ExerciseGenerationOptions, url = '/api/ai/exercise'): Promise<ExerciseGenerationResponse> {
  options.signal?.throwIfAborted()
  const response = await fetch(url, {
    method: 'POST', signal: options.signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(payload.error ?? `请求失败（${response.status}）。`)
  }
  // Older local servers and saved test fixtures still return one JSON result.
  if (!response.headers.get('Content-Type')?.includes('application/x-ndjson')) {
    const result = await response.json() as ExerciseGenerationResponse
    options.signal?.throwIfAborted()
    return result
  }
  if (!response.body) throw new Error('Codex 生成响应为空。')
  const reader = response.body.getReader()
  const cancelReader = () => { void reader.cancel(options.signal?.reason).catch(() => undefined) }
  options.signal?.addEventListener('abort', cancelReader, { once: true })
  const decoder = new TextDecoder()
  let pending = ''
  let result: ExerciseGenerationResponse | undefined
  const consume = (line: string) => {
    if (!line.trim()) return
    const event = JSON.parse(line) as { type: string; progress?: ExerciseGenerationProgress; result?: ExerciseGenerationResponse; error?: string }
    if (event.type === 'progress' && event.progress) options.onProgress?.(event.progress)
    if (event.type === 'result') result = event.result
    if (event.type === 'error') throw new Error(event.error ?? 'Codex 生成失败。')
  }
  try {
    while (true) {
      options.signal?.throwIfAborted()
      const { done, value } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) consume(line)
      if (done) break
    }
    consume(pending)
    options.signal?.throwIfAborted()
    if (!result) throw new Error('生成连接在完整题组返回前结束，请重试。')
    return result
  } finally {
    options.signal?.removeEventListener('abort', cancelReader)
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export const api = {
  speakingTranscribe: (wav: Blob, signal?: AbortSignal) => fetchJson<SpeakingTranscription>('/api/speaking/transcribe', {
    method: 'POST', body: wav, signal, headers: { 'Content-Type': 'audio/wav' },
  }),
  speakingFeedback: async (input: { prompt: string; segments: string[] }, signal?: AbortSignal) => {
    const { reasoningEffort } = await aiSettings()
    return fetchJson<SpeakingFeedback>('/api/speaking/feedback', { method: 'POST', signal, body: JSON.stringify({ ...input, reasoningEffort }) })
  },
  translateSelection: async (input: { selection: string; context: string }, signal?: AbortSignal) => {
    const { reasoningEffort } = await aiSettings()
    return fetchJson<SelectionTranslation>('/api/translate/selection', { method: 'POST', signal, body: JSON.stringify({ ...input, reasoningEffort }) })
  },
  speakingFollowUp: async (input: { prompt: string; answer: string; previous: { question: string; answer: string }[] }, signal?: AbortSignal) => {
    const { reasoningEffort } = await aiSettings()
    return fetchJson<{ question: string; intentZh: string }>('/api/speaking/follow-up', { method: 'POST', signal, body: JSON.stringify({ ...input, reasoningEffort }) })
  },
  async reviewExerciseAnswer(input: ExerciseAnswerReviewInput, model?: string, options: { signal?: AbortSignal } = {}) {
    const prepared = prepareExerciseAnswerReview(input)
    options.signal?.throwIfAborted()
    const controller = new AbortController()
    const cancel = () => controller.abort(options.signal?.reason)
    options.signal?.addEventListener('abort', cancel, { once: true })
    const deadline = setTimeout(() => controller.abort(new DOMException('答案核对超时，答案已保留，可以稍后重试。', 'TimeoutError')), 600_000)
    try {
      const response = await fetchJson<unknown>('/api/ai/exercise-answer', {
        method: 'POST', signal: controller.signal,
        body: JSON.stringify({ ...await aiSettings(model), input: prepared }),
      })
      controller.signal.throwIfAborted()
      return z.object({
        model: z.string().min(1),
        data: z.object({
          verdict: z.enum(['correct', 'incorrect', 'uncertain']),
          explanation: z.string().min(1).max(2_000),
          correction: z.string().min(1).max(4_000).nullable(),
        }).refine((value) => value.verdict !== 'incorrect' || value.correction !== null)
          .refine((value) => value.verdict !== 'correct' || value.correction === null),
      }).parse(response)
    } finally {
      clearTimeout(deadline)
      options.signal?.removeEventListener('abort', cancel)
    }
  },
  frenchSpeech: (text: string, speed = 1, signal?: AbortSignal) => fetchAudio('/api/speech/french', { text, speed }, signal),
  speechStatus: () => fetchJson<SpeechStatus>('/api/speech/status'),
  aiStatus: () => fetchJson<AIStatus>('/api/ai/status'),
  saveAIKey: (key: string) => fetchJson<{ saved: boolean }>('/api/ai/key', { method: 'PUT', body: JSON.stringify({ key }) }),
  deleteAIKey: () => fetchJson<{ removed: boolean }>('/api/ai/key', { method: 'DELETE' }),
  async generateExercise(unit: StudyUnit, sourceText: string, context: PracticeLearnerContext, model?: string, options: ExerciseGenerationOptions = {}): Promise<Omit<ExerciseSet, 'id' | 'unitId' | 'taskId' | 'level' | 'generator' | 'createdAt'>> {
    options.signal?.throwIfAborted()
    const controller = new AbortController()
    const cancel = () => controller.abort(options.signal?.reason)
    options.signal?.addEventListener('abort', cancel, { once: true })
    let deadline: ReturnType<typeof setTimeout> | undefined
    const startStageDeadline = (stage: '初稿生成' | '教学核对') => {
      controller.signal.throwIfAborted()
      clearTimeout(deadline)
      const limit = stage === '初稿生成' ? 900_000 : 1_800_000
      deadline = setTimeout(() => controller.abort(new DOMException(`${stage}超时，未保存未完成题组，可以稍后重试。`, 'TimeoutError')), limit)
    }
    startStageDeadline('初稿生成')
    const requestOptions = { ...options, signal: controller.signal }
    try {
      const lessonContext = context.scope !== 'level' && unit.kind === 'grammar'
        ? (await import('@/lib/exerciseLessonContext')).exerciseLessonContextFor(unit, context.scope)
        : undefined
      controller.signal.throwIfAborted()
      const input = structuredClone({
      title: context.scope === 'level' ? `${unit.level} 同级综合复习` : unit.title,
      level: unit.level, kind: unit.kind,
      objectives: context.scope === 'level' ? [`在 ${unit.level} 范围内综合复习语法，不纳入其他级别，不关联周任务`] : unit.objectives,
      concepts: context.scope === 'level' ? [] : unit.concepts,
      sourceText: sourceText.trim().slice(0, 16_000), learnerContext: context,
      ...(lessonContext ? { lessonContext } : {}),
      })
      const settings = options.reasoningEffort === undefined ? await aiSettings(model)
        : { model: CODEX_MODEL, reasoningEffort: validateCodexEffort(options.reasoningEffort) }
      controller.signal.throwIfAborted()
      const response = await fetchExercise({ ...settings, input }, requestOptions)
      controller.signal.throwIfAborted()
      const parsed = exerciseSchema.parse(response.data)
      if (parsed.questions.length !== context.targetQuestionCount) throw new Error(`需要完整的 ${context.targetQuestionCount} 题，本次返回 ${parsed.questions.length} 题。`)
      const localRepair = replaceRejectedAIQuestions(unit, context, parsed.questions)
      if (new Set(localRepair.questions.map((question) => question.fingerprint)).size !== context.targetQuestionCount) throw new Error('题组包含重复题，未保存。')
      if (response.pedagogyReviewRequired !== undefined && typeof response.pedagogyReviewRequired !== 'boolean') throw new Error('教学审核要求格式无效，题组未保存。')
      const expectedRubric = exercisePedagogyRubric(input)
      if (expectedRubric || response.pedagogyReviewRequired === true) {
        // Older staged responses may omit the list; a numeric count cannot establish identities.
        const draftRepairedIds = z.array(z.string().min(1)).max(parsed.questions.length).parse(response.draftRepairedQuestionIds === undefined ? [] : response.draftRepairedQuestionIds)
        if (new Set(draftRepairedIds).size !== draftRepairedIds.length || draftRepairedIds.some((id) => !parsed.questions.some((question) => question.id === id))) {
          throw new Error('初稿修复题号与题组不一致，题组未保存。')
        }
        const localReplacementIds = localRepair.questions.filter((question, index) => question.id !== parsed.questions[index].id).map((question) => question.id)
        // A slow draft must not consume the review's budget. Only this phase
        // boundary restarts the timer; review progress and repairs never do.
        startStageDeadline('教学核对')
        const reviewedResponse = reviewedExerciseResponseSchema.parse(await fetchExercise({ ...settings, input: {
          unit: input,
          exercise: { title: parsed.title, instructions: parsed.instructions, questions: localRepair.questions },
          localReplacementIds,
        } }, requestOptions, '/api/ai/exercise-pedagogy'))
        controller.signal.throwIfAborted()
        const reviewed = reviewedResponse.data
        const initialRepairs = repairCountsSchema.parse(response.recovery ?? {})
        const retained = z.number().int().nonnegative().max(localReplacementIds.length).parse(reviewedResponse.localReplacementsRetained)
        const reviewModel = z.string().min(1).parse(reviewedResponse.model)
        const sameSlots = reviewed.questions.length === localRepair.questions.length && reviewed.questions.every((question, index) => {
          const original = localRepair.questions[index]
          return question.id === original.id && question.type === original.type && question.difficulty === original.difficulty
        })
        if (!sameSlots || reviewed.pedagogyReview.rubric !== expectedRubric
          || !pedagogyReviewMatchesQuestions(reviewed.pedagogyReview, reviewed.questions)
          || reviewed.pedagogyReview.model !== reviewModel
          || reviewedResponse.recovery?.localReplacementRequired !== 0
          || new Set(reviewed.questions.map((question) => question.fingerprint)).size !== context.targetQuestionCount
          || reviewed.pedagogyReview.items.filter((item) => item.origin === 'local-bank').length !== retained
          || reviewed.pedagogyReview.items.some((item) => item.origin === 'local-bank' && !localReplacementIds.includes(item.slot.id))) {
          throw new Error('教学审核记录与最终题组或原题位不一致，题组未保存。')
        }
        const finalIds = new Set(reviewed.questions.map((question) => question.id))
        const repairedIds = new Set([...draftRepairedIds, ...reviewed.pedagogyReview.items.filter((item) => item.origin === 'repaired').map((item) => item.slot.id)]
          .filter((id) => finalIds.has(id)))
        return {
          ...reviewed,
          instructions: retained ? `${reviewed.instructions} 其中 ${retained} 道保留本地题库来源；最终题组已完成本课教学核对。` : reviewed.instructions,
          model: response.model, reviewModel,
          aiRepairAttempts: (initialRepairs.repairAttempts ?? 0) + reviewedResponse.recovery.repairAttempts,
          aiRepairedQuestionCount: repairedIds.size,
          localReplacementCount: retained,
        }
      }
      const localReplacementCount = localRepair.replacedCount
      return {
        ...parsed,
        instructions: localReplacementCount ? `${parsed.instructions} 其中 ${localReplacementCount} 道冲突题已由本地题库定向替换，其余 Codex 题保持不变。` : parsed.instructions,
        questions: localRepair.questions, model: response.model, reviewModel: response.reviewModel,
        aiRepairAttempts: response.recovery?.repairAttempts ?? 0,
        aiRepairedQuestionCount: response.recovery?.repairedQuestionCount ?? 0,
        localReplacementCount,
      }
    } catch (error) {
      controller.signal.throwIfAborted()
      throw error
    } finally {
      clearTimeout(deadline)
      options.signal?.removeEventListener('abort', cancel)
    }
  },
  writingFeedback: async (input: Record<string, unknown>, model?: string) =>
    fetchJson<{ model: string; data: unknown }>('/api/ai/writing', { method: 'POST', body: JSON.stringify({ ...await aiSettings(model), input }) }),
  dictationAnalysis: async (input: Record<string, unknown>, model?: string) =>
    fetchJson<{ model: string; data: unknown }>('/api/ai/dictation', { method: 'POST', body: JSON.stringify({ ...await aiSettings(model), input }) }),
  async vocabularySuggestion(input: { term: string; context: string; source: string }, model?: string): Promise<VocabularySuggestion> {
    const response = await fetchJson<{ model: string; data: unknown }>('/api/ai/vocabulary', { method: 'POST', body: JSON.stringify({ ...await aiSettings(model), input }) })
    return vocabularySuggestionSchema.parse(response.data)
  },
  readingTutor: async (provider: 'deepseek' | 'codex', input: { selection: string; context: string; question: string }, model?: string) => {
    void provider // Kept for callers with a restored reading dialog; every new request uses Codex.
    const response = await fetchJson<{ model: string; data: unknown }>('/api/ai/reading', {
      method: 'POST', body: JSON.stringify({ ...await aiSettings(model), input }),
    })
    const data = z.object({ answer: z.string().min(1) }).parse(response.data)
    return { provider: 'codex' as const, model: response.model, answer: data.answer }
  },
  codexStatus: () => fetchJson<CodexStatus>('/api/ai/codex/status'),
  listeningFeed: () => fetchJson<{ episodes: ListeningEpisode[] }>('/api/listening/feed'),
  dailyListening: (date: string) => fetchJson<DailyListening>(`/api/listening/daily?date=${encodeURIComponent(date)}`),
  editoListeningFeed: () => fetchJson<EditoListeningFeed>('/api/listening/edito/feed'),
  transcript: (url: string) => fetchJson<{ transcript: string; source: string }>('/api/listening/transcript', { method: 'POST', body: JSON.stringify({ url }) }),
  editoTranscript: (trackNumber: number) => fetchJson<{ transcript: string; source: string; title: string; page: number }>('/api/listening/edito/transcript', { method: 'POST', body: JSON.stringify({ trackNumber }) }),
  transcriptionStatus: () => fetchJson<TranscriptionStatus>('/api/transcription/status'),
  downloadTranscriptionModel: (modelId: string) => fetchJson<{ download: ModelDownload }>('/api/transcription/models/download', { method: 'POST', body: JSON.stringify({ modelId }) }),
  cancelTranscriptionDownload: () => fetchJson<{ download: ModelDownload }>('/api/transcription/models/download', { method: 'DELETE' }),
  importTranscriptionModel: (modelId: string, file: File) => uploadModel<{ modelId: string; installed: boolean; installedBytes: number }>(modelId, file),
  transcribeEdito: (collection: 'student' | 'workbook', trackNumber: number, modelId: string) => fetchJson<LocalTranscriptionResult>('/api/transcription/edito', {
    method: 'POST', body: JSON.stringify({ collection, trackNumber, modelId }),
  }),
  publicArticle: async (url: string) => {
    const article = await fetchJson<unknown>('/api/library/article', { method: 'POST', body: JSON.stringify({ url }) })
    if (!isRecord(article) || typeof article.title !== 'string' || typeof article.byline !== 'string'
      || typeof article.text !== 'string' || typeof article.url !== 'string') {
      throw new Error('公开正文格式异常，暂时无法读取。可以改为粘贴资料短段。')
    }
    return { title: article.title, byline: article.byline, text: article.text, url: article.url }
  },
  googleDriveStatus: () => fetchJson<GoogleDriveStatus>('/api/drive/status'),
  saveGoogleDriveClient: (text: string) => fetchJson<GoogleDriveStatus>('/api/drive/client', { method: 'POST', body: JSON.stringify({ text }) }),
  googleDriveSignIn: () => fetchJson<{ url: string; expiresAt: string }>('/api/drive/sign-in', { method: 'POST' }),
  syncGoogleDrive: () => fetchJson<GoogleDriveSync>('/api/drive/sync', { method: 'POST' }),
  disconnectGoogleDrive: () => fetchJson<GoogleDriveStatus>('/api/drive/disconnect', { method: 'POST' }),
  privateLibrary: async () => {
    const catalog = await fetchJson<unknown>('/api/library/private/catalog')
    if (!isPrivateLibraryCatalog(catalog)) throw new Error('本机资料目录格式异常，暂时无法读取。请检查本地服务后重试。')
    return catalog
  },
  privateMaterialCatalog: async (options: { signal?: AbortSignal } = {}) => {
    const result = privateMaterialCatalogSchema.safeParse(await fetchJson<unknown>('/api/library/materials', { signal: options.signal }))
    if (!result.success) throw new Error('本机教材活动目录格式异常，请检查资料后重试。')
    return result.data
  },
  privateMaterialLesson: async (id: string) => parsePrivateMaterialLesson(await fetchJson<unknown>(`/api/library/materials/lesson?id=${encodeURIComponent(id)}`), id),
  cahiersIndex: () => fetchJson<CahiersArchiveIndex>('/api/library/cahiers/index'),
  cahiersDaily: (date: string) => fetchJson<CahiersArticleReading & { date: string }>(`/api/library/cahiers/daily?date=${encodeURIComponent(date)}`),
  cahiersArticle: (id: string) => fetchJson<CahiersArticleReading>(`/api/library/cahiers/article?id=${encodeURIComponent(id)}`),
}

export interface TranscriptionBackend {
  kind: string
  name: string
  description: string
  deviceType: string
}

export interface TranscriptionModel {
  id: string
  label: string
  description: string
  fileName: string
  expectedBytes: number
  sourceUrl: string
  recommended: boolean
  installed: boolean
  installedBytes: number
}

export interface ModelDownload {
  modelId: string
  state: 'downloading' | 'cancelling' | 'completed' | 'failed' | 'cancelled'
  receivedBytes: number
  totalBytes: number
  startedAt: string
  finishedAt?: string
  error?: string
}

export interface GoogleDriveSync {
  state: 'idle' | 'syncing' | 'done' | 'failed'
  startedAt?: string
  total?: number
  done?: number
  bytes?: number
  current?: string
  downloaded?: number
  fileCount?: number
  finishedAt?: string
  error?: string
}

export interface GoogleDriveStatus {
  clientConfigured: boolean
  connected: boolean
  folder: string
  account?: string
  lastSync?: string
  fileCount?: number
  sync: GoogleDriveSync
}

export interface TranscriptionStatus {
  engine: {
    available: boolean
    packageVersion: string
    backend: string | null
    device: string | null
    backends: TranscriptionBackend[]
    message?: string
  }
  audioDecoder?: { available: boolean; kind: 'afconvert' | 'ffmpeg' | null; version: string | null; message?: string }
  /** Compatibility with a feature server that was already running during an in-place update. */
  ffmpeg?: { available: boolean; version: string | null; message?: string }
  modelDirectory: string
  models: TranscriptionModel[]
  download: ModelDownload | null
  knownLimitation: string
}

export interface LocalTranscriptionResult {
  text: string
  language: string
  segments: Array<{ text: string; t0Ms: number; t1Ms: number }>
  truncated: boolean
  modelId: string
  modelLabel: string
  modelVariant: string
  backend: string
  device: string | null
  engineVersion: string
  audioSeconds: number
  inferenceMs: number
  createdAt: string
  source: 'local-machine-draft'
}

export type ListeningSourceKind = 'rfi' | 'edito-student' | 'edito-workbook'

export interface ListeningEpisode {
  id: string
  title: string
  description: string
  publishedAt: string
  duration: string
  pageUrl: string
  audioUrl: string
  source: string
  sourceKind?: ListeningSourceKind
  resourceUrl?: string
  transcriptAvailable?: boolean
  trackNumber?: number
  pageLabel?: string
}

export interface DailyListening {
  date: string
  episode: ListeningEpisode
  source: {
    id: string
    name: string
    kind: 'radio' | 'podcast'
    feedType: 'rss' | 'public-api'
    feedUrl: string
    publisherUrl: string
    termsUrl: string
    transcriptSource: 'publisher-official' | 'local-machine-draft'
    approved: boolean
    levelRange: string
    typicalDuration: string
    updateMode: 'active' | 'archive'
  }
  selection: {
    mode: 'approved-feed-daily'
    discoveredBy: 'user-approved-registry'
    deduplicatedBy: string
    preferredSourceId: string
    attemptedSourceIds: string[]
    fallbackUsed: boolean
    cacheUsed: boolean
    transcriptVerified: boolean
    fallback: string
  }
}

export interface EditoListeningCollection {
  id: Extract<ListeningSourceKind, 'edito-student' | 'edito-workbook'>
  title: string
  description: string
  transcriptMode: 'official-local' | 'unavailable'
  episodes: ListeningEpisode[]
}

export interface EditoListeningFeed {
  available: boolean
  documents: { student: boolean; workbook: boolean; practice: boolean }
  collections: EditoListeningCollection[]
}

export interface SpeakingTranscription {
  text: string
  segments: { text: string; t0Ms: number; t1Ms: number }[]
  modelId: string
  modelLabel: string
  audioSeconds: number
  inferenceMs: number
  truncated: boolean
}

export interface SpeakingIssue {
  segmentIndex: number
  original: string
  revised: string
  kind: 'error' | 'suggestion'
  ruleId?: string
  noteZh?: string
}

export interface SelectionTranslation {
  kind: 'lexical' | 'sentence'
  selection: string
  lemma: string
  partOfSpeech: string
  gender: '' | 'm' | 'f' | 'm/f'
  meaningZh: string
  translationZh: string
  noteZh: string
  cached: boolean
}

export interface SpeakingFeedback {
  naturalVersion: string
  issues: SpeakingIssue[]
  localFindings: (SpeakingIssue & { source: 'rule' })[]
  rejectedCount: number
}
