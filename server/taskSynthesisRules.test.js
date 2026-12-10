// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { taskStages, rungStates, taskChunks, taskGrammar, taskTemplate, taskRungCount } from '../src/learn/tasks.mjs'
import { levelAllows, LEVELS } from '../src/learn/unitSteps.mjs'
import { C1_MIN_WORDS, inC1Pool, eligibleTaskReadings, selectTaskReading, selectTaskPair } from './taskMaterials.mjs'
import { taskCriteria, GRIDS } from './exams/grids.mjs'
import { validTaskEvent } from './taskStore.mjs'

const records = { materialAttempts: [], pruning: [], reading: [], fluency: [], attempts: [] }
const stage = (level = 'C1', n = 1) => ({ id: level === 'C1' ? `c1:${n}` : `latelier-${level.toLowerCase()}:${n}`, level, stage: n, units: [] })
const context = (level = 'C1', n = 1) => ({ stage: stage(level, n), records, events: [] })
const article = (id, options = {}) => ({ kind: 'cahiers', id, level: 'B2', section: 'Éditorial', textSource: 'pdf', wordCount: 3000, issueId: 'issue', ...options })
const completion = (ladderId, rung) => ({ type: 'completed', ladderId, rung, at: '2026-11-06T01:00:00Z' })
const completed = (id, count = 4) => Array.from({ length: count }, (_, i) => completion(id, i + 1))

describe('10b stage gates and templates', () => {
  it('has five rungs only at stage three, after rung four completes, including C1', () => {
    for (const level of ['A1', 'A2', 'B1', 'B2', 'C1']) for (const n of [1, 2, 3]) {
      const s = stage(level, n)
      expect(rungStates(completed(s.id, 3), s.id).map((r) => r.rung)).toEqual([1, 2, 3, 4])
      expect(rungStates(completed(s.id), s.id)).toHaveLength(taskRungCount(s))
      expect(taskRungCount(s)).toBe(n === 3 ? 5 : 4)
    }
  })
  it('opens C1 stages from previous rung four without waiting for any synthesis', () => {
    const available = (events) => taskStages([], { units: [] }, events).available
    expect(available(completed('latelier-b2:3', 3))).toEqual([])
    const first = completed('latelier-b2:3')
    expect(available(first)).toEqual([{ id: 'c1:1', level: 'C1', stage: 1, units: [] }])
    expect(available([...first, ...completed('c1:1', 3)])).toHaveLength(1)
    expect(available([...first, ...completed('c1:1')])).toHaveLength(2)
    expect(available([...first, ...completed('c1:1'), ...completed('c1:2', 3)])).toHaveLength(2)
    const all = [...first, ...completed('c1:1'), ...completed('c1:2')]
    expect(available(all).map((s) => s.id)).toEqual(['c1:1', 'c1:2', 'c1:3'])
    expect(available([...all, completion('latelier-b2:3', 5)])).toEqual(available(all))
  })
  it('uses the prescribed lengths, neutral synthesis and the B2 genre templates', () => {
    for (const [level, min, max] of [['A1', 40, 60], ['A2', 60, 80], ['B1', 160, 180], ['B2', 250, 300], ['C1', 200, 240]]) {
      expect(taskTemplate(level, 5).length).toEqual({ unit: 'words', min, max })
    }
    expect(taskTemplate('C1', 5).instruction).toContain('不加个人观点')
    expect(taskTemplate('C1', 5).instruction).toContain('自拟标题')
    expect(taskTemplate('C1', 2).length).toMatchObject({ min: 150, max: 200 })
    for (const material of [{ kind: 'literature' }, { kind: 'cahiers', section: 'Journal' }, { kind: 'cahiers', section: 'Éditorial' }]) {
      expect(taskTemplate('C1', 3, material)).toEqual(taskTemplate('B2', 3, material))
    }
  })
})

