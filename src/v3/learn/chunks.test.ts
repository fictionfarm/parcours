import { describe, expect, it } from 'vitest'
import { activeRecallClock, chunkInitials, chunkLimitMs, clozeExample, connecteurChunks, exampleParts, eligibleChunks, gradeChunk, hintLeaksAnswer } from '@/learn/chunks.mjs'
import { chunkStates, chunkStats, newChunksToday, planChunks } from './chunks'
import { dailyFluency } from './fluency'
import { itemStates } from './schedule'
import type { Chunk, ChunkRecord } from './types'

const scope = { bookId: 'latelier-a1', unit: '1', level: 'A1' as const, studiedUnits: [{ bookId: 'latelier-a1', unit: '0' }] }
const chunk = (id: string, changes: Partial<Chunk> = {}): Chunk => ({ id, fr: 'Avec le sourire', zh: '带着微笑', level: 'A1', source: { kind: 'connecteur', group: 'authored' }, ...changes })
const record = (chunkId: string, changes: Partial<ChunkRecord> = {}): ChunkRecord => ({ kind: 'chunk', chunkId, source: { kind: 'connecteur', group: 'authored' }, answer: 'Avec le sourire', right: true, inTime: true,
  ms: 2000, limitMs: 6250, retry: false, at: '2026-11-04T12:00:00', sessionId: 'self-authored', ...changes })
const today = '2026-11-05'

