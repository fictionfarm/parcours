import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { learnDirectory } from '../learn.mjs'
import { contentDirectory } from '../contentStore.mjs'
import { noSymlinks } from '../textbooks/paths.mjs'
import { examManifest, gradingItems, canPractice, ExamError } from './content.mjs'
import { createProductionActions, confirmedCriteria, productionResult } from './production-store.mjs'
import { createMockActions } from './mock-store.mjs'
import { multiAnswer } from './prep-rules.mjs'

const ITEM = /^[a-z0-9][a-z0-9-]{1,40}$/u
const queues = new Map()
function serial(key, fn) {
  const next = (queues.get(key) ?? Promise.resolve()).then(fn), settled = next.catch(() => {})
  queues.set(key, settled)
  void settled.then(() => { if (queues.get(key) === settled) queues.delete(key) })
  return next
}
const text = (value, max = 80) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new ExamError('记录编号无效。')
  return value
}
export function gradeActivity(manifest, events, activityId) {
  const started = events.find((e) => e.type === 'section-started' && e.activityId === activityId)
  if (!started) throw new ExamError('练习尚未开始。', 404)
  if (started.manifestFingerprint !== manifest.fingerprint) throw new ExamError('样题内容已变更，旧记录保留，请重新开始练习。', 409)
  const submitted = events.find((e) => e.type === 'section-submitted' && e.activityId === activityId)
  if (!submitted) return { started, submitted: false, oralExamAt: events.find((e) => e.type === 'oral-exam-started' && e.activityId === activityId)?.at ?? null, recordings: events.filter((e) => e.type === 'recording-saved' && e.activityId === activityId).map((e) => e.recording) }
  const section = manifest.sections[started.section], self = new Map()
  for (const event of events) if (event.type === 'self-graded' && event.activityId === activityId) self.set(event.itemId, event)
  const items = gradingItems(manifest, started.section).map((item) => {
    const answer = submitted.answers[item.itemId] ?? '', correct = item.auto ? answer === item.answer : null
    const points = item.referenceOnly ? 0 : item.auto ? correct ? item.points : 0 : self.get(item.itemId)?.points ?? null
    return { ...item, response: answer, correct, awarded: points, criteria: self.get(item.itemId)?.criteria ?? null }
  })
  const automatic = items.filter((i) => i.auto).reduce((s, i) => s + i.awarded, 0), manual = items.filter((i) => !i.auto).reduce((s, i) => s + (i.awarded ?? 0), 0)
  return { ...productionResult(events, activityId), started, submitted: true, submittedAt: submitted.at, elapsedSeconds: submitted.elapsedSeconds, items, automatic, manual,
    score: automatic + manual, total: section.total, complete: items.every((i) => i.awarded !== null),
    reason: submitted.reason ?? 'manual', recordings: events.filter((e) => e.type === 'recording-saved' && e.activityId === activityId).map((e) => e.recording),
    transcriptPages: section.transcriptPages, answerPages: section.answerPages?.length ? section.answerPages : manifest.referencePages,
    ...(manifest.category === 'prep-book' ? { transcripts: section.transcripts ?? [] } : {}) }
}
export function createExamStore({ directory = learnDirectory(), content = contentDirectory(), now = () => new Date(), aiOptions, transcribe, liveToken } = {}) {
  const path = join(resolve(directory), 'exams.jsonl')
  async function events() {
    await noSymlinks(path, { missing: true })
    let raw
    try { raw = await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return []; throw error }
    return raw.split('\n').filter(Boolean).flatMap((line) => { try { const event = JSON.parse(line); return event && typeof event === 'object' && (typeof event.activityId === 'string' || typeof event.mockId === 'string') && ['section-started', 'section-submitted', 'self-graded', 'mock-started', 'draft-saved', 'paused', 'resumed', 'oral-exam-started', 'recording-saved', 'ai-estimated', 'oral-transcribed', 'oral-feedback'].includes(event.type) ? [event] : [] } catch { return [] } })
  }
  async function save(event) {
    await noSymlinks(path, { missing: true }); await mkdir(directory, { recursive: true })
    let prefix = ''
    try { const raw = await readFile(path, 'utf8'); if (raw && !raw.endsWith('\n')) prefix = '\n' } catch (e) { if (e.code !== 'ENOENT') throw e }
    await appendFile(path, `${prefix}${JSON.stringify(event)}\n`)
  }
  async function context(activityId) {
    text(activityId)
    const history = await events(), started = history.find((e) => e.type === 'section-started' && e.activityId === activityId)
    if (!started) throw new ExamError('练习尚未开始。', 404)
    const manifest = await examManifest(content, started.sourceRef.id)
    return { history, started, manifest, result: gradeActivity(manifest, history, activityId) }
  }
  const base = (started) => ({ at: now().toISOString(), activityId: started.activityId, sessionId: started.sessionId, sourceRef: started.sourceRef, section: started.section, ...(started.mockId ? { mockId: started.mockId } : {}) })
  const mock = createMockActions({ content, directory, now, events, save, serial: (fn) => serial(path, fn), gradeActivity })
  return {
    ...mock,
    ...createProductionActions({ directory, context, events, save, serial: (fn) => serial(path, fn), base, recording: mock.recording, aiOptions, transcribe, liveToken }),
    events,
    result: async (id) => {
      const ctx = await context(id)
      if (ctx.started.mockId && ctx.history.filter((e) => e.mockId === ctx.started.mockId && e.type === 'section-submitted').length !== 4) throw new ExamError('请完成四项后查看答案。', 409)
      return ctx.result
    },
    start: (input) => serial(path, async () => {
      text(input?.activityId); text(input.sessionId)
      if (typeof input.timed !== 'boolean' || !['co', 'ce', 'pe', 'po'].includes(input.section) || input.sourceRef?.kind !== 'exam') throw new ExamError('分项练习参数无效。')
      const manifest = await examManifest(content, input.sourceRef.id)
      if (!canPractice(manifest, input.section)) throw new ExamError('该项只能翻看，尚不能开始答题。')
      const history = await events(), existing = history.find((e) => e.activityId === input.activityId)
      if (existing) {
        if (existing.sourceRef.id !== manifest.id || existing.section !== input.section || existing.sessionId !== input.sessionId || existing.timed !== input.timed) throw new ExamError('练习编号已用于另一项。', 409)
        return gradeActivity(manifest, history, input.activityId)
      }
      const started = { type: 'section-started', at: now().toISOString(), sessionId: input.sessionId, sourceRef: manifest.sourceRef,
        activityId: input.activityId, section: input.section, timed: input.timed, manifestFingerprint: manifest.fingerprint }
      await save(started); return { started, submitted: false }
    }),
    submit: (input) => serial(path, async () => {
      const { history, started, manifest, result } = await context(input?.activityId)
      if (started.mockId) throw new ExamError('模拟考请从模拟考页面交卷。')
      if (result.submitted) return result // A lost HTTP reply cannot replace the first submission.
      if (!input.answers || typeof input.answers !== 'object' || Array.isArray(input.answers)) throw new ExamError('答题卡格式无效。')
      if (started.section === 'po' && !history.some((e) => e.type === 'oral-exam-started' && e.activityId === started.activityId)) throw new ExamError('请先进入口语考试。')
      const allowed = new Map(gradingItems(manifest, started.section).map((i) => [i.itemId, i])), answers = {}
      for (const [id, value] of Object.entries(input.answers)) {
        const item = allowed.get(id)
        const multiple = item?.type === 'multi' ? multiAnswer(value, item.options) : undefined
        if (!ITEM.test(id) || !item || typeof value !== 'string' || value.length > (started.section === 'pe' ? 30000 : 6000) || multiple === null || (item.type !== 'multi' && item.options.length && value && !item.options.includes(value) && !item.requiresJustification)) throw new ExamError('题号或作答无效。')
        answers[id] = multiple ?? value
      }
      // Duration is measured against the persisted start, not a browser score/timer.
      const elapsedSeconds = Math.max(0, Math.floor((now().getTime() - Date.parse(started.at)) / 1000))
      const event = { ...base(started), type: 'section-submitted', answers, elapsedSeconds, reason: 'manual' }
      await save(event); return gradeActivity(manifest, [...history, event], started.activityId)
    }),
    selfGrade: (input) => serial(path, async () => {
      const { history, started, manifest, result } = await context(input?.activityId)
      if (!result.submitted) throw new ExamError('请先交卷，再填写自评分。')
      if (started.mockId && history.filter((e) => e.mockId === started.mockId && e.type === 'section-submitted').length !== 4) throw new ExamError('请完成四项后再自评。')
      const details = confirmedCriteria(input, history, result)
      const points = details?.points ?? input.points
      const item = result.items.find((i) => i.itemId === input.itemId)
      if (!ITEM.test(input.itemId) || !item || item.auto || item.referenceOnly || !Number.isFinite(points) || points < 0 || points > item.points || !Number.isInteger(points * 2)) throw new ExamError('自评分须为 0 到满分之间的 0.5 分档位，自动题不能自评。')
      const event = { ...base(started), type: 'self-graded', itemId: item.itemId, points, ...(details ?? {}) }
      await save(event); return gradeActivity(manifest, [...history, event], started.activityId)
    }),
    summaries: async (manifests) => {
      const history = await events(), result = {}
      for (const manifest of manifests) {
        result[manifest.id] = {}
        for (const section of ['co', 'ce', 'pe', 'po']) {
          const starts = history.filter((e) => e.type === 'section-started' && !e.mockId && e.sourceRef?.id === manifest.id && e.section === section)
          const attempts = starts.filter((e) => e.manifestFingerprint === manifest.fingerprint).map((e) => gradeActivity(manifest, history, e.activityId))
          const finished = attempts.filter((a) => a.submitted), complete = finished.filter((a) => a.complete)
          const summary = (a) => a ? { activityId: a.started.activityId, score: a.score, total: a.total, complete: a.complete, at: a.submittedAt } : null
          const oldCount = starts.filter((e) => e.manifestFingerprint !== manifest.fingerprint).length
          result[manifest.id][section] = { last: summary(finished.at(-1)), best: summary(complete.reduce((best, a) => !best || a.score > best.score ? a : best, null)), active: attempts.findLast((a) => !a.submitted)?.started.activityId ?? null, changed: oldCount > 0, oldCount }
        }
      }
      return result
    },
  }
}
