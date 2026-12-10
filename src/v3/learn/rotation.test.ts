import { describe, expect, it } from 'vitest'
import { rotateReviews, ROTATION_RULES } from './rotation'
import { answeredItemStates, itemStates, planSession, pointProgress } from './schedule'
import type { Attempt, BankItem } from './types'
import { activeCore, makeSession, validMainlineEvent, validMainlineHistory } from '@/learn/coreSession.mjs'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import { unitProgress } from '@/learn/mainline.mjs'
import { candidatesFor, taskDescription } from './mainline'
import { registerUnitExerciseSource } from '@/learn/unitExercises.mjs'

const today = '2026-11-05'
const question = (id: string, type: BankItem['type'] = 'choice', extra: Partial<BankItem> = {}): BankItem => ({ id, type, grammarTopic: 'present', point: 'fixture-present',
  level: 'A1', prompt: 'Nora ___ ici.', answer: 'habite', accept: [], options: ['habite', 'habitent'], source: 'authored', explanationZh: '', status: 'online', ...extra })
const x = question('xx'), y = question('yy', 'cloze'), z = question('zz', 'form')
const answer = (itemId = 'xx', at = '2026-11-04T12:00:00', correct = true, extra: Partial<Attempt> = {}): Attempt => ({ itemId, at, correct, answer: 'habite', ms: 100, kind: 'first', sessionId: `s-${at}`, ...extra })
const select = (pool = [x, y, z], attempts = [answer()], extra: Partial<Parameters<typeof rotateReviews>[0]> = {}) => rotateReviews({ pool, attempts, today, reviewIds: ['xx'], itemIds: [], flagged: new Set(), level: 'A1', ...extra })
function history(right: number, total: number) {
  const pool = Array.from({ length: total }, (_, i) => question(`history-${i}`))
  const attempts = pool.map((q, i) => answer(q.id, '2026-11-03T12:00:00', i < right))
  return { pool, attempts }
}

