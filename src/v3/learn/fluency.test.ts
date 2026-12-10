import { describe, expect, it } from 'vitest'
import { PERSONS, type Tense } from '@/learn/conjugation.mjs'
import { grade } from './answers'
import { BANK } from './bank'
import {
  availableTenses, bestRereads, cellItem, cellKey, cellWeight, chooseReading, chooseText, conjugationStats,
  dailyFluency, FLUENCY_VERBS, missedConjugations, pickCell, previousConjugation, previousRereads, seededRandom, TEXTS, todayFluency, wordCount,
} from './fluency'
import type { Attempt, ConjugationCell, ConjugationRecord, RereadRecord, ShadowRecord } from './types'

const at = (day = '2026-10-20', hour = 10) => new Date(`${day}T${hour}:00:00`).toISOString()
const conjugation = (overrides: Partial<ConjugationRecord> = {}): ConjugationRecord => ({
  kind: 'conjugation', verb: 'aller', tense: 'présent', person: 'nous', answer: 'nous allons', correct: true,
  ms: 4000, at: at(), sessionId: 'old', ...overrides,
})
const shadow = (textId: string, day = '2026-10-19'): ShadowRecord => ({ kind: 'shadow', textId, sentences: 7, seconds: 90, at: at(day), sessionId: day })
const reread = (textId: string, day = '2026-10-20', seconds = 60): RereadRecord => ({
  kind: 'reread', textId, rep: 1, words: 80, seconds, at: at(day), sessionId: day,
})

