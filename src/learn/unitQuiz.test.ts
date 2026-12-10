import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { selectQuizItems, quizProgress, quizState, validQuizEvent, quizStatusLabel } from './unitQuiz.mjs'
import { createUnitExerciseRegistry, registerUnitExerciseSource, unitExerciseSet } from './unitExercises.mjs'
import { mainlinePosition, unitProgress } from './mainline.mjs'
import { emptyRecords } from './mainlineFixture'
import { addQuizPolicy, completeQuizPrerequisites, quizAnswers, quizAt, quizFixture, quizItems, quizRef, quizStart } from './unitQuizFixture'
import { calculateTodayPlan } from '../v3/learn/useTodayPlan'
import { itemStates } from '../v3/learn/schedule'
import { makeSession, validMainlineHistory, taskDone, sessionProgress } from './coreSession.mjs'

const removes: (() => void)[] = []
afterEach(() => removes.splice(0).forEach((remove) => remove()))
function setup(items = quizItems(72)) {
  const registry = createUnitExerciseRegistry()
  registry.register('invented', () => items)
  const fixture = quizFixture(items), { book, records } = fixture
  const options = { registry, syllabi: [], today: '2026-10-29' }
  return { ...fixture, registry, options, get: () => unitProgress(book, book.units[0], [book], records, [], options) }
}
describe('quiz selection', () => {
  it('fills unseen → ever wrong → correct and mixes sources within each tier', () => {
    const items = quizItems(30), attempts = quizAnswers({ ...quizStart(items), itemIds: items.slice(5).map((i) => i.id) }, 20)
    const ids = selectQuizItems(items, attempts, { seed: 'round-1' })
    expect(new Set(ids)).toHaveLength(20)
    expect(new Set(ids.slice(0, 5))).toEqual(new Set(items.slice(0, 5).map((i) => i.id)))
    expect(new Set(ids.slice(5, 10))).toEqual(new Set(items.slice(25).map((i) => i.id)))
    expect(new Set(ids.map((id) => items.find((i) => i.id === id)!.source)).size).toBe(3)
  })
  it('fills ten non-conjugation items with ten conjugations, without duplicate IDs', () => {
    const items = quizItems(40).map((item, i) => i < 30 ? { ...item, exerciseKind: 'conjugation' as const, source: 'conjugation' } : item)
    const ids = selectQuizItems(items)
    expect(ids).toHaveLength(20)
    expect(ids.filter((id) => items.find((i) => i.id === id)!.exerciseKind === 'conjugation')).toHaveLength(10)
    expect(selectQuizItems([...items, ...items])).toEqual(ids)
    expect(selectQuizItems([], [])).toEqual([])
  })
  it('keeps the four-conjugation cap when thirty other items are available, even if only conjugations are unseen', () => {
    const other = quizItems(30), conjugations = unitExerciseSet('latelier-a1', '0', 'A1')
    const attempts = quizAnswers({ ...quizStart(other), itemIds: other.map((i) => i.id) }, 30)
    const ids = selectQuizItems([...conjugations, ...other], attempts)
    expect(ids).toHaveLength(20)
    expect(ids.filter((id) => conjugations.some((i) => i.id === id))).toHaveLength(4)
    expect(selectQuizItems(other)).toHaveLength(20)
  })
  it('counts only distinct, unflagged non-conjugation items when filling a shortage', () => {
    const other = quizItems(20), conjugations = unitExerciseSet('latelier-a1', '0', 'A1')
    const ids = selectQuizItems([...other, ...other, ...conjugations], [], { flaggedIds: other.slice(10).map((i) => i.id) })
    expect(ids).toHaveLength(16)
    expect(ids.filter((id) => conjugations.some((i) => i.id === id))).toHaveLength(6)
  })
  it('uses the oldest correct items first and excludes flagged items', () => {
    const items = quizItems(30).map((item) => ({ ...item, source: 'grammar', sourceRef: { kind: 'free' as const, id: 'grammar', label: '自编' } }))
    const attempts = items.map((item, i) => ({ ...quizAnswers(quizStart(), 20)[0], itemId: item.id, at: `2026-10-${String(30 - i).padStart(2, '0')}T10:00:00Z`, correct: true }))
    expect(selectQuizItems(items, attempts, { flaggedIds: ['quiz-item-29'] })).toEqual(items.slice(9, 29).reverse().map((i) => i.id))
  })
  it('prioritizes the last quiz mistakes after unseen items, even after a successful review', () => {
    const items = quizItems(), start = { ...quizStart(items), itemIds: items.map((i) => i.id) }, attempts = quizAnswers(start, 30)
    attempts[4].correct = false
    const ids = selectQuizItems(items, attempts, { wrongIds: ['quiz-item-29'] })
    expect(ids.slice(0, 2)).toEqual(['quiz-item-29', 'quiz-item-4'])
    expect(selectQuizItems(items, [], { seed: 'round-1' })).not.toEqual(selectQuizItems(items, [], { seed: 'round-2' }))
  })
})
describe('quiz progress and completion', () => {
  it.each([4, 5])('offers all six conjugation items and scores %s/6 at the 80 percent boundary', (correct) => {
    // The quiz fixture finishes on 2026-10-29; a retake opens the next calendar day.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-29T18:00:00'))
    onTestFinished(() => { vi.useRealTimers() })
    const items = unitExerciseSet('latelier-a1', '0', 'A1')
    expect(items).toHaveLength(6)
    expect(items.every((i) => i.exerciseKind === 'conjugation')).toBe(true)
    const { book, records } = quizFixture(items)
    const get = () => unitProgress(book, book.units[0], [book], records)
    const ids = selectQuizItems(items, records.attempts)
    expect(ids).toHaveLength(6)
    expect(get().quiz).toMatchObject({ canStart: true, total: 6, notApplicable: false })
    expect(calculateTodayPlan(records, '2026-10-29', [book]).tasks[1].description).toBe('单元测验 · 6 题')
    const start = { ...quizStart(items), itemIds: ids }
    records.mainline!.push(start)
    records.attempts.push(...quizAnswers(start, correct))
    const result = quizProgress(start, records)
    expect(result).toMatchObject({ correct, total: 6, complete: true, passed: correct === 5 })
    records.mainline!.push({ type: 'quiz-finished', at: quizAt, sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct, total: 6, passed: result.passed })
    expect(get().complete).toBe(correct === 5)
    expect(quizStatusLabel(get().quiz)).toBe(correct === 5 ? '已通过（最好成绩 5/6）' : '未通过（上次 4/6，明天可重测）')
  })
  it('marks a three-item unit not applicable and completes it only after all five prerequisites', () => {
    const { get, records, book, options } = setup(quizItems(3))
    expect(get()).toMatchObject({ complete: true, quiz: { notApplicable: true, canStart: false, passed: false } })
    expect(get().steps[5]).toMatchObject({ status: 'not-applicable', reason: '本单元题目不足 5 道，不设测验' })
    expect(quizStatusLabel(get().quiz)).toBe('不适用')
    expect(mainlinePosition([book], records, [], options).current?.unit).toBe('1')
    expect(records.mainline!.some((e) => e.type === 'quiz-started')).toBe(false)
    records.speaking = []
    expect(get()).toMatchObject({ complete: false, quiz: { notApplicable: true, canStart: false } })
  })
  it('releases an unfinished old core when a unit has only three eligible items', () => {
    const items = unitExerciseSet('latelier-a1', '0', 'A1'), { book, records } = quizFixture(items)
    const current = mainlinePosition([book], records).current!
    records.mainline!.push(makeSession({ current, records, today: '2026-10-29', at: quizAt, candidates: {} })!)
    records.flags = items.slice(3).map((i) => ({ itemId: i.id, at: quizAt, answer: 'faux' }))
    expect(calculateTodayPlan(records, '2026-10-29', [book]).model?.current?.unit).toBe('1')
  })
  it('keeps frozen and passed twenty-item quizzes valid when the available pool shrinks', () => {
    const { records } = setup(), start = quizStart()
    records.mainline!.push(start)
    expect(quizState(quizRef, records, '2026-10-29', true, false, 3)).toMatchObject({ active: start, total: 20, notApplicable: false })
    records.mainline!.push({ type: 'quiz-finished', at: quizAt, sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct: 16, total: 20, passed: true })
    expect(quizStatusLabel(quizState(quizRef, records, '2026-10-29', true, false, 3))).toBe('已通过（最好成绩 16/20）')
  })
  it('reports the best percentage with its own denominator when retakes have different sizes', () => {
    const { records } = setup(), first = quizStart()
    const second = { ...quizStart(quizItems(6)), activityId: 'quiz-second' }
    records.mainline!.push(first, { type: 'quiz-finished', at: quizAt, sessionId: first.sessionId, activityId: first.activityId, sourceRef: quizRef, correct: 15, total: 20, passed: false },
      second, { type: 'quiz-finished', at: quizAt, sessionId: second.sessionId, activityId: second.activityId, sourceRef: quizRef, correct: 5, total: 6, passed: true })
    expect(quizStatusLabel(quizState(quizRef, records))).toBe('已通过（最好成绩 5/6）')
  })
  it('opens only after all five prerequisites, without completing the unit', () => {
    const { records, get } = setup()
    expect(get()).toMatchObject({ prerequisitesComplete: true, complete: false, quiz: { canStart: true }, nextStep: { id: 'quiz' } })
    const speech = records.speaking.pop()!
    expect(get().quiz.canStart).toBe(false)
    records.speaking.push(speech)
    records.attempts = records.attempts.slice(0, 59)
    expect(get().quiz.canStart).toBe(false)
    expect(get().focusTarget).toBe(60)
  })
  it.each([15, 16])('scores %s/20 using only the first saved answer and keeps wrong items in review', (correct) => {
    const { records, get } = setup(), start = quizStart()
    records.mainline!.push(start)
    records.attempts.push(...quizAnswers(start, correct))
    records.attempts.push({ ...quizAnswers(start, 20)[19], correct: true }, { ...quizAnswers(start, 20)[19], kind: 'retry' })
    const result = quizProgress(start, records)
    expect(result).toMatchObject({ correct, total: 20, complete: true, passed: correct === 16 })
    records.mainline!.push({ type: 'quiz-finished', at: quizAt, sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct, total: 20, passed: result.passed })
    expect(get().complete).toBe(correct === 16)
    expect(itemStates(quizAnswers(start, correct)).get(start.itemIds[19])?.dueOn).toBe('2026-10-29')
  })
  it('resumes frozen IDs without counting unrelated activities or retry answers', () => {
    const { records } = setup(), start = quizStart(), frozen = [...start.itemIds]
    records.mainline!.push(start)
    records.attempts.push(...quizAnswers(start, 4).slice(0, 4), { ...quizAnswers(start, 20)[4], activityId: 'other' }, { ...quizAnswers(start, 20)[5], kind: 'retry' })
    expect(quizProgress(start, records).remainingIds).toEqual(frozen.slice(4))
    expect(quizState(quizRef, records, '2026-10-30', true).active?.itemIds).toEqual(frozen)
  })
  it('blocks same-day retakes and opens them the next local day', () => {
    const { records } = setup(), start = quizStart()
    records.mainline!.push(start, { type: 'quiz-finished', at: '2026-10-29T23:59:00', sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct: 15, total: 20, passed: false })
    expect(quizState(quizRef, records, '2026-10-29', true).canStart).toBe(false)
    expect(quizState(quizRef, records, '2026-10-30', true).canStart).toBe(true)
    expect(quizStatusLabel(quizState(quizRef, records, '2026-10-29', true))).toContain('明天可重测')
  })
  it('preserves only units completed before the old-history boundary, even when an optional quiz fails', () => {
    const { book, items, options } = setup(), records = emptyRecords()
    completeQuizPrerequisites(records, items)
    addQuizPolicy(records)
    const start = quizStart()
    records.mainline!.push(start, { type: 'quiz-finished', at: quizAt, sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct: 0, total: 20, passed: false })
    const progress = unitProgress(book, book.units[0], [book], records, [], options)
    expect(progress).toMatchObject({ complete: true, legacyComplete: true, quiz: { optional: true } })
    expect(mainlinePosition([book], records, [], options).current?.unit).toBe('1')
    const { records: newRecords } = setup()
    expect(unitProgress(book, book.units[0], [book], newRecords, [], options).complete).toBe(false)
  })
  it('switches Today to quiz, then exact mistakes, then the next unit even with an unfinished old core', () => {
    const items = quizItems(72)
    removes.push(registerUnitExerciseSource('quiz-test', () => items))
    const { book, records } = quizFixture(unitExerciseSet('latelier-a1', '0', 'A1'))
    const current = mainlinePosition([book], records).current!
    records.mainline!.push(makeSession({ current, records, today: '2026-10-29', at: quizAt, candidates: {} })!)
    expect(calculateTodayPlan(records, '2026-10-29', [book]).tasks[1]).toMatchObject({ kind: 'quiz', description: '单元测验 · 20 题', available: true, saved: true })
    const start = quizStart(items)
    records.mainline!.push(start)
    records.attempts.push(...quizAnswers(start, 15))
    records.mainline!.push({ type: 'quiz-finished', at: quizAt, sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct: 15, total: 20, passed: false })
    expect(calculateTodayPlan(records, '2026-10-29', [book]).tasks[1]).toMatchObject({ kind: 'quiz-review', description: '复习测验错题 5 道' })
    expect(calculateTodayPlan(records, '2026-10-30', [book]).tasks[1].kind).toBe('quiz')
    const second = { ...start, sessionId: 'quiz-next', activityId: 'quiz-next' }
    records.mainline!.push(second, { type: 'quiz-finished', at: quizAt, sessionId: second.sessionId, activityId: second.activityId, sourceRef: quizRef, correct: 16, total: 20, passed: true })
    expect(calculateTodayPlan(records, '2026-10-30', [book]).model?.current?.unit).toBe('1')
  })
  it('rejects malformed quiz rows rather than completing units from truncated records', () => {
    expect(validQuizEvent(quizStart())).toBe(true)
    expect(validQuizEvent({ ...quizStart(), itemIds: Array(20).fill('duplicate') })).toBe(false)
    expect(validQuizEvent({ type: 'quiz-finished', ...quizRef, correct: 15, passed: true })).toBe(false)
  })
  it.each([4, 5, 20, 21])('validates start and finish size %s, integer scores and pass threshold', (total) => {
    const start = { ...quizStart(), itemIds: quizItems(total).map((i) => i.id) }, valid = total >= 5 && total <= 20
    const correct = Math.ceil(total * 4 / 5)
    const finish = { ...start, type: 'quiz-finished', total, correct, passed: true }
    expect(validQuizEvent(start)).toBe(valid)
    expect(validQuizEvent(finish, start)).toBe(valid)
    expect(validQuizEvent({ ...finish, correct: correct - 1, passed: false }, start)).toBe(valid)
    expect(validQuizEvent({ ...finish, correct: correct - 1 }, start)).toBe(false)
    expect(validQuizEvent({ ...finish, correct: 1.5 }, start)).toBe(false)
  })
  it('rejects missing starts and mismatched totals or units without completing the unit or task', () => {
    const { records, get } = setup(), start = quizStart(quizItems(6))
    const finish = { type: 'quiz-finished' as const, at: quizAt, sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct: 16, total: 20, passed: true }
    expect(validMainlineHistory([finish])).toEqual([])
    expect(validMainlineHistory([start, finish])).toEqual([start])
    expect(validQuizEvent({ ...finish, correct: 5, total: 6, sourceRef: { ...quizRef, unit: '1' } }, start)).toBe(false)
    records.mainline!.push(start, finish)
    expect(get().complete).toBe(false)
    const task = makeSession({ current: get(), records, today: '2026-10-29', at: quizAt, candidates: {} })!.tasks[1]
    expect(taskDone({ ...task, kind: 'quiz' }, records)).toBe(false)
    expect(validMainlineHistory([start, { ...finish, correct: 5, total: 6 }])).toHaveLength(2)
  })
  it('completes the core when the quiz is passed in a session whose frozen focus was a due grammar review', () => {
    const { records, get, book, options } = setup()
    expect(get()).toMatchObject({ prerequisitesComplete: true, complete: false })
    const at = '2026-10-29T11:00:00.000Z'
    const session = makeSession({ current: get(), records, today: '2026-10-29', at, candidates: { reviewIds: ['quiz-item-1'], writing: { itemId: 'invented-write' } } })!
    expect(session.tasks[1]).toMatchObject({ kind: 'grammar', reviewIds: ['quiz-item-1'] })
    records.mainline!.push(session)
    const progress = () => sessionProgress(session, records, [book], options)
    expect(progress().tasks[1]).toMatchObject({ kind: 'quiz', done: false })
    // Finish every other line of this core session.
    for (const task of session.tasks) {
      if (task.kind === 'relisten') records.mainline!.push({ type: 'listened', at: '2026-10-29T11:05:00.000Z', sessionId: session.sessionId, sourceRef: { ...quizRef, media: task.media[0].id }, played: 60, duration: 60 })
      if (task.kind === 'textbook') records.textbook!.push(...task.pages.map((p) => ({ type: 'page-view' as const, at, sessionId: session.sessionId, sourceRef: p.sourceRef })))
      if (task.kind === 'writing') records.writing.push({ ...records.writing[0], activityId: task.activityId, sujetId: 'invented-write' })
      if (task.kind === 'conjugation') records.fluency.push({ kind: 'round-complete', at, sessionId: session.sessionId, activityId: task.activityId, sourceRef: quizRef, count: 10 })
    }
    expect(progress().complete).toBe(false)
    const start = { ...quizStart(), at: '2026-10-29T11:10:00.000Z', sessionId: session.sessionId, activityId: 'quiz-in-session' }
    records.mainline!.push(start)
    records.attempts.push(...quizAnswers(start, 16))
    records.mainline!.push({ type: 'quiz-finished', at: '2026-10-29T11:20:00.000Z', sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct: 16, total: 20, passed: true })
    expect(get().complete).toBe(true)
    // The original grammar review was never attempted; the passed quiz still fills the focus slot.
    expect(progress().tasks[1]).toMatchObject({ kind: 'quiz', activityId: 'quiz-in-session', done: true })
    expect(progress().complete).toBe(true)
  })
  it('keeps a session started after the quiz was passed on its own focus task', () => {
    const { records, get, book, options } = setup(), start = quizStart()
    records.mainline!.push(start, { type: 'quiz-finished', at: quizAt, sessionId: start.sessionId, activityId: start.activityId, sourceRef: quizRef, correct: 16, total: 20, passed: true })
    const session = makeSession({ current: get(), records, today: '2026-10-29', at: '2026-10-29T12:00:00.000Z', candidates: { reviewIds: ['quiz-item-1'] }, mode: 'extra' })!
    expect(sessionProgress(session, records, [book], options).tasks[1]).toMatchObject({ kind: 'grammar', done: false })
  })
})
