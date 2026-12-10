import { afterEach, describe, expect, it } from 'vitest'
import { listenedEnough, mainlinePosition, unitProgress } from './mainline.mjs'
import { activeCore, makeSession, sessionProgress } from './coreSession.mjs'
import { registerUnitExerciseSource, unitExerciseSet } from './unitExercises.mjs'
import { emptyRecords, fixtureBook, fixtureBooks } from './mainlineFixture'
import { levelOf } from './unitSteps.mjs'
import { candidatesFor } from '../v3/learn/mainline'
import { calculateTodayPlan } from '../v3/learn/useTodayPlan'
import { QUANTITIES } from '../v3/learn/quantities'
import type { LearnRecords } from '../v3/learn/types'
import type { Textbook } from '../v3/textbook/types'

const unregister: (() => void)[] = []
afterEach(() => { unregister.splice(0).forEach((remove) => remove()) })

const at = '2026-10-29T10:00:00.000Z', today = '2026-10-29'
const visit = (book: Textbook, count: number, records: LearnRecords) => {
  records.textbook!.push(...book.pages.slice(0, count).map((p) => ({ type: 'page-view' as const, sourceRef: p.sourceRef, sessionId: 'read', at })))
}
function finishUnit(book: Textbook, unit: string, records: LearnRecords) {
  const ref = { ...book.sourceRef, unit }
  const pages = book.pages.filter((p) => p.sourceRef.unit === unit)
  records.textbook!.push(...pages.map((p) => ({ type: 'page-view' as const, sourceRef: p.sourceRef, sessionId: 'read', at })))
  records.mainline!.push({ type: 'listened', sourceRef: { ...ref, media: `audio-${unit}` }, at, sessionId: 'audio', played: 8, duration: 10 })
  records.attempts.push(...unitExerciseSet(book.id, unit, levelOf(book.id)).map((item) => ({ at, sessionId: 'exercise', sourceRef: item.sourceRef, unitRef: ref, kind: 'first' as const, itemId: item.id, answer: item.answer, ms: 100, correct: true })))
  records.writing.push({ kind: 'piece', at, sessionId: 'write', sourceRef: ref, mode: 'daily', sujetId: 'test', text: 'Bonjour.', words: 40, seconds: 1, provider: 'codex', corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } })
  records.speaking.push({ kind: 'debate', at, sessionId: 'speak', sourceRef: ref, documentId: 'test', seconds: 60, transcript: 'Bonjour.', recognized: null, structure: null, followUps: [] })
  records.fluency.push({ kind: 'round-complete', at, sessionId: 'fluency', sourceRef: ref, count: 10 })
  const activityId = `quiz-${book.id}-${unit}`
  records.mainline!.push({ type: 'quiz-started', at, sessionId: activityId, activityId, sourceRef: ref, itemIds: Array.from({ length: 20 }, (_, i) => `authored-quiz-${i}`) },
    { type: 'quiz-finished', at, sessionId: activityId, activityId, sourceRef: ref, correct: 16, total: 20, passed: true })
}
describe('mainline position from records', () => {
  it('starts at A1 U0 and never skips a missing book or introductory unit', () => {
    expect(mainlinePosition(fixtureBooks(), emptyRecords()).current).toMatchObject({ bookId: 'latelier-a1', unit: '0', nextStep: { id: 'input' } })
    expect(mainlinePosition([fixtureBook('latelier-a2')]).missingBook).toBe('latelier-a1')
    expect(mainlinePosition([fixtureBook('latelier-a1', ['1'])]).missingBook).toBe('latelier-a1')
  })
  it('unlocks output at half of page and audio input, not from unrelated practice', () => {
    const books = fixtureBooks(), records = emptyRecords()
    visit(books[0], 2, records)
    expect(mainlinePosition(books, records).current?.unlocked).toBe(false)
    records.mainline!.push({ type: 'listened', at, sessionId: 'audio', sourceRef: { ...books[0].sourceRef, media: 'audio-0' } })
    const current = mainlinePosition(books, records).current!
    expect(current.unlocked).toBe(true)
    expect(current.steps.find((s) => s.id === 'input')?.status).toBe('active')
    expect(current.steps.find((s) => s.id === 'quiz')).toMatchObject({ status: 'locked' })
  })
  it('requires both writing and speaking, advances in order, and rereading never rewinds', () => {
    const books = fixtureBooks(), records = emptyRecords()
    finishUnit(books[0], '0', records)
    const speech = records.speaking.pop()!
    expect(mainlinePosition(books, records).current?.unit).toBe('0')
    records.speaking.push(speech)
    expect(mainlinePosition(books, records).current?.unit).toBe('1')
    visit(books[0], 1, records)
    expect(mainlinePosition(books, records).current?.unit).toBe('1')
    finishUnit(books[0], '1', records)
    expect(mainlinePosition(books, records).current).toMatchObject({ bookId: 'latelier-a2', unit: '0' })
  })
  it('does not invent exercises when unit mappings or providers are missing', () => {
    const book = fixtureBook('latelier-a1', ['7'])
    const current = unitProgress(book, book.units[0], [book], emptyRecords())
    expect(current.exercises).toEqual([])
    expect(current.steps[1]).toMatchObject({ status: 'not-applicable', reason: '本单元尚无可用练习，等待题库接入。' })
  })
  it('a unit without exercises or vocabulary pages completes once the other steps are done, and the mainline moves on', () => {
    // With an empty grammar bank, B1 unit 1 has no registered exercises and no Mémo section: focus and vocabulary are not applicable.
    const books = [fixtureBook('latelier-a1', ['0']), fixtureBook('latelier-a2', ['0']), fixtureBook('latelier-b1', ['1', '2'])]
    const records = emptyRecords(), b1 = books[2]
    finishUnit(books[0], '0', records); finishUnit(books[1], '0', records)
    const before = mainlinePosition(books, records, []).current!
    expect(before).toMatchObject({ bookId: 'latelier-b1', unit: '1', complete: false, nextStep: { id: 'input' } })
    expect(before.steps.find((s) => s.id === 'focus')).toMatchObject({ status: 'not-applicable' })
    expect(before.steps.find((s) => s.id === 'vocabulary')).toMatchObject({ status: 'not-applicable', reason: '本单元没有词汇页。' })
    const ref = { ...b1.sourceRef, unit: '1' }
    records.textbook!.push(...b1.pages.filter((p) => p.sourceRef.unit === '1').map((p) => ({ type: 'page-view' as const, sourceRef: p.sourceRef, sessionId: 'read', at })))
    records.mainline!.push({ type: 'listened', sourceRef: { ...ref, media: 'audio-1' }, at, sessionId: 'audio', played: 8, duration: 10 })
    expect(mainlinePosition(books, records, []).current).toMatchObject({ unit: '1', nextStep: { id: 'output' } })
    records.writing.push({ kind: 'piece', at, sessionId: 'write', sourceRef: ref, mode: 'daily', sujetId: 'test', text: 'Bonjour.', words: 40, seconds: 1, provider: 'codex', corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } })
    records.speaking.push({ kind: 'debate', at, sessionId: 'speak', sourceRef: ref, documentId: 'test', seconds: 60, transcript: 'Bonjour.', recognized: null, structure: null, followUps: [] })
    expect(mainlinePosition(books, records, []).current).toMatchObject({ unit: '1', nextStep: { id: 'fluency' } })
    records.fluency.push({ kind: 'round-complete', at, sessionId: 'fluency', sourceRef: ref, count: 10 })
    const done = mainlinePosition(books, records, [])
    const unit1 = done.units.find((u) => u.bookId === 'latelier-b1' && u.unit === '1')!
    expect(unit1).toMatchObject({ complete: true, prerequisitesComplete: true })
    expect(unit1.steps.map((s) => s.status)).toEqual(['complete', 'not-applicable', 'not-applicable', 'complete', 'complete', 'not-applicable'])
    expect(done.current).toMatchObject({ bookId: 'latelier-b1', unit: '2', nextStep: { id: 'input' } })
  })
  it('vocabulary pages that exist must still be viewed; A1/A2 vocabulary stays merged into input', () => {
    const book = fixtureBook('latelier-b1', ['1'])
    book.units[0].sections = [{ title: 'Mémo', startPage: 4, endPage: 4 }]
    expect(unitProgress(book, book.units[0], [book], emptyRecords()).steps.find((s) => s.id === 'vocabulary')?.status).toBe('pending')
    const a1 = fixtureBook('latelier-a1', ['0'])
    expect(unitProgress(a1, a1.units[0], [a1], emptyRecords()).steps.find((s) => s.id === 'vocabulary')?.status).toBe('pending')
  })
  it('assigns B sections and requires every registered unit exercise, across sessions', () => {
    const book = fixtureBook('latelier-b1', ['1'])
    book.units[0].sections = [{ title: 'Situation 1', startPage: 2, endPage: 2 }, { title: 'La fabrique', startPage: 3, endPage: 3 }, { title: 'Mémo', startPage: 4, endPage: 4 }, { title: 'Mission', startPage: 5, endPage: 5 }]
    const records = emptyRecords(), bank = Array.from({ length: 10 }, (_, i) => ({ id: `test-${i}`, level: 'B1' as const, point: '', type: 'form' as const, prompt: '', answer: 'suis', accept: [], explanationZh: '', source: '', sourceRef: { kind: 'book' as const, id: 'invented', label: 'Inventé' } }))
    unregister.push(registerUnitExerciseSource('test-b1', ({ book: id, unit }) => id === book.id && unit === '1' ? bank : []))
    const get = () => unitProgress(book, book.units[0], [book], records, bank)
    expect(get()).toMatchObject({ inputPages: [{ page: 2 }], focusPages: [{ page: 3 }], vocabularyPages: [{ page: 4 }], outputPages: [{ page: 5 }] })
    records.attempts = bank.map((i) => ({ at, sessionId: `group-${i.id}`, sourceRef: i.sourceRef, unitRef: { ...book.sourceRef, unit: '1' }, kind: 'first', itemId: i.id, answer: 'x', ms: 1, correct: false }))
    expect(get().steps[1].status).toBe('complete')
    records.attempts.pop()
    expect(get().steps[1].status).toBe('active')
  })
  it.each([[79.99, 100, false], [80, 100, true], [100, 100, true], [0, 0, false], [Infinity, 1, false]])('80 percent: %s / %s', (played, duration, done) => {
    expect(listenedEnough(played, duration)).toBe(done)
  })
})
describe('fixed core and level quantities', () => {
  it('selects the next two unread pages and retains unfinished tasks tomorrow', () => {
    const books = fixtureBooks(), records = emptyRecords(), current = mainlinePosition(books, records).current!
    const selection = makeSession({ current, records, today, at, candidates: candidatesFor(current, records, today) })!
    expect(selection.tasks[0].pages.map((p) => p.page)).toEqual([2, 3])
    records.mainline!.push(selection)
    visit(books[0], 1, records)
    expect(activeCore(records, '2026-10-30')?.tasks[0].pages.map((p) => p.page)).toEqual([2, 3])
    expect(activeCore(records, '2026-10-30')?.tasks[2].kind).toBe('writing')
    expect(sessionProgress(selection, records).done).toBe(0)
  })
  it('does not count a page as input finished until every attached audio is heard', () => {
    const books = fixtureBooks(), records = emptyRecords(), current = mainlinePosition(books, records).current!
    const selection = makeSession({ current, records, today, at, candidates: candidatesFor(current, records, today) })!
    visit(books[0], 2, records)
    expect(sessionProgress(selection, records).tasks[0].done).toBe(false)
    records.mainline!.push({ type: 'listened', sessionId: 'audio', at, sourceRef: { ...current.sourceRef, media: 'audio-0' } })
    expect(sessionProgress(selection, records).tasks[0].done).toBe(true)
  })
  it('rotates output and fluency for the next core; completed units are not pre-read in extras', () => {
    const books = fixtureBooks(), records = emptyRecords(), current = mainlinePosition(books, records).current!
    const first = makeSession({ current, records, today, at, candidates: candidatesFor(current, records, today) })!
    records.mainline!.push(first)
    const next = makeSession({ current, records, today: '2026-10-30', at, candidates: candidatesFor(current, records, today) })!
    expect(next.tasks[2].kind).toBe('speaking'); expect(next.tasks[3].kind).toBe('conjugation')
    visit(books[0], 4, records)
    records.mainline!.push({ type: 'listened', sessionId: 'audio', at, sourceRef: { ...current.sourceRef, media: 'audio-0' } })
    const unlocked = mainlinePosition(books, records).current!
    const extra = makeSession({ current: unlocked, records, today, at, candidates: candidatesFor(unlocked, records, today), mode: 'extra' })!
    expect(extra.tasks[3].kind).toBe('retell')
    expect(extra.tasks[0].kind).toBe('textbook-listening')
    expect(extra.sourceRef.unit).toBe('0')
  })
  it('ignores every legacy minute setting without mutating it', () => {
    for (const dailyMinutes of [15, 25, 35] as const) {
      const records = emptyRecords(); records.settings.dailyMinutes = dailyMinutes
      const plan = calculateTodayPlan(records, today, fixtureBooks())
      expect(plan.tasks[2]).toMatchObject({ kind: 'writing', words: 40 })
      expect(plan.tasks[3]).toMatchObject({ kind: 'conjugation', count: 10, tenses: ['présent'] })
      expect(records.settings.dailyMinutes).toBe(dailyMinutes)
    }
    expect(Object.values(QUANTITIES).map((q) => [q.grammar, q.words, q.speakingSeconds, q.paragraphs])).toEqual([[10, 40, 60, 2], [10, 80, 120, 3], [10, 160, 180, 4], [10, 250, 240, 5]])
  })
})
describe('start level (设置 › 主线起点)', () => {
  const startAt = (level: 'A1' | 'A2' | 'B1' | 'B2' | undefined) => {
    const records = emptyRecords()
    if (level) records.settings.startLevel = level
    return records
  }
  it('an archive without a start level, or with an invalid one, starts at A1 U0 exactly as before', () => {
    const books = fixtureBooks()
    const before = mainlinePosition(books, emptyRecords())
    expect(mainlinePosition(books, startAt(undefined))).toEqual(before)
    const invalid = emptyRecords(); (invalid.settings as Record<string, unknown>).startLevel = 'C2'
    expect(mainlinePosition(books, invalid)).toEqual(before)
    expect(mainlinePosition(books, startAt('A1'))).toEqual(before)
    expect(before.units.some((unit) => unit.skipped)).toBe(false)
  })
  it.each([['A2', 'latelier-a2', '0'], ['B1', 'latelier-b1', '0'], ['B2', 'latelier-b2', '1']] as const)('starting at %s opens %s unit %s; earlier units are skipped, not done', (level, bookId, unit) => {
    const books = fixtureBooks(), records = startAt(level)
    const position = mainlinePosition(books, records)
    expect(position.current).toMatchObject({ bookId, unit, complete: false, nextStep: { id: 'input' } })
    const earlier = position.units.filter((u) => levelOf(u.bookId) < level)
    expect(earlier.length).toBeGreaterThan(0)
    expect(earlier.every((u) => u.skipped && !u.complete)).toBe(true)
    expect(position.units.filter((u) => u.skipped).every((u) => levelOf(u.bookId) < level)).toBe(true)
    // Nothing is written: the records are exactly the empty archive plus the setting.
    expect(records).toEqual({ ...emptyRecords(), settings: { startLevel: level } })
  })
  it('a missing book below the start level does not hold the main line', () => {
    const records = startAt('B1')
    expect(mainlinePosition([fixtureBook('latelier-b1')], records).current).toMatchObject({ bookId: 'latelier-b1', unit: '0' })
    expect(mainlinePosition([fixtureBook('latelier-a2')], records).missingBook).toBe('latelier-b1')
  })
  it('units already finished below the start stay complete; a skipped unit can still be studied and completed', () => {
    const books = fixtureBooks(), records = startAt('A2')
    finishUnit(books[0], '0', records)
    const position = mainlinePosition(books, records)
    expect(position.units.find((u) => u.bookId === 'latelier-a1' && u.unit === '0')).toMatchObject({ complete: true })
    expect(position.units.find((u) => u.bookId === 'latelier-a1' && u.unit === '0')?.skipped).toBeUndefined()
    expect(position.units.find((u) => u.bookId === 'latelier-a1' && u.unit === '1')).toMatchObject({ skipped: true, complete: false })
    expect(position.current).toMatchObject({ bookId: 'latelier-a2', unit: '0' })
    finishUnit(books[0], '1', records)
    expect(mainlinePosition(books, records).units.filter((u) => u.bookId === 'latelier-a1').every((u) => u.complete && !u.skipped)).toBe(true)
  })
  it('moving the start up drops an unfinished core session in a skipped unit; today plans the new start', () => {
    const books = fixtureBooks(), records = emptyRecords()
    const plan = calculateTodayPlan(records, today, books)
    records.mainline!.push(makeSession({ current: plan.position.current!, records, today, at, candidates: plan.model!.candidates! })!)
    expect(calculateTodayPlan(records, today, books).model?.current).toMatchObject({ bookId: 'latelier-a1', unit: '0' })
    records.settings.startLevel = 'B1'
    const moved = calculateTodayPlan(records, today, books)
    expect(moved.model?.core).toBeUndefined()
    expect(moved.model?.current).toMatchObject({ bookId: 'latelier-b1', unit: '0' })
    // Back to A1: the unfinished session is the main line's again.
    records.settings.startLevel = 'A1'
    expect(calculateTodayPlan(records, today, books).model?.core?.sourceRef).toMatchObject({ id: 'latelier-a1', unit: '0' })
  })
  it('moving the start down leaves an unfinished core in a later book; today plans the new start', () => {
    const books = fixtureBooks(), records = startAt('B1')
    const plan = calculateTodayPlan(records, today, books)
    expect(plan.model?.current).toMatchObject({ bookId: 'latelier-b1', unit: '0' })
    records.mainline!.push(makeSession({ current: plan.position.current!, records, today, at, candidates: plan.model!.candidates! })!)
    expect(calculateTodayPlan(records, today, books).model?.core?.sourceRef).toMatchObject({ id: 'latelier-b1', unit: '0' })
    records.settings.startLevel = 'A2'
    const moved = calculateTodayPlan(records, today, books)
    expect(moved.model?.core).toBeUndefined()
    expect(moved.model?.current).toMatchObject({ bookId: 'latelier-a2', unit: '0' })
    expect(records.mainline).toHaveLength(1)
  })
  it('the main line is complete after the last B2 unit, whatever the start', () => {
    const books = [fixtureBook('latelier-b2', ['1'])], records = startAt('B2')
    finishUnit(books[0], '1', records)
    expect(mainlinePosition(books, records)).toMatchObject({ current: undefined, complete: true })
  })
})
