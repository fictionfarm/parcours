import { saveExamRecording } from './recording.mjs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { safePath } from '../textbooks/paths.mjs'
import { examManifest, ExamError, gradingItems } from './content.mjs'
import { mockEligibility, mockDurations, SECTIONS, pauseStats, passResult } from './mock-rules.mjs'

const identifier = (s) => typeof s === 'string' && /^[a-zA-Z0-9-]{1,80}$/u.test(s)
export function createMockActions({ content, directory, now, events, save, serial, gradeActivity }) {
  const timestamp = () => now().toISOString()
  const base = (start) => ({ mockId: start.mockId, sourceRef: start.sourceRef, sessionId: start.sessionId, activityId: start.activityId, section: start.section })
  const entries = (history, id) => history.filter((e) => e.mockId === id)
  const startOf = (history, id) => history.find((e) => e.type === 'mock-started' && e.mockId === id)
  const activeOf = (history) => history.find((e) => e.type === 'section-started' && !history.some((s) => s.type === 'section-submitted' && s.activityId === e.activityId))
  async function context(id) {
    if (!identifier(id)) throw new ExamError('模拟考编号无效。')
    const history = entries(await events(), id), start = startOf(history, id)
    if (!start) throw new ExamError('模拟考尚未开始。', 404)
    const manifest = await examManifest(content, start.sourceRef.id)
    if (manifest.fingerprint !== start.manifestFingerprint) throw new ExamError('样题内容已变更，旧记录保留，请重新开始模拟考。', 409)
    return { history, start, manifest }
  }
  const elapsed = (history, active, time) => Math.max(0, (time - Date.parse(active.at) - pauseStats(history, active.mockId, time, active.section).milliseconds) / 1000)
  const limit = (start, code) => (code === 'po' ? start.durations.po.preparation + start.durations.po.exam : start.durations[code]) * 60
  const draft = (history, active) => history.findLast((e) => e.type === 'draft-saved' && e.activityId === active.activityId)?.answers ?? {}
  const recordings = (history, active) => history.filter((e) => e.type === 'recording-saved' && e.activityId === active.activityId).map((e) => e.recording)
  const oralAt = (history, active, start) => history.find((e) => e.type === 'oral-exam-started' && e.activityId === active.activityId)?.elapsedSeconds ?? start.durations.po.preparation * 60
  function snapshot({ history, start, manifest }) {
    const time = now().getTime(), active = activeOf(history), finished = history.filter((e) => e.type === 'section-submitted')
    const submittedSections = finished.map((e) => e.section), allSubmitted = finished.length === 4
    const sections = Object.fromEntries(history.filter((e) => e.type === 'section-started').map((e) => {
      const result = gradeActivity(manifest, history, e.activityId)
      // Answers and references are released only after all four sections are submitted.
      return [e.section, allSubmitted ? result : { started: e, submitted: result.submitted, ...(result.submitted ? { reason: result.reason } : {}) }]
    }))
    const complete = allSubmitted && SECTIONS.every((s) => sections[s].complete)
    const scores = Object.fromEntries(SECTIONS.map((s) => [s, allSubmitted ? sections[s].score : null]))
    const end = allSubmitted ? Date.parse(finished.at(-1).at) : time
    const stats = pauseStats(history, start.mockId, end)
    let current = null
    if (active) {
      const spent = elapsed(history, active, time), isOral = active.section === 'po'
      const prep = isOral && !history.some((e) => e.type === 'oral-exam-started')
      const endSeconds = isOral ? prep ? start.durations.po.preparation * 60 : oralAt(history, active, start) + start.durations.po.exam * 60 : limit(start, active.section)
      current = { ...active, phase: prep ? 'preparation' : 'exam', remainingSeconds: Math.max(0, endSeconds - spent), elapsedSeconds: spent,
        paused: stats.paused, answers: draft(history, active), recordings: recordings(history, active) }
    }
    const gradeEvents = history.filter((e) => e.type === 'self-graded')
    return { mockId: start.mockId, sourceRef: start.sourceRef, level: start.level, at: start.at, durations: start.durations, serverNow: timestamp(),
      current, nextSection: !active && !allSubmitted ? SECTIONS[finished.length] : null, submittedSections, allSubmitted, complete, sections, scores,
      ...passResult(scores, complete), pause: { count: stats.count, seconds: stats.seconds },
      elapsedSeconds: finished.reduce((n, e) => n + e.elapsedSeconds, 0) + (current?.elapsedSeconds ?? 0),
      completedAt: allSubmitted ? finished.at(-1).at : null, gradedAt: complete ? gradeEvents.at(-1)?.at ?? finished.at(-1).at : null }
  }
  async function add(ctx, event) { await save(event); ctx.history.push(event) }
  async function submit(ctx, active, reason, answers, at = timestamp(), seconds = elapsed(ctx.history, active, Date.parse(at))) {
    await add(ctx, { ...base(active), type: 'section-submitted', at, reason, answers,
      recordings: recordings(ctx.history, active), elapsedSeconds: Math.floor(seconds) })
  }
  async function settle(ctx) {
    const active = activeOf(ctx.history)
    if (!active) return
    const time = now().getTime(), spent = elapsed(ctx.history, active, time)
    let end = limit(ctx.start, active.section)
    if (active.section === 'po') {
      const prep = ctx.start.durations.po.preparation * 60
      if (!ctx.history.some((e) => e.type === 'oral-exam-started') && spent >= prep) {
        await add(ctx, { ...base(active), type: 'oral-exam-started', at: new Date(time - (spent - prep) * 1000).toISOString(), elapsedSeconds: prep, reason: 'time-up' })
      }
      end = oralAt(ctx.history, active, ctx.start) + ctx.start.durations.po.exam * 60
    }
    if (spent >= end) await submit(ctx, active, 'time-up', draft(ctx.history, active), new Date(time - (spent - end) * 1000).toISOString(), end)
  }
  function cleanAnswers(manifest, section, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ExamError('答题卡格式无效。')
    const items = new Map(gradingItems(manifest, section).map((i) => [i.itemId, i])), result = {}
    for (const [id, value] of Object.entries(input)) {
      const item = items.get(id)
      if (!item || typeof value !== 'string' || value.length > 30000 || (item.options.length && value && !item.options.includes(value) && !item.requiresJustification)) throw new ExamError('题号或作答无效。')
      result[id] = value
    }
    return result
  }
  async function beginSection(ctx, code) {
    await add(ctx, { type: 'section-started', mockId: ctx.start.mockId, at: timestamp(), activityId: `${ctx.start.mockId}-${code}`, sessionId: ctx.start.mockId,
      sourceRef: ctx.start.sourceRef, section: code, timed: true, manifestFingerprint: ctx.manifest.fingerprint })
  }
  function firstPassed(manifest, history) {
    const starts = history.filter((e) => e.type === 'section-started')
    if (starts.length !== 4) return null
    for (let i = 0; i < history.length; i++) {
      if (!['section-submitted', 'self-graded'].includes(history[i].type)) continue
      const prefix = history.slice(0, i + 1)
      if (prefix.filter((e) => e.type === 'section-submitted').length !== 4) continue
      const results = starts.map((e) => gradeActivity(manifest, prefix, e.activityId))
      if (passResult(Object.fromEntries(results.map((r) => [r.started.section, r.score])), results.every((r) => r.complete)).passed) return history[i].at
    }
    return null
  }
  return {
    mockState: async (id) => snapshot(await context(id)),
    mockStart: (input) => serial(async () => {
      if (!identifier(input?.mockId) || input.mockId.length > 70 || input.sourceRef?.kind !== 'exam') throw new ExamError('模拟考参数无效。')
      const all = await events(), existing = startOf(all, input.mockId)
      if (existing) {
        if (existing.sourceRef.id !== input.sourceRef.id) throw new ExamError('模拟考编号已用于另一套。', 409)
        return snapshot(await context(input.mockId))
      }
      const manifest = await examManifest(content, input.sourceRef.id), eligibility = mockEligibility(manifest)
      if (!eligibility.eligible) throw new ExamError(eligibility.reasons.join(' '))
      if (all.some((e) => SECTIONS.some((s) => e.activityId === `${input.mockId}-${s}`))) throw new ExamError('模拟考活动编号已被使用。', 409)
      // One unfinished attempt per paper. Also prevents duplicate starts after a lost response.
      for (const other of all.filter((e) => e.type === 'mock-started' && e.sourceRef.id === manifest.id && e.manifestFingerprint === manifest.fingerprint).reverse()) {
        const ctx = await context(other.mockId)
        if (!snapshot(ctx).complete) return snapshot(ctx)
      }
      const start = { type: 'mock-started', mockId: input.mockId, sessionId: input.mockId, at: timestamp(), sourceRef: manifest.sourceRef, level: manifest.level,
        durations: mockDurations(manifest), manifestFingerprint: manifest.fingerprint }
      const ctx = { history: [start], start, manifest }
      await save(start); await beginSection(ctx, 'co'); return snapshot(ctx)
    }),
    mockAction: (input) => serial(async () => {
      const ctx = await context(input?.mockId)
      await settle(ctx)
      const active = activeOf(ctx.history), action = input.action
      if (action === 'sync') return snapshot(ctx)
      if (action === 'next') {
        if (active) return snapshot(ctx)
        const code = SECTIONS[ctx.history.filter((e) => e.type === 'section-submitted').length]
        if (code) await beginSection(ctx, code)
        return snapshot(ctx)
      }
      if (!active) return snapshot(ctx) // Idempotent retries after time-up/submission.
      if (input.activityId !== active.activityId) throw new ExamError('模拟考分项已切换，请刷新。', 409)
      const paused = pauseStats(ctx.history, ctx.start.mockId, now().getTime()).paused
      if (action === 'pause' || action === 'resume') {
        if ((action === 'pause') !== paused) await add(ctx, { ...base(active), type: action === 'pause' ? 'paused' : 'resumed', at: timestamp() })
      } else {
        if (paused) throw new ExamError('请先继续模拟考。')
        if (action === 'draft') await add(ctx, { ...base(active), type: 'draft-saved', at: timestamp(), answers: cleanAnswers(ctx.manifest, active.section, input.answers) })
        else if (action === 'oral-exam' && active.section === 'po') {
          if (!ctx.history.some((e) => e.type === 'oral-exam-started')) await add(ctx, { ...base(active), type: 'oral-exam-started', at: timestamp(), elapsedSeconds: elapsed(ctx.history, active, now().getTime()), reason: 'manual' })
        } else if (action === 'submit') {
          if (active.section === 'po' && !ctx.history.some((e) => e.type === 'oral-exam-started')) throw new ExamError('请先进入口语考试。')
          await submit(ctx, active, 'manual', cleanAnswers(ctx.manifest, active.section, input.answers ?? draft(ctx.history, active)))
        } else throw new ExamError('模拟考操作无效。')
      }
      return snapshot(ctx)
    }),
    mockRecording: (id, bytes) => serial(async () => {
      const ctx = await context(id), oral = ctx.history.find((e) => e.type === 'section-started' && e.section === 'po')
      if (!oral || !ctx.history.some((e) => e.type === 'oral-exam-started')) throw new ExamError('请在口语考试段录音。')
      const recording = await saveExamRecording(directory, bytes)
      await add(ctx, { ...base(oral), type: 'recording-saved', at: timestamp(), recording })
      return { recording }
    }),
    recording: async (id) => {
      if (!/^[a-f0-9-]{36}\.wav$/u.test(id) || !(await events()).some((e) => e.type === 'recording-saved' && e.recording === id)) throw new ExamError('录音不存在。', 404)
      return readFile(await safePath(join(directory, 'recordings'), id))
    },
    mockSummaries: async (manifests) => {
      const all = await events(), mocks = {}, levels = {}
      for (const manifest of manifests) {
        if (manifest.category === 'prep-book' || /^(?:abc|entrainez)-delf-b2-/u.test(manifest.id)) continue
        const starts = all.filter((e) => e.type === 'mock-started' && e.sourceRef.id === manifest.id && e.manifestFingerprint === manifest.fingerprint)
        const attempts = starts.map((start) => snapshot({ history: entries(all, start.mockId), start, manifest }))
        const summary = (a) => a ? { mockId: a.mockId, total: a.total, passed: a.passed, complete: a.complete, allSubmitted: a.allSubmitted } : null
        mocks[manifest.id] = { active: summary(attempts.findLast((a) => !a.complete)), last: summary(attempts.findLast((a) => a.allSubmitted)) }
        if (!mockDurations(manifest)) continue
        const level = levels[manifest.level] ??= { completed: 0, attempts: 0, bestTotal: null, bestSections: {}, deficit: null, belowMinimum: [], passedAt: null }
        const finished = attempts.filter((a) => a.allSubmitted), complete = attempts.filter((a) => a.complete)
        level.completed += finished.length ? 1 : 0; level.attempts += finished.length
        for (const a of complete) {
          if (level.bestTotal === null || a.total > level.bestTotal || a.total === level.bestTotal && a.passed && level.belowMinimum.length) { level.bestTotal = a.total; level.deficit = a.deficit; level.belowMinimum = a.belowMinimum }
        }
        for (const start of starts) {
          const passedAt = firstPassed(manifest, entries(all, start.mockId))
          if (passedAt && (!level.passedAt || passedAt < level.passedAt)) level.passedAt = passedAt
        }
        for (const e of all.filter((e) => e.type === 'section-started' && e.sourceRef.id === manifest.id && e.manifestFingerprint === manifest.fingerprint)) {
          const result = gradeActivity(manifest, all, e.activityId)
          if (!result.submitted || !result.complete) continue
          const previous = level.bestSections[e.section]
          if (!previous || result.score > previous.score) level.bestSections[e.section] = { score: result.score, source: e.mockId ? 'mock' : 'practice', sourceRef: manifest.sourceRef, activityId: e.activityId, at: result.submittedAt }
        }
      }
      return { mocks, levels }
    },
  }
}