describe('conjugation selection', () => {
  it('lists only cells whose latest answer is wrong, preserving the last gender and newest-first order', () => {
    const old = conjugation({ correct: false, at: at('2026-10-18') })
    const fixed = conjugation({ correct: true, at: at('2026-10-19') })
    const missed = conjugation({ person: 'il', gender: 'f', correct: false })
    expect(missedConjugations([missed, old, fixed, shadow('f-01')])).toEqual([missed])
  })
  it('does not break the mistake list on a shape-valid verb unknown to this engine', () => {
    const future = conjugation({ verb: 'verbe-inconnu', correct: false })
    expect(missedConjugations([future])).toEqual([])
    expect(future.correct).toBe(false)
  })
  it('uses the last answer of a cell, with the four requested weights and the 8-second boundary', () => {
    expect(cellWeight()).toBe(1)
    expect(cellWeight(conjugation({ correct: false, ms: 1 }))).toBe(4)
    expect(cellWeight(conjugation({ ms: 8001 }))).toBe(2)
    expect(cellWeight(conjugation({ ms: 8000 }))).toBe(0.5)
    const first = { verb: 'être', tense: 'présent' as Tense, person: 'je' as const }
    const records = [conjugation({ ...first, correct: true, at: at('2026-10-20') }), conjugation({ ...first, correct: false, at: at('2026-10-19') })]
    // There are 144 cells: the first has weight 0.5, the other 143 have weight 1.
    expect(pickCell(['présent'], records, () => 0.25 / 143.5)).toMatchObject(first)
    expect(pickCell(['présent'], records, () => 0.75 / 143.5).person).toBe('tu')
    expect(cellKey({ ...first, gender: 'm' })).toBe(cellKey({ ...first, gender: 'f' }))
  })

  it('replays a seed exactly and never repeats the previous verb', () => {
    const sample = (seed: number) => {
      const random = seededRandom(seed)
      let previous: string | undefined
      return Array.from({ length: 100 }, () => {
        const cell = pickCell(['présent', 'passé composé'], [], random, previous)
        expect(cell.verb).not.toBe(previous)
        previous = cell.verb
        return cell
      })
    }
    expect(sample(42)).toEqual(sample(42))
    expect(sample(42)).not.toEqual(sample(43))
    expect(new Set(sample(42).map((c) => c.person)).size).toBe(6)
    expect(sample(42).some((c) => c.gender === 'f')).toBe(true)
  })

  it('unlocks the two optional tenses only after a first attempt on the right point, even if wrong', () => {
    const attempt = (point: string, kind: Attempt['kind']): Attempt => ({
      itemId: BANK.find((item) => item.point === point)!.id, kind, at: at(), sessionId: 's', answer: 'x', correct: false, ms: 1,
    })
    expect(availableTenses([], BANK)).toEqual(['présent'])
    expect(availableTenses([attempt('conditionnel-present', 'retry')], BANK, 'B1')).toHaveLength(1)
    expect(availableTenses([attempt('conditionnel-present', 'first')], BANK, 'B1')).toContain('conditionnel présent')
    expect(availableTenses([attempt('subjonctif-present', 'first')], BANK, 'B1')).toContain('subjonctif présent')
    expect(availableTenses([attempt('subjonctif-present', 'first')], BANK, 'B1')).not.toContain('conditionnel présent')
  })

  it('grades all generated forms with the existing engine and enforces explicit feminine agreement', () => {
    expect(FLUENCY_VERBS).toHaveLength(24)
    const tenses: Tense[] = ['présent', 'passé composé', 'imparfait', 'futur simple', 'conditionnel présent', 'subjonctif présent']
    for (const verb of FLUENCY_VERBS) for (const tense of tenses) for (const person of PERSONS) {
      const item = cellItem({ verb, tense, person })
      expect(item.answer).toBeTruthy()
      expect(grade(item, item.answer).correct).toBe(true)
    }
    const item = cellItem({ verb: 'aller', tense: 'passé composé', person: 'ils', gender: 'f' })
    expect(item.answer).toBe('elles sont allées')
    expect(grade(item, 'elles sont allés')).toEqual({ correct: false })
    expect(grade(item, 'elles sont allees')).toEqual({ correct: false, nearMiss: 'accents' })
    expect(grade(cellItem({ verb: 'aller', tense: 'passé composé', person: 'je' }), 'je suis allée').correct).toBe(true)
  })

  it.each<{ cell: ConjugationCell; bare: string; displayed: string }>([
    { cell: { verb: 'être', tense: 'subjonctif présent', person: 'je' }, bare: 'je sois', displayed: 'que je sois' },
    { cell: { verb: 'faire', tense: 'subjonctif présent', person: 'tu' }, bare: 'tu fasses', displayed: 'que tu fasses' },
    { cell: { verb: 'faire', tense: 'subjonctif présent', person: 'il' }, bare: 'il fasse', displayed: 'qu’il fasse' },
    { cell: { verb: 'faire', tense: 'subjonctif présent', person: 'il', gender: 'f' }, bare: 'elle fasse', displayed: 'qu’elle fasse' },
    { cell: { verb: 'faire', tense: 'subjonctif présent', person: 'nous' }, bare: 'nous fassions', displayed: 'que nous fassions' },
    { cell: { verb: 'être', tense: 'subjonctif présent', person: 'vous' }, bare: 'vous soyez', displayed: 'que vous soyez' },
    { cell: { verb: 'faire', tense: 'subjonctif présent', person: 'ils' }, bare: 'ils fassent', displayed: 'qu’ils fassent' },
    { cell: { verb: 'faire', tense: 'subjonctif présent', person: 'ils', gender: 'f' }, bare: 'elles fassent', displayed: 'qu’elles fassent' },
  ])('displays $displayed and accepts both subjunctive answer styles', ({ cell, bare, displayed }) => {
    const item = cellItem(cell)
    expect(item.answer).toBe(displayed)
    expect(grade(item, displayed)).toEqual({ correct: true })
    expect(grade(item, displayed.replace('’', "'"))).toEqual({ correct: true })
    expect(grade(item, bare)).toEqual({ correct: true })
  })

  it('keeps subject, accent and tense checks when accepting que', () => {
    const item = cellItem({ verb: 'avoir', tense: 'subjonctif présent', person: 'il', gender: 'f' })
    expect(item.answer).toBe('qu’elle ait')
    expect(grade(item, 'qu’il ait').correct).toBe(false)
    expect(grade(item, 'qu’elle aît')).toEqual({ correct: false, nearMiss: 'accents' })
    expect(grade(item, 'qu’elle a').correct).toBe(false)
    expect(grade(cellItem({ verb: 'avoir', tense: 'présent', person: 'il', gender: 'f' }), 'qu’elle a').correct).toBe(false)
  })
})