describe('authored chunk data and local grading', () => {
  it.each([
    ['alors', 'a…'], ['De plus', 'D… p…'], ['parce que', 'p… q…'],
    ['D’abord', 'D’a…'], ["D'abord", "D'a…"], ['c’est-à-dire', 'c’e…-à-d…'],
    ['c’est‑à‑dire', 'c’e…‑à‑d…'], [' De plus, ', 'D… p…'], ['à', 'à…'], ['E\u0301couter', 'É…'],
    ['Aujourd’hui, on entend souvent dire que', 'A…, o… e… s… d… q…'], ['lorsqu’il', 'l…’i…'], ['J’aime', 'J’a…'],
  ])('gives initials without changing case or joins: %s', (fr, hint) => {
    expect(chunkInitials(fr)).toBe(hint)
  })
  it('derives stable IDs across reorder, capitalization and final punctuation; hints do not affect identity', () => {
    const a = { fr: 'Avec le sourire,', zh: '带着微笑', level: 'A1' }, b = { fr: 'Près d’ici', zh: '附近', level: 'A1' }
    const read = (items: typeof a[]) => connecteurChunks([{ groups: [{ key: 'authored', items }] }])
    expect(read([a, b]).map((c) => c.id)).toEqual(read([b, a]).reverse().map((c) => c.id))
    expect(read([a])[0].id).toBe(read([{ ...a, fr: 'AVEC LE SOURIRE', zh: '微笑着' }])[0].id)
    expect(read([a, a])).toHaveLength(1)
    expect(read([{ ...a, level: 'B1' }, { ...a, level: 'A2' }])[0].level).toBe('A2')
    expect(read([{ ...a, level: 'A2' }, { ...a, level: 'B1' }])[0].level).toBe('A2')
  })
  it('excludes literal answer words but not function words or a substring of another word', () => {
    expect(hintLeaksAnswer({ fr: 'Près de', zh: '用 PRÈS 表示附近' })).toBe(true)
    expect(hintLeaksAnswer({ fr: 'Avoir le temps de', zh: '后接 de 和不定式' })).toBe(false)
    expect(hintLeaksAnswer({ fr: 'Bon', zh: '并非 bonjour 的用法' })).toBe(false)
    expect(eligibleChunks([chunk('leak', { zh: '用 sourire 表示微笑' })], scope)).toEqual([])
  })
  it('masks every literal occurrence, ignores comma/case/apostrophe style, and otherwise uses only Chinese', () => {
    expect(clozeExample({ fr: 'Près d’ici,', exampleFr: "Près d'ici, Lina reste près d’ici." })).toBe('_____, Lina reste _____.')
    expect(clozeExample({ fr: 'Bon', exampleFr: 'Bonjour Lina.' })).toBeUndefined()
    expect(clozeExample({ fr: 'Avec le sourire', exampleFr: 'Nora sourit.' })).toBeUndefined()
    expect(clozeExample({ fr: 'Avec le sourire' })).toBeUndefined()
  })
  it.each(["  PRÈS D'ICI ! ", 'Ｐｒèｓ ｄ’ｉｃｉ！', 'Près d’ici。', 'Pre\u0300s d’ici'])('accepts normalized form %s', (answer) => {
    expect(gradeChunk('Près d’ici', answer)).toEqual({ correct: true })
  })
  it('marks accent-only mistakes wrong and keeps other mistakes distinct', () => {
    expect(gradeChunk('Près d’ici', 'Pres d’ici')).toEqual({ correct: false, nearMiss: 'accents' })
    expect(gradeChunk('Près d’ici', 'loin')).toEqual({ correct: false })
    expect(gradeChunk('Près d’ici', '')).toEqual({ correct: false })
    expect(gradeChunk('Aujourd’hui, on entend souvent dire que', "aujourd'hui on entend souvent dire que")).toEqual({ correct: true })
    expect(gradeChunk('De nos jours,', 'de nos jours')).toEqual({ correct: true })
    expect(gradeChunk('Aujourd’hui, on entend dire que', 'Aujourdhui on entend dire que')).toEqual({ correct: false, nearMiss: 'accents' })
  })
  it('accepts the whole framed sentence when the prompt shows the chunk inside one, and marks the part to type', () => {
    const framed = { fr: 'avoir envie de', exampleFr: 'Ce soir, Lina a envie de lire.' }
    const real = { fr: 'a envie de', exampleFr: 'Ce soir, Lina a envie de lire.' }
    expect(clozeExample(real)).toBe('Ce soir, Lina _____ lire.')
    expect(gradeChunk(real.fr, 'a envie de', real.exampleFr)).toEqual({ correct: true })
    expect(gradeChunk(real.fr, 'ce soir lina a envie de lire', real.exampleFr)).toEqual({ correct: true })
    expect(gradeChunk(real.fr, 'Ce soir, Lina a envie de lire', real.exampleFr)).toEqual({ correct: true })
    expect(gradeChunk('Près d’ici', 'Lina reste pres d’ici.', 'Lina reste près d’ici.')).toEqual({ correct: false, nearMiss: 'accents' })
    expect(gradeChunk(real.fr, 'Ce soir, Lina veut lire.', real.exampleFr)).toEqual({ correct: false })
    // An example that does not frame the chunk (no cloze) is not an accepted answer.
    expect(gradeChunk(framed.fr, framed.exampleFr, framed.exampleFr)).toEqual({ correct: false })
    expect(exampleParts(real)).toEqual({ before: 'Ce soir, Lina ', chunk: 'a envie de', after: ' lire.' })
    expect(exampleParts(framed)).toBeUndefined()
  })
  it('computes the written limit and counts only visible elapsed time, even when initially hidden', () => {
    expect(chunkLimitMs('Près d’ici')).toBe(5500)
    let time = 100
    const clock = activeRecallClock(() => time)
    time = 2100; clock.visibility(true)
    time = 602100; expect(clock.elapsed()).toBe(2000)
    clock.visibility(false); time += 1000; expect(clock.elapsed()).toBe(3000)
    clock.visibility(false); time += 500; expect(clock.elapsed()).toBe(3500)
    const hidden = activeRecallClock(() => time, true)
    time += 10000; expect(hidden.elapsed()).toBe(0)
    hidden.visibility(false); time += 500; expect(hidden.elapsed()).toBe(500)
  })
})

