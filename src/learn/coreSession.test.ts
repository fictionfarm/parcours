import { describe, expect, it } from 'vitest'
import { activeCore, makeSession, sessionProgress, taskDone } from './coreSession.mjs'
import { mainlinePosition, unitProgress } from './mainline.mjs'
import { emptyRecords, fixtureBook, fixtureLongBook } from './mainlineFixture'
import { candidatesFor } from '../v3/learn/mainline'
import { calculateTodayPlan } from '../v3/learn/useTodayPlan'
import { unitFluencyVerbs, unitSyllabus } from './unitExercises.mjs'
import type { Textbook } from '../v3/textbook/types'
import type { LearnRecords } from '../v3/learn/types'

const at = '2026-10-29T10:00:00Z', today = '2026-10-29'
function visit(book: Textbook, records: LearnRecords, count: number) {
  records.textbook = book.pages.slice(0, count).map((p) => ({ type: 'page-view', sourceRef: p.sourceRef, at, sessionId: 'read' }))
}
function setup(book = fixtureLongBook()) {
  const records = emptyRecords(), books = [book], current = mainlinePosition(books, records).current!
  const session = makeSession({ current, records, today, at, candidates: candidatesFor(current, records, today) })!
  records.mainline!.push(session)
  return { book, books, records, session }
}
describe('open lines determine the core', () => {
  it('finishes a long unit day at 3/3 and starts just two new pages the next day', () => {
    const { book, books, records, session } = setup()
    expect(sessionProgress(session, records, books)).toMatchObject({ done: 0, total: 3, complete: false })
    expect(calculateTodayPlan(records, today, books).tasks[3]).toMatchObject({ available: true, locked: false, kind: 'conjugation' })
    visit(book, records, 2)
    records.mainline!.push({ type: 'listened', at, sessionId: 'audio', sourceRef: { ...book.sourceRef, media: 'audio-0' } })
    const focus = session.tasks[1], fluency = session.tasks[3]
    records.attempts = focus.itemIds.map((itemId) => ({ itemId, activityId: focus.activityId, sourceRef: session.sourceRef, unitRef: session.sourceRef,
      at, sessionId: 'grammar', kind: 'first', answer: 'x', correct: false, ms: 1 }))
    records.fluency.push({ kind: 'round-complete', at, sessionId: 'fluency', activityId: fluency.activityId, count: 10, sourceRef: session.sourceRef })
    expect(sessionProgress(session, records, books)).toMatchObject({ done: 3, total: 3, complete: true })
    records.mainline!.push({ type: 'core-complete', at, sessionId: session.sessionId, sourceRef: session.sourceRef })
    expect(activeCore(records, '2026-10-30', books)).toBeUndefined()
    const next = calculateTodayPlan(records, '2026-10-30', books)
    expect(next.tasks[0].pages.map((p) => p.page)).toEqual([4, 5])
    expect(next.tasks[3].kind).toBe('conjugation')
  })
  it('opens output on the same day, increasing the denominator without changing frozen choices', () => {
    const { book, books, records, session } = setup()
    const frozen = JSON.stringify(session)
    visit(book, records, 8)
    const plan = calculateTodayPlan(records, today, books)
    expect(plan.model?.progress?.total).toBe(4)
    expect(plan.tasks[2]).toMatchObject({ available: true, locked: false, itemId: session.tasks[2].itemId, activityId: session.tasks[2].activityId })
    expect(plan.tasks[3].kind).toBe('conjugation')
    expect(JSON.stringify(session)).toBe(frozen)
  })
  it('reuses all earlier verbs in the same book for U7/U8, and only learned tenses', () => {
    for (const unit of ['7', '8']) {
      const book = fixtureBook('latelier-a1', [unit]), records = emptyRecords()
      const current = unitProgress(book, book.units[0], [book], records)
      const candidates = candidatesFor(current, records, today)
      const prior = [...new Set(Array.from({ length: Number(unit) }, (_, index) => unitSyllabus(book.id, String(index)).verbs).flat())]
      expect(candidates.verbs).toEqual(prior)
      expect(candidates.verbs!.length).toBeGreaterThan(0)
      expect(candidates.tenses).toEqual(unitSyllabus(book.id, unit).tenses)
      expect(current.steps.find((s) => s.id === 'fluency')?.status).toBe('pending')
    }
    expect(unitFluencyVerbs('latelier-a1', '0')).toEqual(unitSyllabus('latelier-a1', '0').verbs)
  })
})
describe('A1 completed input fallback', () => {
  it('chooses the least recently heard track and requires a new 80% listened fact after session start', () => {
    const book = fixtureBook('latelier-a1', ['0']), records = emptyRecords()
    book.media.push({ ...book.media[0], id: 'audio-second' })
    visit(book, records, book.pages.length)
    records.mainline = [
      { type: 'listened', at: '2026-10-28T09:00:00Z', sessionId: 'old', sourceRef: { ...book.sourceRef, media: 'audio-0' }, played: 8, duration: 10 },
      { type: 'listened', at: '2026-10-27T09:00:00Z', sessionId: 'older', sourceRef: { ...book.sourceRef, media: 'audio-second' }, played: 8, duration: 10 },
    ]
    const current = mainlinePosition([book], records).current!
    const session = makeSession({ current, records, today, at, candidates: candidatesFor(current, records, today) })!, input = session.tasks[0]
    expect(input).toMatchObject({ kind: 'relisten', startedAt: at, media: [{ id: 'audio-second' }] })
    expect(taskDone(input, records)).toBe(false)
    const event = { type: 'listened' as const, at, sessionId: 'new', sourceRef: { ...book.sourceRef, media: 'audio-second' }, played: 8, duration: 10 }
    records.mainline.push(event)
    expect(taskDone(input, records)).toBe(false)
    event.at = '2026-10-29T10:00:01Z'; event.played = 7.9
    expect(taskDone(input, records)).toBe(false)
    event.played = 8
    expect(taskDone(input, records)).toBe(true)
  })
  it('excludes finished input with no audio while preserving higher-level input candidates', () => {
    for (const id of ['latelier-a1', 'latelier-a2']) {
      const book = fixtureBook(id, ['0']), records = emptyRecords()
      book.media = []; visit(book, records, book.pages.length)
      const current = unitProgress(book, book.units[0], [book], records)
      const session = makeSession({ current, records, today, at, candidates: candidatesFor(current, records, today) })!
      expect(session.tasks[0].kind).toBe(id === 'latelier-a1' ? 'input-complete' : 'listening')
      expect(sessionProgress(session, records, [book]).total).toBe(id === 'latelier-a1' ? 3 : 4)
    }
  })
})