describe('reading selection and content', () => {
  it('starts with shadowing, fills the missing activity, then chooses the older activity', () => {
    expect(chooseReading([])).toBe('shadow')
    expect(chooseReading([shadow('f-01')])).toBe('reread')
    expect(chooseReading([reread('f-01')])).toBe('shadow')
    expect(chooseReading([shadow('f-01'), reread('f-01')])).toBe('shadow')
    expect(chooseReading([shadow('f-01', '2026-10-20'), reread('f-01', '2026-10-19')])).toBe('reread')
  })

  it('prefers the latest shadowed text not yet reread; otherwise follows catalog order and wraps', () => {
    const history = [shadow('f-01', '2026-10-17'), shadow('f-03', '2026-10-19'), shadow('f-02', '2026-10-18')]
    expect(chooseText('reread', history).id).toBe('f-03')
    expect(chooseText('reread', [...history, reread('f-03')]).id).toBe('f-02')
    expect(chooseText('shadow', history).id).toBe('f-04')
    expect(chooseText('reread', [reread('f-08')]).id).toBe('f-01')
    expect(chooseText('shadow', []).id).toBe('f-01')
  })

  it('keeps eight original drafts within the stated length and typography limits', () => {
    expect(TEXTS).toHaveLength(8)
    expect(new Set(TEXTS.map((t) => t.id)).size).toBe(8)
    expect(TEXTS.filter((t) => t.level === 'A2')).toHaveLength(5)
    expect(TEXTS.filter((t) => t.level === 'B1')).toHaveLength(3)
    for (const text of TEXTS) {
      expect(wordCount(text.sentences.join(' '))).toBeGreaterThanOrEqual(60)
      expect(wordCount(text.sentences.join(' '))).toBeLessThanOrEqual(110)
      for (const sentence of text.sentences) {
        expect(wordCount(sentence)).toBeLessThanOrEqual(20)
        expect(sentence).not.toMatch(/'|\S[?!:;]/u)
      }
    }
    expect(wordCount('L’image d’un après-midi.')).toBe(3)
  })
})

describe('fluency summaries', () => {
  it('counts only answered conjugations and compares the immediately previous session', () => {
    const records = [conjugation(), conjugation({ correct: false, ms: 6000 }), shadow('f-01'), reread('f-01')]
    expect(conjugationStats(records)).toMatchObject({ total: 2, right: 1, accuracy: 0.5, seconds: 5 })
    expect(conjugationStats(records).missed).toHaveLength(1)
    expect(conjugationStats([])).toMatchObject({ total: 0, right: 0, seconds: 0 })
    expect(previousConjugation([...records, conjugation({ sessionId: 'current', ms: 1000, at: at('2026-10-20', 11) })], 'current')?.seconds).toBe(5)
  })

  it('reports fourteen calendar days, per-text best speed and only the last reading session', () => {
    const old = reread('f-01', '2026-10-18', 80)
    const latest = reread('f-01', '2026-10-19', 40)
    const current = reread('f-01', '2026-10-20', 60)
    const records = [conjugation(), conjugation({ at: at('2026-10-06') }), old, latest, current]
    const days = dailyFluency(records, new Date('2026-10-20T12:00:00'))
    expect(days).toHaveLength(14)
    expect(days[0]).toMatchObject({ day: '2026-10-20', total: 1 })
    expect(days.at(-1)?.day).toBe('2026-10-07')
    expect(days.reduce((sum, day) => sum + day.total, 0)).toBe(1)
    expect(bestRereads(records).get('f-01')).toBe(120)
    expect(previousRereads(records, 'f-01', '2026-10-20')).toEqual([latest])
  })

  it('marks the daily route complete after reading and counts reread articles only once per session', () => {
    const records = [conjugation(), { ...shadow('f-01', '2026-10-20'), sessionId: 'f-today-1' }, reread('f-02'), { ...reread('f-02'), rep: 2 }]
    expect(todayFluency(records, new Date('2026-10-20T12:00:00'))).toEqual({ done: true, label: '变位 1 题对 1 · 跟读 1 篇 · 重复朗读 1 篇' })
    expect(todayFluency([conjugation()], new Date('2026-10-20T12:00:00')).done).toBe(false)
  })
})

describe('library practice filters', () => {
  it('keeps a single requested verb across repeated draws and filters absent imperative forms', () => {
    const random = seededRandom(16)
    for (let i = 0; i < 20; i++) {
      const cell = pickCell(['impératif présent'], [], random, 'porter', ['porter'])
      expect(cell.verb).toBe('porter')
      expect(cell.tense).toBe('impératif présent')
      expect(['tu', 'nous', 'vous']).toContain(cell.person)
      expect(grade(cellItem(cell), cellItem(cell).answer).correct).toBe(true)
    }
    expect(() => pickCell(['impératif présent'], [], random, undefined, ['pouvoir'])).toThrow('没有可练')
  })
  it('uses a bare imperative and handles the past subjunctive without weakening agreement', () => {
    const imperative = cellItem({ verb: 'porter', tense: 'impératif présent', person: 'tu' })
    expect(imperative.answer).toBe('porte')
    expect(grade(imperative, 'porte').correct).toBe(true)
    expect(grade(imperative, 'tu porte').correct).toBe(false)
    const subjunctive = cellItem({ verb: 'aller', tense: 'subjonctif passé', person: 'il', gender: 'f' })
    expect(subjunctive.answer).toBe('qu’elle soit allée')
    expect(grade(subjunctive, 'elle soit allée').correct).toBe(true)
    expect(grade(subjunctive, 'qu’elle soit allé').correct).toBe(false)
  })
})
