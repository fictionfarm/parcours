import { describe, expect, it } from 'vitest'
import { BANK, POINTS } from './bank'
import { grade } from './answers'
import { itemStates, localDate, planSession, pointProgress, sessionSize } from './schedule'
import type { Attempt, BankItem } from './types'

const at = (day: string, time = '10:00') => new Date(`${day}T${time}:00`).toISOString()
const attempt = (itemId: string, correct: boolean, day: string, kind: Attempt['kind'] = 'first'): Attempt =>
  ({ at: at(day), itemId, answer: '', correct, ms: 1000, kind, sessionId: day })
const item = (id: string): BankItem => BANK.find((entry) => entry.id === id)!

describe('itemStates', () => {
  it('spaces right answers 1, 3, 7 days and brings a wrong one back at once', () => {
    const states = itemStates([attempt('g1-001', true, '2026-10-17'), attempt('g1-001', true, '2026-10-18'), attempt('g1-001', true, '2026-10-21')])
    expect(states.get('g1-001')).toMatchObject({ streak: 3, dueOn: '2026-10-28', lastCorrect: true })
    const wrong = itemStates([attempt('g1-002', true, '2026-10-17'), attempt('g1-002', false, '2026-10-18')])
    expect(wrong.get('g1-002')).toMatchObject({ streak: 0, dueOn: '2026-10-18', lastCorrect: false })
  })

  it('ignores retries after the key was shown', () => {
    const states = itemStates([attempt('g1-003', false, '2026-10-17'), attempt('g1-003', true, '2026-10-17', 'retry')])
    expect(states.get('g1-003')).toMatchObject({ streak: 0, attempts: 1, lastCorrect: false })
  })
})

describe('planSession', () => {
  const base = { bank: BANK, points: POINTS, flagged: new Set<string>(), today: '2026-10-17', size: sessionSize() }

  it('starts a new learner on the first grammar point', () => {
    const plan = planSession({ ...base, states: new Map(), source: { kind: 'today' } })
    expect(plan.items).toHaveLength(10)
    expect(plan.items.every((entry) => entry.point === 'present-etre-avoir')).toBe(true)
    expect(plan).toMatchObject({ due: 0, fresh: 10, currentPoint: 'present-etre-avoir' })
  })

  it('starts on the points of the learner\'s level, then the nearest levels', () => {
    const item = (id: string, point: string, level: 'A1' | 'A2' | 'B1' | 'B2') => ({ ...BANK[0], id, point, level })
    const bank = [item('x-a1', 'present-er', 'A1'), item('x-a2', 'infinitif-apres-verbe', 'A2'), item('x-b1', 'relatifs-composes', 'B1'), item('x-b2', 'conditionnel-passe', 'B2')]
    const order = (level?: 'A1' | 'B1') => planSession({ ...base, bank, states: new Map(), source: { kind: 'today' }, level }).items.map((entry) => entry.id)
    expect(order('B1')).toEqual(['x-b1', 'x-a2', 'x-b2', 'x-a1'])
    expect(order('A1')).toEqual(['x-a1', 'x-a2', 'x-b1', 'x-b2'])
    // Without a level, the order of the points list.
    expect(order()).toEqual(['x-a1', 'x-a2', 'x-b1', 'x-b2'])
  })

  it('puts due reviews first, at most half the session, and leaves flagged items out', () => {
    const history = ['g1-001', 'g1-002', 'g1-003', 'g1-004', 'g1-005', 'g1-006', 'g1-007', 'g1-008'].map((id) => attempt(id, false, '2026-10-16'))
    const states = itemStates(history)
    const plan = planSession({ ...base, states, flagged: new Set(['g1-009']), source: { kind: 'today' } })
    expect(plan.due).toBe(5)
    expect(plan.items.slice(0, 5).every((entry) => states.has(entry.id))).toBe(true)
    expect(plan.items.map((entry) => entry.id)).not.toContain('g1-009')
    expect(plan.items).toHaveLength(10)
  })

  it('practises one point, and replays the latest mistakes', () => {
    const states = itemStates([attempt('g1-091', false, '2026-10-16'), attempt('g1-092', true, '2026-10-16')])
    const point = planSession({ ...base, states, source: { kind: 'point', point: 'subjonctif-present' } })
    expect(point.items.every((entry) => entry.point === 'subjonctif-present')).toBe(true)
    expect(point.items[0].id).toBe('g1-091')
    const mistakes = planSession({ ...base, states, source: { kind: 'mistakes' } })
    expect(mistakes.items.map((entry) => entry.id)).toEqual(['g1-091'])
  })

  it('reports progress per point', () => {
    const states = itemStates([attempt('g1-001', true, '2026-10-15'), attempt('g1-001', true, '2026-10-16')])
    expect(pointProgress(BANK, states, '2026-10-17', new Set()).get('infinitif-apres-verbe')).toMatchObject({ total: BANK.filter((item) => item.point === 'infinitif-apres-verbe').length, seen: 1, steady: 1, due: 0 })
  })
})