describe('deterministic topic rotation', () => {
  it('switches a due choice to an unseen cloze with fewer than six observations', () => {
    expect(select()).toEqual({ reviewIds: ['yy'], rotations: { yy: { forItemId: 'xx', fromType: 'choice', toType: 'cloze', topic: 'present' } } })
    expect(select()).toEqual(select())
    expect(select([z, y, x])).toEqual(select())
  })
  it('uses the last presented type, including a previous substitute, for the next step', () => {
    const { pool, attempts } = history(6, 6)
    expect(select([x, y, z, ...pool], [...attempts, answer('yy', undefined, true, { rotation: { forItemId: 'xx' } })]).rotations.zz)
      .toEqual({ forItemId: 'xx', fromType: 'cloze', toType: 'form', topic: 'present' })
  })
  it.each([[17, 'form'], [11, 'choice'], [12, 'form']] as const)('handles %s/20 (85 and 60 percent boundaries)', (correct, type) => {
    const { pool, attempts } = history(correct, 20)
    const result = select([question('xx', 'cloze'), y, z, question('aa'), ...pool], attempts)
    expect(Object.values(result.rotations)[0]?.toType).toBe(type)
  })
  it('ignores retries and observations outside the inclusive 14 local-day window', () => {
    const { pool, attempts } = history(0, 6)
    const old = attempts.map((a) => ({ ...a, at: '2026-10-22T23:00:00' }))
    const recent = attempts.map((a) => ({ ...a, at: '2026-10-23T00:00:00' }))
    // Choice has been seen most recently, so the neutral path prefers form over choice.
    const last = answer('history-0')
    const items = [question('xx', 'cloze'), question('aa'), z, ...pool]
    expect(select(items, [...old, last]).reviewIds).toEqual(['zz'])
    expect(select(items, [...recent, last]).reviewIds).toEqual(['aa'])
    expect(select(items, [...recent.map((a) => ({ ...a, kind: 'retry' as const })), last]).reviewIds).toEqual(['zz'])
  })
  it('prefers the least recently presented type, then unseen, oldest and ID', () => {
    expect(select([x, y, z], [answer(), answer('yy', '2026-10-28T12:00:00', true, { rotation: { forItemId: 'xx' } })]).reviewIds).toEqual(['zz'])
    const cloze = question('aa', 'cloze')
    expect(select([x, y, cloze], [answer(), answer('yy', '2026-10-28T12:00:00', true, { rotation: { forItemId: 'owner-old' } })]).reviewIds).toEqual(['aa'])
    expect(select([x, y, cloze], [answer(), answer('yy', '2026-10-27T12:00:00', true, { rotation: { forItemId: 'owner-old' } }),
      answer('aa', '2026-10-28T12:00:00', true, { rotation: { forItemId: 'owner-two' } })]).reviewIds).toEqual(['yy'])
    expect(select([x, y, cloze]).reviewIds).toEqual(['aa'])
  })
  it('falls back to another different type, then the original, including ladder boundaries', () => {
    const { pool, attempts } = history(6, 6)
    expect(select([x, z, ...pool], attempts).reviewIds).toEqual(['zz'])
    expect(select([x, question('yy')]).reviewIds).toEqual(['xx'])
    expect(select([question('xx', 'form'), y, ...pool], attempts).reviewIds).toEqual(['yy'])
    expect(select([question('xx', 'correction'), y]).rotations).toEqual({})
    expect(select([question('xx', 'choice', { grammarTopic: undefined }), y]).rotations).toEqual({})
  })
  it.each(['flagged', 'held', 'level', 'new', 'due', 'owned', 'recent', 'ungradable', 'conjugation', 'writing'])('excludes %s candidates', (reason) => {
    const item = { ...y }, attempts = [answer()]
    const options: Partial<Parameters<typeof rotateReviews>[0]> = {}
    if (reason === 'flagged') options.flagged = new Set(['yy'])
    if (reason === 'held') item.status = 'held'
    if (reason === 'level') item.level = 'B2'
    if (reason === 'new') options.itemIds = ['yy']
    if (reason === 'due') options.reviewIds = ['xx', 'yy']
    if (reason === 'owned') attempts.push(answer('yy', '2026-10-01T12:00:00'))
    if (reason === 'recent') attempts.push(answer('yy', '2026-10-30T12:00:00', true, { rotation: { forItemId: 'other-owner' } }))
    if (reason === 'ungradable') item.answer = ''
    if (reason === 'conjugation') item.id = 'ux-fixture'
    if (reason === 'writing') item.id = 'wc-fixture'
    expect(select([x, item], attempts, options).reviewIds[0]).toBe('xx')
  })
  it('allows substitute-only reuse exactly seven days later; retries reset exposure cooldown', () => {
    const substitute = answer('yy', '2026-10-29T12:00:00', true, { rotation: { forItemId: 'other-owner' } })
    expect(select([x, y], [answer(), substitute]).reviewIds).toEqual(['yy'])
    expect(select([x, y], [answer(), substitute, { ...substitute, kind: 'retry', at: '2026-10-30T12:00:00' }]).reviewIds).toEqual(['xx'])
    expect(ROTATION_RULES.reuseAfterDays).toBe(7)
  })
  it('never assigns the same substitute to two due originals', () => {
    expect(select([x, question('other'), y], [answer()], { reviewIds: ['xx', 'other'] }).reviewIds).toEqual(['yy', 'other'])
  })
})

