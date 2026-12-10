import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { appendFileSafe, ensureDirectory } from './safeFiles.mjs'
import { join, resolve } from 'node:path'

export class MaterialAttemptError extends Error {
  constructor(message) { super(message); this.statusCode = 400 }
}
function invalid(message = '材料作答记录无效。') { return new MaterialAttemptError(message) }
const nonempty = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
export function validateMaterialAttempt(input, withTime = false) {
  if (!input || !nonempty(input.id, 180) || !nonempty(input.sessionId, 80) || !nonempty(input.groupId, 80)
    || !nonempty(input.questionId, 100) || !['comprehension', 'vocabulary', 'rewrite'].includes(input.questionType)
    || !['A1', 'A2', 'B1', 'B2', 'C1'].includes(input.level) || !['auto', 'self'].includes(input.grading)
    || !['original', 'ocr'].includes(input.accuracy) || !nonempty(input.answer, 6000)) throw invalid()
  const material = input.material
  const range = material?.range
  if (!material || !['literature', 'cahiers', 'magazine', 'rfi', 'textbook'].includes(material.kind) || !nonempty(material.id, 100) || !nonempty(material.label, 500)
    || !range || range.unit !== (material.kind === 'textbook' ? 'page' : material.kind === 'literature' ? 'paragraph' : 'character')
    || !integer(range.from, range.unit === 'paragraph' ? 1 : 0, 1_000_000) || !integer(range.to, range.from, 1_000_000)) throw invalid()
  if (input.grading === 'auto' && (input.questionType === 'rewrite' || input.accuracy === 'ocr' && material.kind !== 'textbook' || typeof input.correct !== 'boolean' || input.selfAssessment !== undefined)) throw invalid()
  if (input.grading === 'self' && (input.correct !== undefined || !['understood', 'again'].includes(input.selfAssessment))) throw invalid()
  if (withTime && (typeof input.at !== 'string' || !Number.isFinite(Date.parse(input.at)))) throw invalid('材料作答时间无效。')
  return { id: input.id, sessionId: input.sessionId, groupId: input.groupId, questionId: input.questionId, questionType: input.questionType,
    material: { kind: material.kind, id: material.id, label: material.label, range: { unit: range.unit, from: range.from, to: range.to } },
    level: input.level, accuracy: input.accuracy, grading: input.grading, answer: input.answer,
    ...(input.grading === 'auto' ? { correct: input.correct } : { selfAssessment: input.selfAssessment }),
    ...(withTime ? { at: input.at } : {}) }
}

const queues = new Map()
export function createMaterialAttemptsStore(directory) {
  const path = join(directory, 'material-attempts.jsonl')
  const queueKey = resolve(path)
  const exclusive = (run) => {
    const pending = (queues.get(queueKey) ?? Promise.resolve()).catch(() => undefined).then(run)
    queues.set(queueKey, pending)
    return pending.finally(() => { if (queues.get(queueKey) === pending) queues.delete(queueKey) })
  }
  const read = async () => {
    try { return await readFile(path, 'utf8') }
    catch (error) { if (error.code === 'ENOENT') return ''; throw error }
  }
  function parse(contents) {
    // Like learn.readLines: a truncated or invalid line must not hide valid records.
    const records = new Map()
    for (const line of contents.split('\n').filter(Boolean)) {
      try {
        const record = validateMaterialAttempt(JSON.parse(line), true)
        if (!records.has(record.id)) records.set(record.id, record)
      } catch { /* Skip only this damaged line. */ }
    }
    return [...records.values()]
  }
  return {
    materialAttempts: async () => parse(await read()),
    addMaterialAttempt: (input) => exclusive(async () => {
      const clean = validateMaterialAttempt(input)
      // I/O errors still fail writes so flush can retry; never overwrite an unreadable file.
      const contents = await read()
      const current = parse(contents)
      const existing = current.find((entry) => entry.id === clean.id)
      const saved = existing ?? { ...clean, at: new Date().toISOString() }
      if (existing && JSON.stringify(validateMaterialAttempt(existing)) !== JSON.stringify(clean)) throw invalid('这道题已有不同的作答记录，请重新打开练习。')
      if (!existing) {
        await ensureDirectory(directory)
        // Separate a crash-truncated final line from the new, valid record.
        await appendFileSafe(path, `${contents && !contents.endsWith('\n') ? '\n' : ''}${JSON.stringify(saved)}\n`, { mode: 0o600 })
      }
      return saved
    }),
  }
}