describe('chunk queue, intervals and statistics', () => {
  const unit = (id: string, number: string) => chunk(id, { source: { kind: 'textbook', bookId: 'latelier-a1', unit: number } })
  it('takes due items first, then current unit, completed unit and allowed-level connectors', () => {
    const chunks = [chunk('connector'), unit('studied', '0'), unit('current', '1'), chunk('due'), unit('future', '2'), chunk('too-high', { level: 'A2' })]
    const plan = planChunks({ chunks, records: [record('due')], today, scope })
    expect(plan.items.map((c) => c.id)).toEqual(['due', 'current', 'studied', 'connector'])
    expect(plan).toMatchObject({ due: 1, fresh: 3 })
  })
  it('caps a round at ten, new chunks at five, and counts each newly introduced ID just once across all sessions', () => {
    const chunks = Array.from({ length: 20 }, (_, i) => chunk(`c${i}`))
    const records = Array.from({ length: 7 }, (_, i) => record(`c${i}`))
    expect(planChunks({ chunks, records, today, scope }).items).toHaveLength(10)
    expect(planChunks({ chunks, records: [], today, scope }).fresh).toBe(5)
    const introduced = [record('c1', { at: `${today}T09:00:00` }), record('c1', { at: `${today}T09:10:00`, retry: true }), record('c1', { at: `${today}T10:00:00`, sessionId: 'again' }), record('c2', { at: `${today}T10:00:00` })]
    expect(newChunksToday(introduced, today)).toBe(2)
    expect(planChunks({ chunks, records: introduced, today, scope }).fresh).toBe(3)
    expect(planChunks({ chunks, records: [record('c1'), ...introduced], today, scope }).fresh).toBe(4)
  })
  it('explains unavailable, quota exhausted, future review and due-only empty states', () => {
    expect(planChunks({ chunks: [], records: [], today, scope }).reason).toContain('没有可用')
    const chunks = Array.from({ length: 6 }, (_, i) => chunk(`c${i}`))
    const records = chunks.slice(0, 5).map((c) => record(c.id, { at: `${today}T12:00:00` }))
    expect(planChunks({ chunks, records, today, scope }).reason).toContain('已练满 5')
    expect(planChunks({ chunks: [chunks[0]], records: [records[0]], today, scope }).reason).toContain('还没到')
    expect(planChunks({ chunks, records, today, scope, dueOnly: true }).reason).toBe('今天没有到期语块。')
  })
  it('uses the shared 1, 3, 7, 16, 35-day schedule, resets on slow or wrong answers, and ignores retries', () => {
    const dates = ['2026-11-01', '2026-11-02', '2026-11-05', '2026-11-12', '2026-11-28']
    const next = ['2026-11-02', '2026-11-05', '2026-11-12', '2026-11-28', '2027-01-02']
    const rows: ChunkRecord[] = []
    dates.forEach((date, index) => { rows.push(record('one', { at: `${date}T12:00:00` })); expect(chunkStates(rows).get('one')?.dueOn).toBe(next[index]) })
    for (const failure of [{ right: true, inTime: false }, { right: false, inTime: true }]) {
      const failed = [...rows, record('one', { ...failure, at: '2026-12-01T12:00:00' })]
      expect(chunkStates(failed).get('one')).toMatchObject({ streak: 0, dueOn: '2026-12-01' })
      expect(chunkStates([...failed, record('one', { retry: true, at: '2026-12-01T12:01:00' })])).toEqual(chunkStates(failed))
    }
  })
  it('keeps chunks out of grammar and conjugation counts and calculates a 14-day median without retries', () => {
    const rows = [record('one', { ms: 1000 }), record('two', { ms: 3000 }), record('one', { retry: true, ms: 50000, inTime: false }), record('old', { at: '2026-10-01T12:00:00' })]
    expect(chunkStats(rows, ['one', 'two', 'old'].map((id) => chunk(id)), new Date(`${today}T12:00:00`))).toEqual({ learned: 3, due: 3, medianMs: 2000 })
    expect(dailyFluency(rows).every((day) => day.total === 0)).toBe(true)
    expect(itemStates([]).size).toBe(0)
  })
})
