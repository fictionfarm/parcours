// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { TASK_STAGES, taskStages, rungStates, taskChunks, taskGrammar, taskTemplate, taskLocalChecks, usesTaskChunk, taskPassed, readingTaskResult } from '../src/learn/tasks.mjs'
import { selectTaskReading, sameTaskMaterial } from './taskMaterials.mjs'
import { examTaskResult } from './tasks.mjs'
const stage = { id: 'latelier-a1:1', bookId: 'latelier-a1', stage: 1, level: 'A1', units: ['0', '1', '2'] }
const records = { fluency: [], attempts: [], pruning: [], textbook: [], reading: [], materialAttempts: [] }
const book = (id) => ({ id, units: TASK_STAGES[id].flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => ({ unit: String(from + i) }))) })
const chunk = (id, unit = '0', fr = 'Avec le sourire') => ({ id, fr, zh: '带着微笑', level: 'A1', source: { kind: 'textbook', bookId: stage.bookId, unit } })
const decision = (id, action, kind = 'chunk') => ({ id: `d-${id}`, action, object: { id, kind } })
const position = { current: { bookId: stage.bookId, unit: '1' }, units: [{ bookId: stage.bookId, unit: '0', complete: true }] }

describe('10a shared stage and requirements rules', () => {
  it('matches all 12 stages against authored manifests and suppresses mismatches', () => {
    const books = Object.keys(TASK_STAGES).map(book)
    const units = books.flatMap((b) => b.units.map((u) => ({ bookId: b.id, unit: u.unit, complete: true })))
    const result = taskStages(books, { units })
    expect(result.available).toHaveLength(12); expect(result.mismatches).toEqual([])
    expect(result.available.find((s) => s.id === 'latelier-b1:2').units).toEqual(['4', '5', '6', '7'])
    expect(result.available.find((s) => s.id === 'latelier-b2:1').units).toEqual(['1', '2', '3', '4'])
    books[0].units = books[0].units.filter((u) => u.unit !== '2')
    expect(taskStages(books, { units }).mismatches.map((s) => s.id)).toEqual(['latelier-a1:1'])
    expect(taskStages(books, { units }).available).toHaveLength(11)
  })
  it('shows current or previously completed stages, never future or C1', () => {
    const books = [book(stage.bookId)]
    expect(taskStages(books, position).available.map((s) => s.id)).toEqual([stage.id])
    expect(taskStages(books, { current: { bookId: stage.bookId, unit: '4' }, units: position.units }).available.map((s) => s.id)).toEqual([stage.id, 'latelier-a1:2'])
    expect(taskStages(books, { units: [] }).available).toEqual([])
    expect(Object.keys(TASK_STAGES)).not.toContain('latelier-c1')
  })
  it('only exposes the next rung; records elapsed days and self assessment', () => {
    const assigned = { type: 'assigned', ladderId: stage.id, rung: 1, at: '2026-11-01T10:00:00Z' }
    const completed = { type: 'completed', ladderId: stage.id, rung: 1, at: '2026-11-03T10:00:00Z', method: 'self' }
    expect(rungStates([assigned], stage.id)).toHaveLength(1)
    expect(rungStates([assigned, completed], stage.id)).toMatchObject([{ rung: 1, days: 2, completed: { method: 'self' } }, { rung: 2 }])
  })
  it('uses the latest first answer, eligible scope and retire/remove decisions', () => {
    const chunks = [chunk('unseen'), chunk('right'), chunk('wrong'), chunk('slow'), chunk('future', '6'), { ...chunk('other'), source: { kind: 'textbook', bookId: 'latelier-b2', unit: '1' } }, chunk('retired')]
    const fluency = [
      { kind: 'chunk', chunkId: 'right', right: false, inTime: true, at: '2026-10-01' },
      { kind: 'chunk', chunkId: 'right', right: true, inTime: true, at: '2026-11-01' },
      { kind: 'chunk', chunkId: 'wrong', right: false, inTime: true, at: '2026-11-01' },
      { kind: 'chunk', chunkId: 'wrong', right: true, inTime: true, retry: true, at: '2026-11-02' },
      { kind: 'chunk', chunkId: 'slow', right: true, inTime: false, at: '2026-11-01' },
    ]
    expect(taskChunks(chunks, stage, position, { ...records, fluency }).map((c) => c.id)).toEqual(['wrong', 'slow'])
    expect(taskChunks(chunks, stage, position, { ...records, fluency, pruning: [decision('slow', 'retire'), decision('wrong', 'remove')] }).map((c) => c.id)).toEqual(['right', 'unseen'])
    const connectors = ['A1', 'A2', 'B2'].map((level) => ({ ...chunk(level), level, source: { kind: 'connecteur', group: 'fixture' } }))
    expect(taskChunks(connectors, stage, position, records).map((c) => c.id)).toEqual(['A1'])
    // Unpractised: the stage's own textbook chunks before connectors, whatever their IDs sort to.
    const mixed = [{ ...connectors[0], id: 'aaa-connector' }, chunk('zzz-current', '1'), chunk('mmm-studied', '0')]
    expect(taskChunks(mixed, stage, position, records).map((c) => c.id)).toEqual(['zzz-current', 'mmm-studied'])
  })
  it('prefers repair grammar, then 14-day repeated errors, then most recent learned unit', () => {
    const items = [{ id: 'old', point: 'old-point' }, { id: 'new', grammarTopic: 'new-topic', point: 'family' }]
    const p = { ...position, units: [{ ...position.units[0], exercises: [items[0]] }, { bookId: stage.bookId, unit: '1', complete: true, exercises: [items[1]] }] }
    const points = [{ key: 'old-point', label: '旧语法' }, { key: 'new-topic', label: '新语法' }]
    const input = { stage, position: p, items, points, records, now: new Date('2026-11-06T12:00:00Z') }
    expect(taskGrammar(input)).toEqual({ id: 'new-topic', nameZh: '新语法' })
    const attempts = [1, 2, 3].map((n) => ({ itemId: 'old', kind: 'first', correct: false, at: `2026-11-0${n}T12:00:00Z` }))
    expect(taskGrammar({ ...input, records: { ...records, attempts } }).id).toBe('old-point')
    expect(taskGrammar({ ...input, records: { ...records, attempts }, repair: [{ category: 'repair', object: { id: 'new' } }] }).id).toBe('new-topic')
    expect(taskGrammar({ ...input, records: { ...records, attempts: attempts.map((a) => ({ ...a, at: '2026-10-01' })) } }).id).toBe('new-topic')
    expect(taskGrammar({ ...input, position: { ...p, units: [] } })).toBeUndefined()
    // First unit of the stage, nothing completed yet: the unit in progress supplies the point.
    const first = { current: { bookId: stage.bookId, unit: '0' }, units: [{ bookId: stage.bookId, unit: '0', complete: false, exercises: [items[0]] }] }
    expect(taskGrammar({ ...input, position: first })).toEqual({ id: 'old-point', nameZh: '旧语法' })
  })
})

