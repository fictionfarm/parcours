import { afterEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/db'
import { api } from '@/lib/api'
import type { ExerciseQuestion, StudyUnit } from '@/types/domain'
import { reviewFixture, reviewQuestions } from '../../tests/fixtures/exercisePedagogyReview'
import { lessonContentFor } from '@/data/lessonContent'
import type { LessonContent } from '@/data/lessonContent'
import { studyUnitById } from '@/legacy/studyCatalog'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function requestBody(init?: RequestInit) {
  return typeof init?.body === 'string' ? init.body : ''
}

type CapturedLessonContext = Pick<LessonContent, 'unitId' | 'title' | 'attribution' | 'observation' | 'sentences' | 'explanations'>
type CapturedExerciseRequest = {
  model: string
  reasoningEffort: string
  input: {
    sourceText: string
    concepts: string[]
    learnerContext: unknown
    lessonContext?: CapturedLessonContext
    unit?: { lessonContext?: CapturedLessonContext }
  }
}

const unit: StudyUnit = {
  id: 'grammar-week-3',
  kind: 'grammar',
  title: '冠词与身份',
  level: 'A1',
  description: '测试单元',
  objectives: ['辨认冠词'],
  concepts: ['定冠词', '不定冠词'],
  sourceResourceIds: [],
  weekIds: [3],
}

afterEach(async () => {
  vi.useRealTimers()
  await db.preferences.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Parcours local API client', () => {
  it('uses a captured effort even if settings have changed before the background request starts', async () => {
    await db.preferences.put({ id: 'primary', aiReasoningEffort: 'ultra', updatedAt: new Date().toISOString() })
    const fetchMock = vi.fn<(_url: RequestInfo | URL, _init?: RequestInit) => Promise<Response>>(() => Promise.resolve(jsonResponse({ error: 'captured only' }, 503)))
    vi.stubGlobal('fetch', fetchMock)
    const context = { scope: 'unit' as const, durationMinutes: 25, targetQuestionCount: 25, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '本课', contextHash: 'snapshot' }
    await expect(api.generateExercise(unit, '', context, undefined, { reasoningEffort: 'low' })).rejects.toThrow('captured only')
    expect(JSON.parse(requestBody(fetchMock.mock.calls[0][1]))).toMatchObject({ model: 'gpt-6-astra', reasoningEffort: 'low' })
  })

  it.each(['omitted', 'false', 'true'] as const)('requires the B2 final review even when the draft review flag is %s', async (flag) => {
    const lesson = studyUnitById('grammar-week-37')!
    // Transport fixtures do not assert the French items match the B2 lesson.
    const questions = reviewQuestions(), review = reviewFixture(questions)
    review.rubric = 'b2-grammar-v1'
    review.model = 'gpt-6-astra'
    review.items.forEach((item) => { item.audit.demand.operations[0].kind = 'logical-relation' })
    const draft = { model: 'gpt-6-astra', ...(flag !== 'omitted' ? { pedagogyReviewRequired: flag === 'true' } : {}), data: { title: '传输测试', instructions: '按题作答', questions } }
    const final = { model: 'gpt-6-astra', localReplacementsRetained: 0, recovery: { repairAttempts: 0, repairedQuestionCount: 0, localReplacementRequired: 0 }, data: { ...draft.data, pedagogyReview: review } }
    const fetchMock = vi.fn<(_url: RequestInfo | URL, _init?: RequestInit) => Promise<Response>>().mockResolvedValueOnce(jsonResponse(draft)).mockResolvedValueOnce(jsonResponse(final))
    vi.stubGlobal('fetch', fetchMock)
    const context = { scope: 'unit' as const, durationMinutes: 25, targetQuestionCount: 3, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '本课', contextHash: 'b2' }
    const result = await api.generateExercise(lesson, '', context)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/ai/exercise', '/api/ai/exercise-pedagogy'])
    expect(result.pedagogyReview?.rubric).toBe('b2-grammar-v1')
  })

  it('rejects a B1 review record presented as final B2 evidence', async () => {
    const questions = reviewQuestions(), data = { title: '传输测试', instructions: '按题作答', questions }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ model: 'gpt-6-astra', data })).mockResolvedValueOnce(jsonResponse({ model: 'deepseek-v4-pro', localReplacementsRetained: 0, recovery: { repairAttempts: 0, repairedQuestionCount: 0, localReplacementRequired: 0 }, data: { ...data, pedagogyReview: reviewFixture(questions) } })))
    const context = { scope: 'unit' as const, durationMinutes: 25, targetQuestionCount: 3, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '本课', contextHash: 'b2' }
    await expect(api.generateExercise(studyUnitById('grammar-week-37')!, '', context)).rejects.toThrow('教学审核记录')
  })

  it('uses the saved Codex effort for writing, dictation, vocabulary and reading actions', async () => {
    await db.preferences.put({ id: 'primary', aiModel: 'deepseek-v4-flash', aiReasoningEffort: 'high', updatedAt: new Date().toISOString() })
    const fetchMock = vi.fn<(_url: RequestInfo | URL, _init?: RequestInit) => Promise<Response>>(() => Promise.resolve(jsonResponse({ error: 'captured only' }, 503)))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.writingFeedback({ body: 'Mon texte.' }, 'old-model')).rejects.toThrow('captured only')
    await expect(api.dictationAnalysis({ learnerText: 'Bonjour.' })).rejects.toThrow('captured only')
    await expect(api.vocabularySuggestion({ term: 'livre', context: 'Je lis.', source: 'cours' })).rejects.toThrow('captured only')
    await expect(api.readingTutor('codex', { selection: 'Je lis.', context: '', question: '解释' })).rejects.toThrow('captured only')
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/ai/writing', '/api/ai/dictation', '/api/ai/vocabulary', '/api/ai/reading'])
    for (const [, init] of fetchMock.mock.calls) expect(JSON.parse(requestBody(init))).toMatchObject({ model: 'gpt-6-astra', reasoningEffort: 'high' })
  })
  it('sends the current authored lesson with a unit exercise, keeping the selected short text separate', async () => {
    const lessonUnit = studyUnitById('grammar-week-21')!
    const lesson = lessonContentFor(lessonUnit.id)!
    const fetchMock = vi.fn<(_url: RequestInfo | URL, _init?: RequestInit) => Promise<Response>>(() => Promise.resolve(jsonResponse({ error: 'stop after request capture' }, 503)))
    vi.stubGlobal('fetch', fetchMock)
    const context = { scope: 'unit' as const, durationMinutes: 25, targetQuestionCount: 25, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '本课', contextHash: 'lesson-context' }
    await expect(api.generateExercise(lessonUnit, '  Mon texte choisi.  ', context, 'saved-model')).rejects.toThrow('stop after request capture')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const request = JSON.parse(requestBody(fetchMock.mock.calls[0][1])) as CapturedExerciseRequest
    expect(request.model).toBe('gpt-6-astra')
    expect(request.reasoningEffort).toBe('low')
    expect(request.input.sourceText).toBe('Mon texte choisi.')
    expect(request.input.lessonContext).toEqual({
      unitId: lesson.unitId, title: lesson.title, attribution: lesson.attribution,
      observation: lesson.observation, sentences: lesson.sentences, explanations: lesson.explanations,
    })
    expect(request.input.lessonContext?.explanations[0].commonMistake).toContain('同一个等待动作可以因叙述视角不同而改变时态')
    expect(request.input.lessonContext).not.toHaveProperty('activities')
    expect(request.input.lessonContext).not.toHaveProperty('transfer')
    expect(request.input.learnerContext).toEqual(context)
  })

  it.each(['level', 'non-grammar', 'unavailable'])('does not attach a course lesson for %s practice', async (mode) => {
    const lessonUnit = { ...studyUnitById('grammar-week-21')! }
    if (mode === 'non-grammar') lessonUnit.kind = 'article'
    if (mode === 'unavailable') lessonUnit.id = 'no-authored-lesson'
    const fetchMock = vi.fn<(_url: RequestInfo | URL, _init?: RequestInit) => Promise<Response>>(() => Promise.resolve(jsonResponse({ error: 'stop after request capture' }, 503)))
    vi.stubGlobal('fetch', fetchMock)
    const context = { scope: mode === 'level' ? 'level' as const : 'unit' as const, durationMinutes: 25, targetQuestionCount: 25, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '范围检查', contextHash: 'no-lesson-context' }
    await expect(api.generateExercise(lessonUnit, 'Mon texte choisi.', context)).rejects.toThrow('stop after request capture')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const request = JSON.parse(requestBody(fetchMock.mock.calls[0][1])) as CapturedExerciseRequest
    expect(request.input).not.toHaveProperty('lessonContext')
    expect(request.input.sourceText).toBe('Mon texte choisi.')
    if (mode === 'level') expect(request.input.concepts).toEqual([])
  })

  it('sends every local-service request with the expected method and payload', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      void init
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === '/api/ai/status') {
        return Promise.resolve(jsonResponse({ configured: true, reachable: true, source: 'keychain', models: ['deepseek-v4-flash'] }))
      }
      if (url === '/api/listening/feed') return Promise.resolve(jsonResponse({ episodes: [] }))
      if (url === '/api/listening/daily?date=2026-07-19') return Promise.resolve(jsonResponse({ date: '2026-07-19', episode: {}, source: {}, selection: {} }))
      if (url === '/api/listening/edito/feed') return Promise.resolve(jsonResponse({ available: true, documents: {}, collections: [] }))
      if (url === '/api/listening/transcript') return Promise.resolve(jsonResponse({ transcript: 'Bonjour.', source: 'RFI' }))
      if (url === '/api/listening/edito/transcript') return Promise.resolve(jsonResponse({ transcript: 'Salut.', source: 'Édito', title: 'Piste', page: 13 }))
      if (url === '/api/transcription/status') return Promise.resolve(jsonResponse({
        engine: { available: true, packageVersion: '0.1.3', backend: 'metal', device: 'Apple GPU', backends: [] },
        audioDecoder: { available: true, kind: 'afconvert', version: 'macOS' }, modelDirectory: '/models', models: [], download: null,
        knownLimitation: 'segment timestamps',
      }))
      if (url === '/api/transcription/models/download') return Promise.resolve(jsonResponse({
        download: { modelId: 'whisper-large-v3-turbo-q5', state: init?.method === 'DELETE' ? 'cancelling' : 'downloading', receivedBytes: 0, totalBytes: 1, startedAt: '2026-07-19T00:00:00.000Z' },
      }))
      if (url === '/api/transcription/edito') return Promise.resolve(jsonResponse({
        text: 'Bonjour.', language: 'fr', segments: [], truncated: false, modelId: 'whisper-large-v3-turbo-q5',
        modelLabel: 'Whisper Base', modelVariant: 'base', backend: 'metal', device: 'Apple GPU',
        engineVersion: '0.1.3', audioSeconds: 1, inferenceMs: 100, createdAt: '2026-07-19T00:00:00.000Z', source: 'local-machine-draft',
      }))
      if (url === '/api/library/article') return Promise.resolve(jsonResponse({ title: 'Cours', byline: 'Auteur', text: 'Texte', url: 'https://example.test' }))
      if (url === '/api/ai/writing' || url === '/api/ai/dictation') return Promise.resolve(jsonResponse({ model: 'deepseek-v4-flash', data: { summary: '完成' } }))
      if (url === '/api/ai/key') return Promise.resolve(jsonResponse(url))
      throw new Error(`unexpected request: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(api.aiStatus()).resolves.toMatchObject({ configured: true, source: 'keychain' })
    await api.saveAIKey('secret-from-test')
    await api.deleteAIKey()
    await api.writingFeedback({ body: 'Bonjour' }, 'deepseek-v4-flash')
    await api.dictationAnalysis({ learnerText: 'Bonjour' }, 'deepseek-v4-pro')
    await expect(api.listeningFeed()).resolves.toEqual({ episodes: [] })
    await expect(api.dailyListening('2026-07-19')).resolves.toMatchObject({ date: '2026-07-19' })
    await expect(api.editoListeningFeed()).resolves.toMatchObject({ available: true, collections: [] })
    await expect(api.transcript('https://rfi.test/episode')).resolves.toMatchObject({ transcript: 'Bonjour.' })
    await expect(api.editoTranscript(1)).resolves.toMatchObject({ transcript: 'Salut.', page: 13 })
    await expect(api.transcriptionStatus()).resolves.toMatchObject({ engine: { backend: 'metal' } })
    await api.downloadTranscriptionModel('whisper-large-v3-turbo-q5')
    await api.cancelTranscriptionDownload()
    await expect(api.transcribeEdito('workbook', 1, 'whisper-large-v3-turbo-q5')).resolves.toMatchObject({ text: 'Bonjour.', source: 'local-machine-draft' })
    await expect(api.publicArticle('https://pressbooks.test/chapter')).resolves.toMatchObject({ title: 'Cours' })

    expect(fetchMock).toHaveBeenCalledTimes(15)
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'PUT', body: JSON.stringify({ key: 'secret-from-test' }) })
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: 'DELETE' })
    expect(JSON.parse(requestBody(fetchMock.mock.calls[3][1])) as unknown).toEqual({ model: 'gpt-6-astra', reasoningEffort: 'low', input: { body: 'Bonjour' } })
    expect(JSON.parse(requestBody(fetchMock.mock.calls[8][1])) as unknown).toEqual({ url: 'https://rfi.test/episode' })
    expect(JSON.parse(requestBody(fetchMock.mock.calls[9][1])) as unknown).toEqual({ trackNumber: 1 })
    expect(JSON.parse(requestBody(fetchMock.mock.calls[11][1])) as unknown).toEqual({ modelId: 'whisper-large-v3-turbo-q5' })
    expect(fetchMock.mock.calls[12][1]).toMatchObject({ method: 'DELETE' })
    expect(JSON.parse(requestBody(fetchMock.mock.calls[13][1])) as unknown).toEqual({ collection: 'workbook', trackNumber: 1, modelId: 'whisper-large-v3-turbo-q5' })
    expect(fetchMock.mock.calls.every((call) => new Headers(call[1]?.headers).get('Content-Type') === 'application/json')).toBe(true)
  })

  it('uploads a selected GGUF as raw bytes with an explicit model identity', async () => {
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => {
      void _input
      void _init
      return Promise.resolve(jsonResponse({
        modelId: 'whisper-large-v3-turbo-q5', installed: true, installedBytes: 1_000_100,
      }, 201))
    })
    vi.stubGlobal('fetch', fetchMock)
    const file = new File([new Uint8Array([71, 71, 85, 70])], 'whisper-base.gguf')

    await expect(api.importTranscriptionModel('whisper-large-v3-turbo-q5', file)).resolves.toMatchObject({ installed: true })

    const init = fetchMock.mock.calls[0][1] as RequestInit
    const headers = new Headers(init.headers)
    expect(init).toMatchObject({ method: 'POST', body: file })
    expect(headers.get('Content-Type')).toBe('application/octet-stream')
    expect(headers.get('X-Parcours-Model-Id')).toBe('whisper-large-v3-turbo-q5')
  })

  it('validates generated exercises, applies schema defaults, and limits source length', async () => {
    const learnerContext = { durationMinutes: 8, targetQuestionCount: 3, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '建立基线', contextHash: 'ctx' }
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => {
      void _input
      void _init
      return Promise.resolve(jsonResponse({
      model: 'deepseek-v4-flash',
      reviewModel: 'deepseek-v4-pro',
      data: {
        title: '冠词练习',
        instructions: '逐题完成。',
        questions: [
          { id: 'q1', type: 'multiple-choice', prompt: 'Je vois ___ film.', options: ['un', 'une', 'des', 'du'], answer: 'un', explanation: 'film 是阳性单数。', conceptKey: 'articles', fingerprint: 'q-1', difficulty: 1, qualityStatus: 'validated' },
          { id: 'q2', type: 'fill-blank', prompt: 'Nous ___ étudiants.', answer: 'sommes', explanation: 'être 的 nous 变位。', conceptKey: 'etre', fingerprint: 'q-2', difficulty: 2, qualityStatus: 'validated' },
          { id: 'q3', type: 'rewrite', prompt: '改为否定：Il parle.', answer: 'Il ne parle pas.', acceptableAnswers: ['Il ne parle pas'], explanation: 'ne…pas 包围变位动词。', conceptKey: 'negation', fingerprint: 'q-3', difficulty: 3, qualityStatus: 'validated' },
        ],
      },
      }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const sourceText = `  ${'a'.repeat(17_000)}  `
    const exercise = await api.generateExercise(unit, sourceText, learnerContext, 'deepseek-v4-flash')

    expect(exercise).toMatchObject({ model: 'deepseek-v4-flash', reviewModel: 'deepseek-v4-pro', title: '冠词练习' })
    expect(exercise.questions[1].options).toEqual([])
    expect(exercise.questions[1].acceptableAnswers).toEqual([])
    const request = JSON.parse(requestBody(fetchMock.mock.calls[0][1])) as {
      model: string
      input: { title: string; level: string; kind: string; concepts: string[]; sourceText: string; learnerContext: unknown }
    }
    expect(request.model).toBe('gpt-6-astra')
    expect(request.input).toMatchObject({ title: unit.title, level: 'A1', kind: 'grammar', concepts: unit.concepts })
    expect(request.input.sourceText).toHaveLength(16_000)
    expect(request.input.learnerContext).toEqual(learnerContext)
  })

  it('keeps accepted DeepSeek questions and replaces only rejected conflict slots locally', async () => {
    const learnerContext = { scope: 'level' as const, durationMinutes: 25, targetQuestionCount: 3, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], learnerLevel: 'A1' as const, generationReason: '建立基线', contextHash: 'hybrid-api' }
    const acceptedChoice = { id: 'q1', type: 'multiple-choice', prompt: 'Lina ___ étudiante.', options: ['est', 'suis', 'es', 'sommes'], answer: 'est', acceptableAnswers: [], explanation: '主语 Lina 使用 est。', conceptKey: 'etre', fingerprint: 'ai-q1', difficulty: 1, qualityStatus: 'validated', qualityIssues: [] }
    const acceptedFill = { id: 'q2', type: 'fill-blank', prompt: 'Nous ___ à Nantes.（habiter）', options: [], answer: 'habitons', acceptableAnswers: [], explanation: 'nous 的词尾是 -ons。', conceptKey: 'present', fingerprint: 'ai-q2', difficulty: 2, qualityStatus: 'validated', qualityIssues: [] }
    const rejectedRewrite = { id: 'q3', type: 'rewrite', prompt: '改为否定句：Paul parle vite.', options: [], answer: 'Paul ne parle pas vite.', acceptableAnswers: [], explanation: 'ne…pas 包围 parle。', conceptKey: 'negation', fingerprint: 'ai-q3', difficulty: 1, qualityStatus: 'rejected', qualityIssues: ['难度覆盖不足'], replacementType: 'rewrite', replacementDifficulty: 2 }
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse({
      model: 'deepseek-v4-flash',
      reviewModel: 'deepseek-v4-pro',
      recovery: { repairAttempts: 3, repairedQuestionCount: 1, localReplacementRequired: 1 },
      data: { title: '混合练习', instructions: '逐题作答。', questions: [acceptedChoice, acceptedFill, rejectedRewrite] },
    }))))

    const exercise = await api.generateExercise(unit, '', learnerContext, 'deepseek-v4-flash')

    expect(exercise.questions[0]).toMatchObject({ id: 'q1', prompt: acceptedChoice.prompt })
    expect(exercise.questions[1]).toMatchObject({ id: 'q2', prompt: acceptedFill.prompt })
    expect(exercise.questions[2]).toMatchObject({ type: 'rewrite', difficulty: 2, qualityStatus: 'validated' })
    expect(exercise.questions[2].id).toMatch(/^local-replacement-3-/)
    expect(exercise).toMatchObject({ aiRepairAttempts: 3, aiRepairedQuestionCount: 1, localReplacementCount: 1 })
    expect(exercise.instructions).toMatch(/1 道冲突题.*本地题库定向替换/)
  })

  it('does not return a shortened or out-of-lesson group when W21 needs nine unavailable local replacements', async () => {
    const { STUDY_UNITS } = await import('@/legacy/studyCatalog')
    const lesson = STUDY_UNITS.find((item) => item.id === 'grammar-week-21')!
    const context = { scope: 'unit' as const, durationMinutes: 25, targetQuestionCount: 25, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: 'PC / imparfait', contextHash: 'w21-shortfall-api' }
    const questions = Array.from({ length: 25 }, (_, index) => ({
      id: `generated-${index}`, type: index < 17 ? 'fill-blank' : 'rewrite',
      prompt: `用未完成过去时填空 ${index + 1}：Nous ___ ensemble.（travailler）`, options: [], answer: 'travaillions', acceptableAnswers: [],
      explanation: '过去的习惯。', conceptKey: 'imparfait', fingerprint: `generated-fingerprint-${index}`, difficulty: 3,
      qualityStatus: index < 16 ? 'validated' : 'rejected',
    }))
    const fetchMock = vi.fn<(_url: RequestInfo | URL, _init?: RequestInit) => Promise<Response>>(() => Promise.resolve(jsonResponse({ model: 'deepseek-v4-flash', data: { title: lesson.title, instructions: '叙事时态练习。', questions } })))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.generateExercise(lesson, '', context, 'deepseek-v4-flash')).rejects.toThrow(/本课目标范围.*完整的 25 题/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const request = JSON.parse(requestBody(fetchMock.mock.calls[0][1])) as { input: { learnerContext: unknown } }
    expect(request.input.learnerContext).toMatchObject({ scope: 'unit', targetQuestionCount: 25 })
  })

  it('surfaces server errors and distinguishes an unavailable local service', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse({ error: '模型暂时不可用' }, 503))))
    await expect(api.aiStatus()).rejects.toThrow('模型暂时不可用')

    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('not json', { status: 502 }))))
    await expect(api.aiStatus()).rejects.toThrow('请求失败（502）')

    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('connection refused'))))
    await expect(api.aiStatus()).rejects.toThrow('Parcours 本地服务未启动')
  })

  it.each([undefined, 'reviewing'])('decodes streamed progress with optional stage %s across UTF-8 chunks', async (stage) => {
    const { selectLocalPracticeQuestions } = await import('@/lib/localPractice')
    const context = { scope: 'level' as const, durationMinutes: 25, targetQuestionCount: 25, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '综合', contextHash: 'streamed' }
    const data = { title: '综合复习', instructions: '逐题作答。', questions: selectLocalPracticeQuestions(unit, context) }
    const progress = { completedQuestions: 0, totalQuestions: 25, batchIndex: 1, batchCount: 1, ...(stage ? { stage } : {}) }
    const bytes = new TextEncoder().encode(JSON.stringify({ type: 'progress', progress }) + '\n' + JSON.stringify({ type: 'result', result: { model: 'deepseek-v4-flash', data } }) + '\n')
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7))
      controller.close()
    } })
    const fetchMock = vi.fn(() => Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } })))
    vi.stubGlobal('fetch', fetchMock)
    const onProgress = vi.fn()
    const result = await api.generateExercise(unit, '', context, 'deepseek-v4-flash', { onProgress })
    expect(result.questions).toHaveLength(25)
    expect(onProgress).toHaveBeenCalledWith(progress)
  })

  it('rejects truncated streams and exact-count mismatches without reducing the requested size', async () => {
    const context = { durationMinutes: 25, targetQuestionCount: 25, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '综合', contextHash: 'truncated' }
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ type: 'progress', progress: { completedQuestions: 0 } }) + '\n', { headers: { 'Content-Type': 'application/x-ndjson' } }))))
    await expect(api.generateExercise(unit, '', context)).rejects.toThrow('完整题组返回前结束')
    const { selectLocalPracticeQuestions } = await import('@/lib/localPractice')
    const questions = selectLocalPracticeQuestions(unit, { ...context, targetQuestionCount: 6 })
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse({ model: 'deepseek-v4-flash', data: { title: '未完整', instructions: '测试', questions } }))))
    await expect(api.generateExercise(unit, '', context)).rejects.toThrow('需要完整的 25 题，本次返回 6 题')
  })

  it('forwards AbortSignal to the active fetch and preserves cancellation', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('取消', 'AbortError')))
      controller.abort()
    }))
    vi.stubGlobal('fetch', fetchMock)
    const context = { durationMinutes: 75, targetQuestionCount: 75, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '综合', contextHash: 'cancel' }
    await expect(api.generateExercise(unit, '', context, undefined, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true)
  })

  it('rejects malformed exercise output before it reaches the practice page', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse({
      model: 'deepseek-v4-flash',
      data: { title: '坏数据', instructions: '测试', questions: [] },
    }))))
    const learnerContext = { durationMinutes: 8, targetQuestionCount: 6, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '建立基线', contextHash: 'ctx' }
    await expect(api.generateExercise(unit, '', learnerContext)).rejects.toThrow()
  })
})

describe('library response contracts', () => {
  const emptyCatalog = { configured: false, items: [], magazines: [], counts: { personalDocuments: 0, magazines: 0 } }

  it('accepts a valid unconfigured catalog without inventing missing resources', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(emptyCatalog)))
    await expect(api.privateLibrary()).resolves.toEqual(emptyCatalog)
  })

  it.each([
    null,
    {},
    { ...emptyCatalog, items: undefined },
    { ...emptyCatalog, items: [null] },
    { ...emptyCatalog, items: [{ id: 'drive-a1-notes', tags: null }] },
    { ...emptyCatalog, magazines: [{}] },
    { ...emptyCatalog, counts: { personalDocuments: '0', magazines: 0 } },
  ])('rejects malformed catalog payload %# before it reaches a page', async (payload) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(payload)))
    await expect(api.privateLibrary()).rejects.toThrow('本机资料目录格式异常')
  })

  it('rejects a Vite HTML fallback returned with HTTP 200 instead of treating it as an empty catalog', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<!doctype html><html><div id="root"></div></html>', { status: 200, headers: { 'Content-Type': 'text/html' } })))
    await expect(api.privateLibrary()).rejects.toThrow('无法读取的 JSON 数据')
  })

  it('preserves service-unavailable and network errors for a local recovery message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: '资料服务暂不可用' }, 503)))
    await expect(api.privateLibrary()).rejects.toThrow('资料服务暂不可用')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(api.privateLibrary()).rejects.toThrow('Parcours 本地服务未启动')
  })

  it('rejects a successful article response without text before UnitPage can render it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ title: 'Incomplete', byline: '', url: 'https://example.test' })))
    await expect(api.publicArticle('https://example.test')).rejects.toThrow('公开正文格式异常')
  })
})

describe('final-candidate pedagogy review', () => {
  const lesson: StudyUnit = { ...unit, id: 'grammar-week-21', title: '过去时叙事', level: 'B1', concepts: ['复合过去时', '未完成过去时', '叙事视角'], weekIds: [21] }
  const context = { scope: 'unit' as const, durationMinutes: 25, targetQuestionCount: 3, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], generationReason: '课内', contextHash: 'pedagogy' }
  const first = (questions = reviewQuestions()) => ({ model: 'deepseek-v4-flash', pedagogyReviewRequired: true, draftRepairedQuestionIds: questions.slice(0, 2).map((q) => q.id), recovery: { repairAttempts: 1, repairedQuestionCount: 2 }, data: { title: '过去时', instructions: '按语境作答。', questions } })
  const final = (questions = reviewQuestions()) => ({ model: 'deepseek-v4-pro', localReplacementsRetained: 0, recovery: { repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 }, data: { title: '过去时', instructions: '按语境作答。', questions, pedagogyReview: reviewFixture(questions) } })

  it.each([25, 50, 75])('reviews all %i final batch IDs with one signal and preserves full audit metadata', async (count) => {
    const questions = reviewQuestions(count)
    const fetchMock = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => {
      void _url
      void _init
      return Promise.resolve(jsonResponse(fetchMock.mock.calls.length === 1 ? first(questions) : final(questions)))
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await api.generateExercise(lesson, 'Texte original', { ...context, targetQuestionCount: count }, 'chosen-model')
    expect(result).toMatchObject({ model: 'deepseek-v4-flash', reviewModel: 'deepseek-v4-pro', aiRepairAttempts: 2, aiRepairedQuestionCount: 2, localReplacementCount: 0 })
    expect(result.pedagogyReview).toEqual(final(questions).data.pedagogyReview)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const generation = JSON.parse(requestBody(fetchMock.mock.calls[0][1])) as { input: unknown }
    const review: unknown = JSON.parse(requestBody(fetchMock.mock.calls[1][1]))
    expect(fetchMock.mock.calls[1][0]).toBe('/api/ai/exercise-pedagogy')
    expect(review).toEqual({ model: 'gpt-6-astra', reasoningEffort: 'low', input: { unit: generation.input, exercise: first(questions).data, localReplacementIds: [] } })
    expect(fetchMock.mock.calls[1][1]?.signal).toBe(fetchMock.mock.calls[0][1]?.signal)
  })

  it('keeps the same effort and lesson snapshot through generation and final review', async () => {
    await db.preferences.put({ id: 'primary', aiReasoningEffort: 'high', updatedAt: new Date().toISOString() })
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
      void _url; void _init
      if (fetchMock.mock.calls.length === 1) {
        await db.preferences.update('primary', { aiReasoningEffort: 'low' })
        return jsonResponse(first())
      }
      return jsonResponse(final())
    })
    vi.stubGlobal('fetch', fetchMock)
    await api.generateExercise(lesson, '', context)
    const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(requestBody(init)) as CapturedExerciseRequest)
    expect(requests).toHaveLength(2)
    expect(requests.every((request) => request.model === 'gpt-6-astra' && request.reasoningEffort === 'high')).toBe(true)
    expect(requests[1].input.unit?.lessonContext).toEqual(requests[0].input.lessonContext)
    expect(requests[0].input.lessonContext?.title).toBe('让背景承托事件')
  })

  it('counts a question repaired in both stages once, even if multiple repair attempts occurred', async () => {
    const initial = first()
    initial.draftRepairedQuestionIds = [initial.data.questions[0].id]
    initial.recovery.repairedQuestionCount = 1
    const response = final()
    response.data.pedagogyReview.items[0].origin = 'repaired'
    response.data.pedagogyReview.items[0].repairCount = 2
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(initial)).mockResolvedValueOnce(jsonResponse(response)))
    const result = await api.generateExercise(lesson, '', context)
    expect(result.aiRepairedQuestionCount).toBe(1)
    expect(result.aiRepairAttempts).toBe(2)
  })

  it('treats a missing draft repair ID list conservatively instead of inventing identities from the old count', async () => {
    const initial: Record<string, unknown> = first()
    delete initial.draftRepairedQuestionIds
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(initial)).mockResolvedValueOnce(jsonResponse(final())))
    expect((await api.generateExercise(lesson, '', context)).aiRepairedQuestionCount).toBe(0)
  })

  it.each([{ ids: ['unknown'] }, { ids: ['b1-q1', 'b1-q1'] }, { ids: [23] }, { ids: null }])('rejects invalid draft repaired ID evidence before requesting final review: $ids', async ({ ids }) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ...first(), draftRepairedQuestionIds: ids }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.generateExercise(lesson, '', context)).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])('sends actual local replacement and counts it only if retained (repaired=%s)', async (repaired) => {
    const questions = reviewQuestions()
    questions[1] = { ...questions[1], type: 'multiple-choice', options: ['dînions', 'avons dîné', 'dîne', 'dîner'], qualityStatus: 'rejected', qualityIssues: ['冲突'], replacementType: 'multiple-choice', replacementDifficulty: 3 }
    const fetchMock = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (fetchMock.mock.calls.length === 1) return Promise.resolve(jsonResponse(first(questions)))
      const payload = JSON.parse(requestBody(init)) as { input: { exercise: { questions: ExerciseQuestion[] }; localReplacementIds: string[] } }
      const actual = payload.input.exercise.questions
      const ids = payload.input.localReplacementIds
      expect(ids).toHaveLength(1)
      expect(ids[0]).not.toBe(questions[1].id)
      expect(actual[1]).toMatchObject({ id: ids[0], type: 'multiple-choice', difficulty: 3, qualityStatus: 'validated' })
      const response = final(actual)
      response.data.pedagogyReview = reviewFixture(actual, ids)
      response.localReplacementsRetained = repaired ? 0 : 1
      if (repaired) {
        response.data.pedagogyReview.items[1].origin = 'repaired'
        response.data.pedagogyReview.items[1].repairCount = 1
      }
      return Promise.resolve(jsonResponse(response))
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await api.generateExercise(lesson, '', context)
    expect(result.localReplacementCount).toBe(repaired ? 0 : 1)
    expect(result.aiRepairedQuestionCount).toBe(repaired ? 2 : 1)
    expect(result.instructions.includes('1 道保留本地题库来源')).toBe(!repaired)
  })

  it.each(['missing', 'duplicate', 'slot', 'changed-slot', 'hash', 'reference', 'verdict', 'retained', 'rejected', 'model'] as const)('rejects invalid final audit binding: %s', async (fault) => {
    const response = final()
    const item = response.data.pedagogyReview.items[0]
    if (fault === 'missing') response.data.pedagogyReview.items.pop()
    if (fault === 'duplicate') response.data.pedagogyReview.items[1] = structuredClone(item)
    if (fault === 'slot') item.slot.requiredDifficulty = 4
    if (fault === 'changed-slot') { item.slot.requiredDifficulty = 4; item.audit.demand.assessedBand = 4; response.data.questions[0].difficulty = 4 }
    if (fault === 'hash') item.audit.candidateHash = 'invalid'
    if (fault === 'reference') item.audit.perspective.cueSpans[0].quote = 'absent'
    if (fault === 'verdict') Object.assign(item.audit, { verdict: 'uncertain' })
    if (fault === 'retained') response.localReplacementsRetained = 1
    if (fault === 'rejected') response.data.questions[0].qualityStatus = 'rejected'
    if (fault === 'model') response.data.pedagogyReview.model = 'other-model'
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(first())).mockResolvedValueOnce(jsonResponse(response))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.generateExercise(lesson, '', context)).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each(['aspect-relation', 'verb-form-production'] as const)('checks the actual MC response operation: %s', async (operation) => {
    const questions = reviewQuestions()
    questions[0] = { ...questions[0], type: 'multiple-choice', options: ['dînions', 'avons dîné', 'dînons', 'dînerons'] }
    const response = final(questions)
    response.data.pedagogyReview.items[0].audit.demand.operations[0].kind = operation
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(first(questions))).mockResolvedValueOnce(jsonResponse(response))
    vi.stubGlobal('fetch', fetchMock)
    if (operation === 'verb-form-production') await expect(api.generateExercise(lesson, '', context)).rejects.toThrow(/教学审核记录/)
    else await expect(api.generateExercise(lesson, '', context)).resolves.toMatchObject({ questions })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('accepts the final streamed result only after all review progress and preserves answer units', async () => {
    const questions = reviewQuestions()
    questions[0].answerUnit = 'fragment'
    const progress = { stage: 'rechecking', completedQuestions: 3, totalQuestions: 3, batchIndex: 1, batchCount: 1, reviewedQuestions: 3, reviewTotal: 3 }
    const body = JSON.stringify({ type: 'progress', progress }) + '\n' + JSON.stringify({ type: 'result', result: final(questions) }) + '\n'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(first(questions))).mockResolvedValueOnce(new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })))
    const onProgress = vi.fn()
    const result = await api.generateExercise(lesson, '', context, undefined, { onProgress })
    expect(result.questions[0].answerUnit).toBe('fragment')
    expect(result.pedagogyReview?.items).toHaveLength(3)
    expect(onProgress).toHaveBeenCalledWith(progress)
  })

  it('cancels a waiting final stream reader instead of waiting indefinitely for the next chunk', async () => {
    const controller = new AbortController()
    const streamCancelled = vi.fn()
    const stream = new ReadableStream<Uint8Array>({ cancel: streamCancelled })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(first())).mockResolvedValueOnce(new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } })))
    const pending = expect(api.generateExercise(lesson, '', context, undefined, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(stream.locked).toBe(true))
    controller.abort()
    await pending
    expect(streamCancelled).toHaveBeenCalledTimes(1)
    expect(stream.locked).toBe(false)
  })

  it('forwards second-stage rechecking progress and rejects an incomplete final stream', async () => {
    const progress = { stage: 'rechecking', completedQuestions: 3, totalQuestions: 3, batchIndex: 1, batchCount: 1, reviewedQuestions: 2, reviewTotal: 3, reviewBatchIndex: 1, reviewBatchCount: 1, repairQuestions: 1 }
    const stream = () => new Response(JSON.stringify({ type: 'progress', progress }) + '\n', { headers: { 'Content-Type': 'application/x-ndjson' } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(first())).mockResolvedValueOnce(stream()))
    const onProgress = vi.fn()
    await expect(api.generateExercise(lesson, '', context, undefined, { onProgress })).rejects.toThrow('完整题组返回前结束')
    expect(onProgress).toHaveBeenCalledWith(progress)
  })

  it('propagates cancellation in the final stage without returning the generated draft', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (fetchMock.mock.calls.length === 1) return Promise.resolve(jsonResponse(first()))
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error), { once: true })
        controller.abort()
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.generateExercise(lesson, '', context, undefined, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([25, 50, 75])('gives the %i-question draft and final review separate bounded budgets', async (count) => {
    vi.useFakeTimers()
    vi.spyOn(db.preferences, 'get').mockResolvedValue(undefined)
    const questions = reviewQuestions(count)
    const fetchMock = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => {
      void _url; void _init
      const isDraft = fetchMock.mock.calls.length === 1
      const result = isDraft ? first(questions) : final(questions)
      return new Promise<Response>((resolve) => setTimeout(() => resolve(jsonResponse(result)), isDraft ? 480_000 : 1_200_000))
    })
    vi.stubGlobal('fetch', fetchMock)
    const pending = expect(api.generateExercise(lesson, '', { ...context, targetQuestionCount: count })).resolves.toMatchObject({ questions })
    await vi.advanceTimersByTimeAsync(480_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_200_000)
    await pending
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends draft preparation at its own deadline without starting review', async () => {
    vi.useFakeTimers()
    vi.spyOn(db.preferences, 'get').mockResolvedValue(undefined)
    const fetchMock = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error), { once: true })
    }))
    vi.stubGlobal('fetch', fetchMock)
    const pending = expect(api.generateExercise(lesson, '', context)).rejects.toMatchObject({ name: 'TimeoutError', message: '初稿生成超时，未保存未完成题组，可以稍后重试。' })
    await vi.advanceTimersByTimeAsync(900_000)
    await pending
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never renews the review deadline for progress or repair events', async () => {
    vi.useFakeTimers()
    vi.spyOn(db.preferences, 'get').mockResolvedValue(undefined)
    let reviewStream: ReadableStreamDefaultController<Uint8Array>
    const cancelled = vi.fn()
    const stream = new ReadableStream<Uint8Array>({ start: (value) => { reviewStream = value }, cancel: cancelled })
    const fetchMock = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => {
      void _url; void _init
      if (fetchMock.mock.calls.length === 1) return new Promise<Response>((resolve) => setTimeout(() => resolve(jsonResponse(first())), 480_000))
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } }))
    })
    vi.stubGlobal('fetch', fetchMock)
    const onProgress = vi.fn()
    const pending = expect(api.generateExercise(lesson, '', context, undefined, { onProgress })).rejects.toMatchObject({ name: 'TimeoutError', message: '教学核对超时，未保存未完成题组，可以稍后重试。' })
    await vi.advanceTimersByTimeAsync(480_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_799_000)
    reviewStream!.enqueue(new TextEncoder().encode(JSON.stringify({ type: 'progress', progress: { stage: 'repairing', repairQuestions: 1 } }) + '\n'))
    await vi.advanceTimersByTimeAsync(0)
    expect(onProgress).toHaveBeenCalledWith({ stage: 'repairing', repairQuestions: 1 })
    await vi.advanceTimersByTimeAsync(1000)
    await pending
    expect(cancelled).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('honors cancellation at the draft handoff without starting review or leaving a timer', async () => {
    vi.useFakeTimers()
    vi.spyOn(db.preferences, 'get').mockResolvedValue(undefined)
    const controller = new AbortController()
    const response = jsonResponse(first())
    vi.spyOn(response, 'json').mockImplementation(() => {
      controller.abort()
      return Promise.resolve(first())
    })
    const fetchMock = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', fetchMock)
    const pending = expect(api.generateExercise(lesson, '', context, undefined, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(0)
    await pending
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