describe('10b material eligibility and pairing', () => {
  it('checks 2999/3000 words, any-length Archives, B2/C1 literature and OCR exclusions', () => {
    expect(C1_MIN_WORDS).toBe(3000)
    expect(inC1Pool(article('short', { wordCount: 2999 }))).toBe(false)
    expect(inC1Pool(article('long'))).toBe(true)
    expect(inC1Pool(article('b1', { level: 'B1' }))).toBe(false)
    expect(inC1Pool(article('archive', { level: 'B1', section: 'Archives', wordCount: 10 }))).toBe(true)
    expect(inC1Pool(article('ocr', { textSource: 'ocr' }))).toBe(false)
    for (const level of ['B1', 'B2', 'C1']) expect(inC1Pool({ kind: 'literature', level })).toBe(level !== 'B1')
  })
  it('excludes reads, attempts, withdrawal of article/issue, old single and new paired assignments', () => {
    const candidates = ['read', 'attempt', 'withdraw', 'issue-withdraw', 'used-single', 'used-pair', 'ocr', 'good'].map((id) => article(id, { issueId: id === 'issue-withdraw' ? 'removed-issue' : 'issue', ...(id === 'ocr' ? { textSource: 'ocr' } : {}) }))
    const ctx = { ...context(), usage: [{ id: 'read' }], records: { ...records,
      materialAttempts: [{ material: { kind: 'cahiers', id: 'attempt' } }],
      pruning: ['withdraw', 'removed-issue'].map((id) => ({ action: 'withdraw', object: { kind: 'magazine', id } })),
    }, events: [{ type: 'assigned', material: candidates[4] }, { type: 'assigned', materials: [candidates[5], article('other')] }] }
    expect(eligibleTaskReadings(candidates, ctx).map((m) => m.id)).toEqual(['good'])
  })
  it('orders each C1 stage, keeps literature for reading and excludes it from synthesis', () => {
    const literary = { kind: 'literature', id: 'novel', level: 'B2', wordCount: 200, range: { from: 1, to: 2 } }
    const candidates = [article('archive', { section: 'Archives', wordCount: 5 }), literary, article('other', { section: '', wordCount: 3000 }), article('preferred', { wordCount: 3100 })]
    expect(eligibleTaskReadings(candidates, context()).map((m) => m.id)).toEqual(['preferred', 'other', 'archive', 'novel'])
    expect(eligibleTaskReadings(candidates, context('C1', 2)).map((m) => m.id)).toEqual(['novel', 'other', 'preferred', 'archive'])
    expect(eligibleTaskReadings(candidates, context('C1', 3)).map((m) => m.id)).toEqual(['preferred', 'other', 'archive', 'novel'])
    expect(selectTaskPair([literary, article('only')], context()).reason).toBeTruthy()
    expect(selectTaskReading([literary], { ...context(), records: { ...records, reading: [{ docId: 'novel', from: 1, to: 1 }] } }).reason).toBeTruthy()
  })
  it.each(['A1', 'A2'])('%s uses single pages from the same unit first and falls back to two units', (level) => {
    const page = (n, unit, wordCount = 50) => ({ kind: 'textbook', id: `latelier-${level.toLowerCase()}`, level, pages: [n], unit, wordCount })
    const a = page(1, '6', 40), b = page(2, '7'), c = page(3, '7', 60)
    expect(selectTaskPair([a, b, c], context(level, 3))).toMatchObject({ pairing: 'same-unit', materials: [{ pages: [2] }, { pages: [3] }] })
    expect(selectTaskPair([a, b], context(level, 3)).pairing).toBe('cross-unit')
    expect(selectTaskPair([a, { ...b, pages: [2, 3] }], context(level, 3)).reason).toBeTruthy()
    expect(selectTaskPair([a], context(level, 3)).reason).toBeTruthy()
  })
  it.each(['B1', 'B2', 'C1'])('%s prefers same issue before falling back to different issues', (level) => {
    const a = article('short', { level: level === 'C1' ? 'B2' : level, issueId: 'one' })
    const b = { ...a, id: 'long', issueId: 'two', wordCount: 3200 }, c = { ...b, id: 'longer', wordCount: 3300 }
    expect(selectTaskPair([a, b, c], context(level, 3))).toMatchObject({ pairing: 'same-issue', materials: [{ id: 'long' }, { id: 'longer' }] })
    expect(selectTaskPair([a, b], context(level, 3)).pairing).toBe('cross-issue')
    expect(selectTaskPair([a], context(level, 3)).reason).toBeTruthy()
  })
  it('says plainly when B1/B2 have no pair of magazine articles, instead of « 继续学习 »', () => {
    const literary = (id, level) => ({ kind: 'literature', id, level, wordCount: 400, range: { from: 1, to: 5 } })
    for (const level of ['B1', 'B2']) {
      const result = selectTaskPair([literary('a', level), { ...literary('b', level), range: { from: 6, to: 10 } }, article('only', { level })], context(level, 3))
      expect(result.materials).toBeUndefined()
      expect(result.reason).toContain(`${level} 没有两篇还没用过的同级杂志文章`)
      expect(result.reason).not.toContain('继续学习')
    }
    expect(selectTaskPair([article('only')], context()).reason).toContain('继续学习')
  })
  it('prefers B1 letter plus news/review, B2 review plus editorial/event/letter, then labelled articles', () => {
    for (const [level, first, second] of [['B1', 'Courrier des lecteurs', 'Journal'], ['B2', 'Cahier critique', 'Événement']]) {
      const candidates = [article('unknown', { level, section: '', wordCount: 20 }), article('other', { level, section: 'Archives', wordCount: 30 }), article('first', { level, section: first }), article('second', { level, section: second })]
      expect(new Set(selectTaskPair(candidates, context(level)).materials.map((m) => m.id))).toEqual(new Set(['first', 'second']))
      expect(selectTaskPair(candidates.slice(0, 3), context(level)).materials.map((m) => m.id)).not.toContain('unknown')
    }
  })
})