describe('interval ownership and actual question history', () => {
  it('builds a real candidate list with Y outside the ten new items and freezes it', () => {
    const book = fixtureBook(), records = emptyRecords(), sourceRef = { kind: 'free' as const, id: 'fixture', label: '自编' }
    const items = [x, ...Array.from({ length: 10 }, (_, i) => question(`filler-${i}`, 'cloze', { grammarTopic: undefined })), y]
    const remove = registerUnitExerciseSource('rotation-candidates', () => items.map((item) => ({ ...item, sourceRef })))
    try {
      records.attempts = [answer('xx', undefined, true, { unitRef: { ...book.sourceRef, unit: '0' } })]
      const current = unitProgress(book, book.units[0], [book], records)
      const candidates = candidatesFor(current, records, today)
      expect(candidates.itemIds).toHaveLength(10)
      expect(candidates.itemIds).not.toContain('yy')
      expect(candidates.reviewIds).toEqual(['yy'])
      expect(candidates.rotations?.yy.forItemId).toBe('xx')
      expect(makeSession({ current, records, today, at: `${today}T12:00:00`, candidates })?.tasks[1].rotations).toEqual(candidates.rotations)
    } finally { remove() }
  })
  it('moves only X, counts Y as seen, keeps wrong Y in mistakes and ignores retry scheduling', () => {
    const attempts = [answer(), answer('yy', '2026-11-05T12:00:00', true, { rotation: { forItemId: 'xx' } })]
    expect(itemStates(attempts).get('xx')).toMatchObject({ streak: 2, dueOn: '2026-11-08' })
    expect(itemStates(attempts).has('yy')).toBe(false)
    attempts[1].correct = false
    attempts.push({ ...attempts[1], kind: 'retry', correct: true })
    const states = itemStates(attempts), answered = answeredItemStates(attempts)
    expect(states.get('xx')).toMatchObject({ streak: 0, dueOn: today, attempts: 2 })
    expect(answered.get('yy')?.lastCorrect).toBe(false)
    const plan = { bank: [x, y], points: [], states, answered, today, size: 10, flagged: new Set<string>() }
    expect(planSession({ ...plan, source: { kind: 'mistakes' } }).items.map((q) => q.id)).toEqual(['yy'])
    expect(planSession({ ...plan, source: { kind: 'today' } }).fresh).toBe(0)
    expect(pointProgress([x, y], states, today, new Set(), answered).get(x.point)?.seen).toBe(2)
  })
  it('counts a substitute in its unit even if answered while reviewing a different unit', () => {
    const book = fixtureBook(), records = emptyRecords()
    const sourceRef = { kind: 'free' as const, id: 'fixture', label: '自编' }
    const remove = registerUnitExerciseSource('rotation-counts', () => [{ ...y, sourceRef }])
    try {
      records.attempts = [answer('yy', undefined, true, { rotation: { forItemId: 'xx' }, unitRef: { ...book.sourceRef, unit: '1' } })]
      const current = unitProgress(book, book.units[0], [book], records)
      expect(current.exercisesDone).toBe(1)
      expect(candidatesFor(current, records, today).itemIds).not.toContain('yy')
    } finally { remove() }
  })
  it('freezes the selection across reload/midnight and accepts old events without rotations', () => {
    const book = fixtureBook(), records = emptyRecords(), current = unitProgress(book, book.units[0], [book], records)
    const candidates = select(), start = makeSession({ current, records, today, at: `${today}T12:00:00`, candidates })!
    const saved = JSON.parse(JSON.stringify(start)) as typeof start
    candidates.rotations.yy.topic = 'changed'
    records.mainline = [saved]
    expect(validMainlineEvent(saved)).toBe(true)
    expect(activeCore(records, '2026-11-06', [book])?.tasks[1].rotations?.yy.topic).toBe('present')
    expect(taskDescription(saved.tasks[1])).toContain('到期复习 1 题（其中 1 题换了题型）')
    delete saved.tasks[1].rotations
    expect(validMainlineHistory([saved])).toEqual([saved])
    expect(taskDescription(saved.tasks[1])).not.toContain('其中')
    expect(itemStates([answer()]).get('xx')?.dueOn).toBe(today)
  })
  it('rejects malformed frozen rotations without dropping good old history', () => {
    const book = fixtureBook(), records = emptyRecords(), current = unitProgress(book, book.units[0], [book], records)
    const old = makeSession({ current, records, today, at: `${today}T12:00:00`, candidates: { reviewIds: ['xx'] } })!
    const invalid = { ...old, tasks: old.tasks.map((t) => t.line === 'focus' ? { ...t, rotations: { yy: { forItemId: 'xx', topic: 'present', fromType: 'choice', toType: 'cloze' } } } : t) }
    expect(validMainlineHistory([old, invalid])).toEqual([old])
  })
})