describe('grade', () => {
  it('accepts que and qu’ in subjunctive form questions, retaining person, tense and accent checks', () => {
    const forms = BANK.filter((entry) => entry.type === 'form' && entry.verb?.tense === 'subjonctif présent')
    expect(forms.length).toBeGreaterThan(0)
    for (const entry of forms) {
      const prefix = /^(il|elle)/u.test(entry.answer) ? 'qu’' : 'que '
      expect(grade(entry, entry.answer).correct).toBe(true)
      expect(grade(entry, prefix + entry.answer).correct).toBe(true)
      expect(grade(entry, (prefix + entry.answer).replace('’', "'")).correct).toBe(true)
    }
    const form: BankItem = { ...forms[0], answer: 'elle ait', accept: [], verb: { inf: 'avoir', tense: 'subjonctif présent', person: 'il', gender: 'f' } }
    expect(grade(form, 'qu’il ait').correct).toBe(false)
    expect(grade(form, 'qu’elle aît')).toEqual({ correct: false, nearMiss: 'accents' })
    expect(grade(form, 'qu’elle a').correct).toBe(false)
    expect(grade({ ...form, type: 'cloze' }, 'qu’elle ait').correct).toBe(false)
  })
  it('accepts every correct form and points out a near miss on accents', () => {
    expect(grade(item('g1-017'), 'Vous faites')).toEqual({ correct: true })
    expect(grade(item('g1-041'), 'est allée')).toEqual({ correct: true })
    expect(grade(item('g1-041'), 'est allee')).toEqual({ correct: false, nearMiss: 'accents' })
    expect(grade(item('g1-041'), 'est allé')).toEqual({ correct: false })
    expect(grade(item('g1-001'), 'remplacer')).toEqual({ correct: true })
    expect(grade(item('g1-001'), 'remplacé')).toEqual({ correct: false })
  })

  it('uses local dates', () => {
    expect(localDate(new Date(2026, 9, 17, 23, 30))).toBe('2026-10-17')
  })
})

describe('lastFirstAnswers', () => {
  it('keeps the wrong first answer, not the right retry made after the key was shown', async () => {
    const { lastFirstAnswers } = await import('./schedule')
    const answers = lastFirstAnswers([
      { itemId: 'a', kind: 'first', at: '2026-12-10T08:00:00.000Z', answer: "tu t'appelle" },
      { itemId: 'a', kind: 'retry', at: '2026-12-10T08:00:20.000Z', answer: "tu t'appelles" },
      { itemId: 'b', kind: 'first', at: '2026-12-09T08:00:00.000Z', answer: 'vais' },
      { itemId: 'b', kind: 'first', at: '2026-12-10T09:00:00.000Z', answer: 'veus' },
    ])
    expect(answers.get('a')).toBe("tu t'appelle")
    expect(answers.get('b')).toBe('veus')
  })
})
