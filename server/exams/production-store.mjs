import { randomUUID } from 'node:crypto'
import { createLearnStore } from '../learn.mjs'
import { generationServiceOf } from '../generationPreferences.mjs'
import { transcribeSpeech } from '../speaking.mjs'
import { ExamError, gradingItems } from './content.mjs'
import { runExamAI } from './ai.mjs'
import { saveExamRecording, recordingForTranscription } from './recording.mjs'
import { cleanLiveTurns, createLiveExaminerToken, LiveExaminerError, liveTranscriptText } from '../liveExaminer.mjs'
import { LIVE_EXAMINER_MODEL, oralExaminerServiceOf } from '../voicePreferences.mjs'

export function productionResult(history, activityId) {
  const local = history.filter((e) => e.activityId === activityId)
  return { estimate: local.findLast((e) => e.type === 'ai-estimated') ?? null,
    transcription: local.findLast((e) => e.type === 'oral-transcribed') ?? null,
    oralFeedback: local.findLast((e) => e.type === 'oral-feedback') ?? null }
}
export function confirmedCriteria(input, history, result) {
  if (input.estimateId === undefined && input.criterionPoints === undefined) return null
  const estimate = history.find((e) => e.type === 'ai-estimated' && e.activityId === result.started.activityId && e.estimateId === input.estimateId)
  const exercise = estimate?.exercises.find((e) => e.itemId === input.itemId)
  if (result.started.section !== 'pe' || !exercise || !Array.isArray(input.criterionPoints) || input.criterionPoints.length !== exercise.criteria.length) throw new ExamError('估分明细与练习不一致，请重新估分。')
  const criteria = exercise.criteria.map((c, i) => {
    const points = input.criterionPoints[i]
    if (!Number.isFinite(points) || points < 0 || points > c.maxPoints || !Number.isInteger(points * 2)) throw new ExamError('自评分须为 0 到满分之间的 0.5 分档位。')
    return { ...c, estimatedPoints: c.points, points }
  })
  return { criteria, estimateId: estimate.estimateId, points: criteria.reduce((n, c) => n + c.points, 0) }
}
export function createProductionActions({ directory, context, save, serial, base, recording, aiOptions = {}, transcribe = transcribeSpeech, liveToken = createLiveExaminerToken }) {
  async function submitted(id, code) {
    const ctx = await context(id)
    if (ctx.started.section !== code || !ctx.result.submitted) throw new ExamError('请先完成并交本项。')
    if (ctx.started.mockId && ctx.history.filter((e) => e.mockId === ctx.started.mockId && e.type === 'section-submitted').length !== 4) throw new ExamError('请完成四项后再使用 AI 或转写。', 409)
    return ctx
  }
  // The live examiner (server/liveExaminer.mjs) works inside the oral exam itself, for a practice or a mock alike.
  async function oralLive(id) {
    const ctx = await context(id)
    if (ctx.started.section !== 'po' || !ctx.history.some((e) => e.activityId === id && e.type === 'oral-exam-started')) throw new ExamError('请在口语考试段和考官对话。')
    return ctx
  }
  async function ai(input, code) {
    const ctx = await submitted(input?.activityId, code), section = ctx.manifest.sections[code]
    const transcript = ctx.history.findLast((e) => e.type === 'oral-transcribed' && e.activityId === input.activityId)
    if (code === 'po' && !transcript?.text.trim()) throw new ExamError('请先转写或输入发言内容并保存。')
    const items = gradingItems(ctx.manifest, code).map(({ itemId, exercise, points }) => ({ itemId, exercise, points }))
    const settings = await createLearnStore(directory).settings()
    // The first estimate is DeepSeek flash; a redo uses the service saved in 设置. A service named by the client is ignored.
    const redo = input.redo === true
    const output = await runExamAI({ kind: code === 'pe' ? 'writing' : 'oral', ...(redo ? { redo, provider: generationServiceOf(settings) } : {}), reasoningEffort: settings.reasoningEffort,
      examId: ctx.manifest.id, level: ctx.manifest.level, items, promptText: section.promptText, rubricText: section.rubricText,
      responses: code === 'pe' ? Object.fromEntries(ctx.result.items.map((i) => [i.itemId, i.response])) : transcript.text,
    }, { ...aiOptions, directory })
    return serial(async () => {
      await submitted(input.activityId, code) // Content changes during the request must not create a mismatched record.
      const { result, ...metadata } = output
      const event = { ...base(ctx.started), type: code === 'pe' ? 'ai-estimated' : 'oral-feedback', ...metadata,
        ...(code === 'pe' ? { estimateId: randomUUID(), exercises: result.exercises } : { feedback: result, transcriptAt: transcript.at, transcriptText: transcript.text }) }
      await save(event); return event
    })
  }
  return {
    writingEstimate: (input) => ai(input, 'pe'),
    oralFeedback: (input) => ai(input, 'po'),
    oralTranscribe: async (input) => {
      const ctx = await submitted(input?.activityId, 'po')
      const names = ctx.result.recordings
      if (!names.length) throw new ExamError('没有录音，可以直接输入发言内容。')
      const chunks = []
      try { for (const name of names) chunks.push(await transcribe(recordingForTranscription(await recording(name)), directory ? { settingsDirectory: directory } : {})) }
      catch (error) { throw new ExamError(error?.name === 'AbortError' ? '转写已取消，可以重试。' : error?.statusCode ? error.message : '转写失败，请检查「设置 › 语音与朗读」里的语音转写。', error?.statusCode ?? 502) }
      if (chunks.some((c) => c.truncated)) throw new ExamError('录音转写未完整完成，请分段录音后重试，或手动输入。', 502)
      const text = chunks.map((c) => c.text).join('\n\n')
      if (!text.trim() || text.length > 60000) throw new ExamError('没有识别到可用的发言内容，请手动输入或重试。', 502)
      return serial(async () => {
        await submitted(input.activityId, 'po')
        const event = { ...base(ctx.started), type: 'oral-transcribed', text, originalText: text, model: [...new Set(chunks.map((c) => c.modelId))].join(', '), edited: false, source: 'whisper', recordings: names }
        await save(event); return event
      })
    },
    oralTranscript: (input) => serial(async () => {
      const ctx = await submitted(input?.activityId, 'po')
      if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 60000) throw new ExamError('发言内容不能为空，最多 60000 字符。')
      const previous = ctx.history.findLast((e) => e.activityId === input.activityId && e.type === 'oral-transcribed')
      const originalText = previous?.originalText ?? null
      const event = { ...base(ctx.started), type: 'oral-transcribed', text: input.text, originalText, model: previous?.model ?? null,
        source: originalText === null ? 'manual' : previous?.source === 'live' ? 'live' : 'whisper', edited: originalText !== null && input.text !== originalText, recordings: previous?.recordings ?? [] }
      await save(event); return event
    }),
    // A single-use token for one connection to Google's Live API; the page never receives the key.
    // Nothing else is tried when it fails: the reason goes back as a fixed message.
    oralLiveToken: async (input) => {
      const ctx = await oralLive(input?.activityId)
      if (ctx.result.submitted) throw new ExamError('本项已交卷，不能再连接考官。', 409)
      const settings = await createLearnStore(directory).settings()
      if (oralExaminerServiceOf(settings) !== 'google') throw new ExamError('实时口语考官没有开启。请在「设置 › 语音与朗读」把口语考官改为 Google。', 409)
      try { return await liveToken({ level: ctx.manifest.level, ...(input.handle === undefined ? {} : { handle: input.handle }) }) }
      catch (error) { throw new ExamError(error instanceof LiveExaminerError ? error.message : '考官没有接通，请稍后重试。', error instanceof LiveExaminerError ? error.statusCode : 502) }
    },
    // Both sides of the live conversation, as Google transcribed them, become this oral's transcript.
    // Each conversation of the same oral is a part (a pause or a new start begins another); a part saved again replaces itself.
    oralLiveTranscript: (input) => serial(async () => {
      const ctx = await oralLive(input?.activityId), turns = cleanLiveTurns(input.turns)
      if (typeof input.partId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/u.test(input.partId) || !turns?.length) throw new ExamError('考官对话内容无效，没有保存。')
      const previous = ctx.history.findLast((e) => e.activityId === input.activityId && e.type === 'oral-transcribed')
      if (previous && (previous.source !== 'live' || previous.edited)) throw new ExamError('这次口语已有转写稿，考官对话没有覆盖它。', 409)
      const parts = [...(previous?.parts ?? []).filter((part) => part.id !== input.partId), { id: input.partId, text: liveTranscriptText(turns) }]
      const text = parts.map((part) => part.text).join('\n')
      if (text.length > 60000) throw new ExamError('考官对话过长，没有保存。', 413)
      const event = { ...base(ctx.started), type: 'oral-transcribed', text, originalText: text, model: LIVE_EXAMINER_MODEL, edited: false, source: 'live', recordings: [], parts }
      await save(event); return event
    }),
    oralExam: (input) => serial(async () => {
      const ctx = await context(input?.activityId)
      if (ctx.started.mockId || ctx.started.section !== 'po' || ctx.result.submitted) throw new ExamError('请在口语分项准备时进入考试。')
      const existing = ctx.history.find((e) => e.activityId === input.activityId && e.type === 'oral-exam-started')
      if (existing) return existing
      const event = { ...base(ctx.started), type: 'oral-exam-started', reason: 'manual' }; await save(event); return event
    }),
    practiceRecording: (id, bytes) => serial(async () => {
      const ctx = await context(id)
      if (ctx.started.mockId || ctx.started.section !== 'po' || !ctx.history.some((e) => e.activityId === id && e.type === 'oral-exam-started')) throw new ExamError('请在口语分项考试段录音。')
      const name = await saveExamRecording(directory, bytes)
      await save({ ...base(ctx.started), type: 'recording-saved', recording: name }); return { recording: name }
    }),
  }
}