describe('10a material choice and local checks', () => {
  const b1 = { ...stage, level: 'B1' }
  const material = (id, wordCount, extra = {}) => ({ kind: 'cahiers', id, level: 'B1', wordCount, section: 'Journal', ...extra })
  it('excludes read, withdrawn (including whole issue), used and OCR, then picks shortest preferred column', () => {
    const candidates = [material('read', 10), material('withdrawn', 10), material('used', 10), material('ocr', 10, { textSource: 'ocr' }), material('parent', 10, { issueId: 'issue' }), material('long', 200), material('short', 100), material('unlabelled', 20, { section: '' })]
    const chosen = selectTaskReading(candidates, { stage: b1, records: { ...records, pruning: [decision('withdrawn', 'withdraw', 'magazine'), decision('issue', 'withdraw', 'magazine')] }, events: [{ type: 'assigned', material: candidates[2] }], usage: [{ object: { id: 'read' } }] })
    expect(chosen.material.id).toBe('short')
    expect(selectTaskReading([], { stage, records, events: [] }).reason).toContain('没有')
    expect(selectTaskReading([material('b2', 50, { level: 'B2', section: 'Éditorial' }), material('b2-no', 20, { level: 'B2', section: '' })], { stage: { ...stage, level: 'B2' }, records, events: [] }).material.id).toBe('b2')
  })
  it('treats overlapping pages and literature sections as used, but not unrelated sections', () => {
    expect(sameTaskMaterial({ kind: 'textbook', id: 'x', pages: [2, 3] }, { kind: 'textbook', id: 'x', pages: [3] })).toBe(true)
    expect(sameTaskMaterial({ kind: 'literature', id: 'x', range: { from: 1, to: 3 } }, { kind: 'literature', id: 'x', range: { from: 4, to: 5 } })).toBe(false)
  })
  it('checks sentence/word ranges, normalized chunks, infinitives and strict 8-word overlap positions only', () => {
    const source = 'Un petit chat blanc regarde le jardin avec Marie.'
    const draft = `Bonjour. ${source} Au revoir.`
    const checks = taskLocalChecks(draft, taskTemplate('A1', 2), [chunk('c', '0', 'avoir tendance à')], source)
    expect(checks.sentences).toBe(3); expect(checks.lengthOk).toBe(true)
    expect(checks.overlaps).toEqual([{ start: 9, end: 57 }])
    expect(Object.keys(checks.overlaps[0])).toEqual(['start', 'end'])
    expect(JSON.stringify(checks)).not.toContain(source)
    expect(taskLocalChecks('Un petit chat blanc regarde le jardin.', taskTemplate('B1', 2), [], source).overlaps).toEqual([])
    expect(taskLocalChecks('Un petit chat blanc regarde le jardin avec', taskTemplate('B1', 2), [], source).overlaps).toHaveLength(1)
    expect(taskLocalChecks('mot '.repeat(80), taskTemplate('B1', 2), []).lengthOk).toBe(true)
    expect(taskLocalChecks('mot '.repeat(121), taskTemplate('B1', 2), []).lengthOk).toBe(false)
    expect(usesTaskChunk('Nous avons TENDANCE   À discuter.', 'avoir tendance à')).toBe(true)
    expect(usesTaskChunk("Juste près d'ici.", 'Près d’ici')).toBe(true)
    expect(usesTaskChunk('Nous avons.', 'avoir')).toBe(false)
    expect(usesTaskChunk('Il fait un pas.', 'premier pas')).toBe(false)
    expect(taskTemplate('B2', 3, { kind: 'literature' })).toMatchObject({ id: 'perspective', length: { min: 250, max: null } })
  })
  it('uses exactly 80% and at least 3 auto questions; exam scores come from persisted estimates or self grades', () => {
    const group = { groupId: 'g', questions: Array.from({ length: 5 }, (_, i) => ({ id: String(i), grading: 'auto' })) }
    const attempts = group.questions.map((q, i) => ({ questionId: q.id, groupId: 'g', grading: 'auto', correct: i < 4 }))
    expect(readingTaskResult(attempts, group).passed).toBe(true)
    expect(readingTaskResult(attempts.slice(0, 4), group).passed).toBe(false)
    expect(readingTaskResult(attempts.map((a, i) => ({ ...a, correct: i < 3 })), group).passed).toBe(false)
    expect(readingTaskResult(attempts, { ...group, questions: group.questions.slice(0, 2) }).enough).toBe(false)
    expect(taskPassed(9, 15)).toBe(true); expect(taskPassed(8.5, 15)).toBe(false)
    expect(examTaskResult({ submitted: true, complete: true, score: 15, total: 25 })).toEqual({ method: 'self', score: 15, total: 25, passed: true })
    expect(examTaskResult({ submitted: true, total: 25, estimate: { exercises: [{ maxPoints: 25, criteria: [{ points: 15 }] }] } })).toMatchObject({ method: 'ai', passed: true })
    expect(examTaskResult({ submitted: false })).toBeNull()
  })
})