describe('10b C1 requirements and persisted shape', () => {
  const books = ['latelier-a1', 'latelier-a2', 'latelier-b1', 'latelier-b2']
  const chunks = books.map((bookId, i) => ({ id: `chunk-${i}`, level: bookId.slice(-2).toUpperCase(), fr: 'Avec le sourire', zh: '带着微笑', source: { kind: 'textbook', bookId, unit: '1' } }))
  const units = books.map((bookId, i) => ({ bookId, unit: '1', complete: true, exercises: [{ id: `item-${i}`, point: `point-${i}` }] }))
  it('admits studied chunks across all four books and B2 connectors without opening mainline C1', () => {
    expect(LEVELS).toEqual(['A1', 'A2', 'B1', 'B2'])
    expect(levelAllows('C1', 'B2')).toBe(true)
    for (const c of chunks) expect(taskChunks([c], stage(), { units }, records)).toEqual([c])
    const connector = { ...chunks[0], id: 'link', level: 'B2', source: { kind: 'connecteur', group: 'argument' } }
    const future = { ...chunks[0], id: 'future', source: { ...chunks[0].source, unit: '9' } }
    const pruning = [{ action: 'retire', object: { kind: 'chunk', id: chunks[0].id } }, { action: 'remove', object: { kind: 'chunk', id: chunks[1].id } }]
    expect(taskChunks([...chunks, future, connector], stage(), { units, current: { bookId: books[0], unit: '9' } }, { ...records, pruning }).map((c) => c.id)).toEqual(['chunk-2', 'chunk-3', 'link'])
  })
  it('uses repair from any learned unit; otherwise the latest completed B2 unit', () => {
    const older = { ...units[3], unit: '0', exercises: [{ id: 'older', point: 'older' }] }
    const later = { ...units[3], unit: '2', complete: false, exercises: [{ id: 'later', point: 'later' }] }
    const items = [...units, older, later].flatMap((u) => u.exercises), points = items.map((i) => ({ key: i.point, label: '自编语法' }))
    const input = { stage: stage(), position: { units: [...units, older, later], current: later }, items, points, records }
    expect(taskGrammar(input).id).toBe('point-3')
    expect(taskGrammar({ ...input, repair: [{ category: 'repair', object: { id: 'item-0' } }] }).id).toBe('point-0')
    expect(taskGrammar({ ...input, repair: [{ category: 'repair', object: { id: 'later' } }] }).id).toBe('point-3')
    const attempts = [1, 2, 3].map(() => ({ kind: 'first', correct: false, itemId: 'item-1', at: new Date().toISOString() }))
    expect(taskGrammar({ ...input, records: { ...records, attempts } }).id).toBe('point-1')
    expect(taskGrammar({ ...input, position: { units: units.slice(0, 3) } })).toBeUndefined()
  })
  it('takes C1 synthèse and essai from the official grid without copying criteria or fixed values', () => {
    const official = GRIDS.find((g) => g.id === 'c1-2010')
    for (const [purpose, index] of [['retell', 0], ['synthesis', 0], ['imitate', 1]]) {
      expect(taskCriteria('C1', purpose)).toEqual(official.exercises[index].criteria.map((c) => ({ nameFr: c.nameFr, maxPoints: c.max })))
      expect(taskCriteria('C1', purpose).reduce((n, c) => n + c.maxPoints, 0)).toBe(index ? 12 : 13)
    }
  })
  it('accepts 10a rows and requires materialIndex on synthesis answers and replacements', () => {
    const base = { at: '2026-11-06T01:00:00Z', taskId: 'task-00000000-0000-0000-0000-000000000000', ladderId: 'latelier-a1:1', rung: 1 }
    expect(validTaskEvent({ ...base, type: 'answered', attemptId: 'old' })).toBe(true)
    const next = { ...base, ladderId: 'c1:3', rung: 5, type: 'answered', attemptId: 'new' }
    expect(validTaskEvent(next)).toBe(false)
    expect(validTaskEvent({ ...next, materialIndex: 0 })).toBe(true)
    expect(validTaskEvent({ ...next, materialIndex: 2 })).toBe(false)
    expect(validTaskEvent({ ...next, ladderId: 'c1:1', materialIndex: 0 })).toBe(false)
  })
})
