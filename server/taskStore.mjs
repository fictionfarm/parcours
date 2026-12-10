import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { noSymlinks } from './textbooks/paths.mjs'
import { CORRECTION_TYPES } from './writingText.mjs'
import { GENERATION_SERVICES } from './generationPreferences.mjs'

// A mark comes from DeepSeek flash (first marking), from the redo service chosen in 设置 (Codex, DeepSeek or Claude), or the learner.
const MARK_PROVIDERS = new Set([...GENERATION_SERVICES, 'self'])

const types = ['assigned', 'material-replaced', 'line-switched', 'form-switched', 'answered', 'draft', 'marked', 'correction-choice', 'completed']
const queues = new Map()
function validMaterial(m) {
  if (!m || !['textbook', 'literature', 'cahiers', 'magazine', 'exam', 'listening-track', 'listening-programme'].includes(m.kind) || typeof m.id !== 'string') return false
  if (m.kind === 'listening-track') return typeof m.media === 'string' && m.media.length > 0
  if (m.kind === 'textbook') return Array.isArray(m.pages) && m.pages.length > 0 && m.pages.every((p) => Number.isInteger(p) && p > 0)
  if (m.kind === 'literature') return Number.isInteger(m.range?.from) && m.range.from > 0 && Number.isInteger(m.range.to) && m.range.to >= m.range.from
  return true
}
export function validTaskEvent(e) {
  if (!e || !types.includes(e.type) || !/^(?:latelier-[ab][12]|c1):[123]$/u.test(e.ladderId) || ![1, 2, 3, 4, 5].includes(e.rung)
    || e.rung === 5 && !e.ladderId.endsWith(':3')
    || !/^task-[a-f0-9-]{36}$/u.test(e.taskId ?? '') || !Number.isFinite(Date.parse(e.at))) return false
  if (['assigned', 'material-replaced', 'line-switched'].includes(e.type)) {
    const req = e.requirements
    if (!(e.rung === 5 ? Array.isArray(e.materials) && e.materials.length === 2 && e.materials.every((m) => validMaterial(m) && ['textbook', 'cahiers', 'magazine'].includes(m.kind)) : validMaterial(e.material) || e.rung === 1 && e.material == null && typeof e.materialReason === 'string')
      || !req || !Array.isArray(req.chunks) || !req.chunks.every((id) => typeof id === 'string') || typeof req.grammar !== 'string'
      || !['A1', 'A2', 'B1', 'B2', 'C1'].includes(e.level) || typeof e.template?.id !== 'string' || typeof e.template?.instruction !== 'string') return false
    if (e.rung === 5 && e.type === 'material-replaced' && ![0, 1, 'both'].includes(e.materialIndex)) return false
    if (e.line !== undefined && (!['reading', 'listening'].includes(e.line) || !['local', 'learner', 'availability'].includes(e.lineChosenBy))) return false
    if (e.lineStats !== undefined && !['reading', 'listening'].every((key) => {
      const s = e.lineStats?.[key]
      return s && Number.isInteger(s.total) && s.total >= 0 && Number.isInteger(s.correct) && s.correct >= 0 && s.correct <= s.total
        && (s.total === 0 ? s.accuracy === null : s.accuracy === s.correct / s.total)
    })) return false
    if (e.type === 'line-switched' && (e.rung !== 1 || e.lineChosenBy !== 'learner' || !['reading', 'listening'].includes(e.fromLine) || e.toLine !== e.line || e.fromLine === e.toLine)) return false
    if (e.form !== undefined && (e.rung !== 2 || !['spoken', 'written'].includes(e.form) || !['default', 'learner'].includes(e.formChosenBy))) return false
    return true
  }
  if (e.type === 'form-switched') return e.rung === 2 && ['spoken', 'written'].includes(e.fromForm) && ['spoken', 'written'].includes(e.toForm) && e.fromForm !== e.toForm
  if (e.type === 'draft') return Number.isInteger(e.version) && e.version > 0 && typeof e.text === 'string' && e.text.length <= 6000
    && (e.source === undefined || e.source === 'written' || e.source === 'spoken' && e.rung === 2
      && Number.isFinite(e.seconds) && e.seconds > 0 && e.seconds <= 240 && typeof e.asrText === 'string' && e.asrText.length <= 60000
      && typeof e.model === 'string' && e.model.length > 0 && e.model.length <= 200 && typeof e.edited === 'boolean' && e.edited === (e.text !== e.asrText))
  if (e.type === 'marked') return typeof e.markId === 'string' && Number.isInteger(e.version) && e.version > 0 && MARK_PROVIDERS.has(e.provider)
    && Array.isArray(e.criteria) && e.criteria.length > 0 && e.criteria.every((c) => c && typeof c.nameFr === 'string' && typeof c.reasonZh === 'string' && Number.isFinite(c.points) && c.points >= 0 && c.points <= c.maxPoints)
    && Array.isArray(e.corrections) && e.corrections.every((c) => c && CORRECTION_TYPES.includes(c.type) && ['original', 'corrected', 'explanationZh'].every((k) => typeof c[k] === 'string'))
    && Array.isArray(e.requirements) && e.requirements.every((r) => r && typeof r.id === 'string' && typeof r.used === 'boolean' && typeof r.noteZh === 'string')
    && typeof e.adviceZh === 'string' && Number.isFinite(e.score) && e.score >= 0 && e.score <= e.total && Number.isFinite(e.total)
    && e.criteria.reduce((n, c) => n + c.points, 0) === e.score && e.criteria.reduce((n, c) => n + c.maxPoints, 0) === e.total && e.total > 0
  if (e.type === 'answered') return (typeof (e.attemptId ?? e.activityId) === 'string' || e.rung === 1 && typeof e.sessionId === 'string' && typeof e.episodeId === 'string') && (e.rung !== 5 || [0, 1].includes(e.materialIndex))
  if (e.type === 'correction-choice') return typeof e.markId === 'string' && Number.isInteger(e.index) && e.index >= 0 && typeof e.accepted === 'boolean'
  return ['local', 'ai', 'self'].includes(e.method) && Number.isFinite(e.score) && e.score >= 0 && Number.isFinite(e.total) && e.total > 0 && e.score <= e.total
}
export async function readTaskEvents(directory) {
  const path = join(directory, 'tasks.jsonl')
  await noSymlinks(path, { missing: true })
  let raw
  try { raw = await readFile(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return []; throw e }
  return raw.split('\n').flatMap((line) => { try { const e = JSON.parse(line); return validTaskEvent(e) ? [e.type === 'draft' ? { ...e, source: e.source ?? 'written' } : e] : [] } catch { return [] } })
}
export function createTaskStore(directory) {
  const path = join(resolve(directory), 'tasks.jsonl')
  return {
    read: () => readTaskEvents(directory),
    serial(run) {
      const pending = (queues.get(path) ?? Promise.resolve()).catch(() => {}).then(run)
      queues.set(path, pending)
      return pending.finally(() => { if (queues.get(path) === pending) queues.delete(path) })
    },
    async append(event) {
      if (!validTaskEvent(event)) throw new Error('任务事件无效')
      await noSymlinks(path, { missing: true }); await mkdir(directory, { recursive: true })
      const raw = await readFile(path, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e })
      await appendFile(path, `${raw && !raw.endsWith('\n') ? '\n' : ''}${JSON.stringify(event)}\n`, { mode: 0o600 })
      return event
    },
  }
}
