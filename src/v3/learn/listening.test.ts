import { describe, expect, it } from 'vitest'
import { dailyListening, gradeListeningGap, listeningByLevel, listeningTotals, todayInput, transcriptParts } from './listening'
import type { ListeningRecord, ReadingRecord } from './types'

const now = new Date(2026, 9, 23, 12)
const at = (day: number, hour = 10) => new Date(2026, 9, day, hour).toISOString()
const reading = (day: number, hour = 10): ReadingRecord => ({ at: at(day, hour), kind: 'section', source: 'literature', docId: 'doc', from: 1, to: 2, words: 40, seconds: 30, lookups: 0, sessionId: 'r-test' })
const listening = (day: number, hour = 10): ListeningRecord => ({ at: at(day, hour), kind: 'blind', sourceId: 'rfi-un-mot', episodeId: 'episode', title: 'Titre', correct: 4, total: 5, seconds: 180, replayed: true, sessionId: 'l-test' })

describe('today input rotation', () => {
  it('starts with listening, then chooses the strand practiced longer ago', () => {
    expect(todayInput([], [], now)).toBe('listening')
    expect(todayInput([], [listening(22)], now)).toBe('reading')
    expect(todayInput([reading(22)], [], now)).toBe('listening')
    expect(todayInput([reading(20)], [listening(22)], now)).toBe('reading')
    expect(todayInput([reading(22)], [listening(20)], now)).toBe('listening')
    expect(todayInput([reading(22), reading(19)], [listening(21)], now)).toBe('listening')
  })
  it('keeps the latest completed strand visible for the rest of today, then rotates tomorrow', () => {
    expect(todayInput([reading(22)], [listening(23)], now)).toBe('listening')
    expect(todayInput([reading(23)], [listening(22)], now)).toBe('reading')
    expect(todayInput([reading(23, 11)], [listening(23, 10)], now)).toBe('reading')
    expect(todayInput([reading(23, 10)], [listening(23, 11)], now)).toBe('listening')
    expect(todayInput([reading(22)], [listening(23)], new Date(2026, 9, 24))).toBe('reading')
  })
})
describe('listening summaries and exact highlights', () => {
  it('computes recent per-level means, leaves gist-only dictation empty, excludes legacy/old/future records', () => {
    const records: ListeningRecord[] = [listening(23),
      { ...listening(22), level: 'A1', playCount: 4, gaps: 4, gapsCorrect: 3 },
      { ...listening(23), level: 'A1', playCount: 2, total: 2, correct: 1, gaps: 0, gapsCorrect: 0 },
      { ...listening(23), level: 'B1', playCount: 3, total: 2, correct: 2, gaps: 0, gapsCorrect: 0 },
      { ...listening(9), level: 'B2', playCount: 2 }, { ...listening(24), level: 'B2', playCount: 2 }]
    expect(listeningByLevel(records, now)).toEqual([
      { level: 'A1', count: 2, gist: 0.75, dictation: 0.75, plays: 3 },
      { level: 'B1', count: 1, gist: 1, dictation: null, plays: 3 },
    ])
  })
  it('totals records and only lists practiced days in the last fourteen local dates', () => {
    const records = [listening(23), { ...listening(23), correct: 2, total: 4 }, listening(10), listening(9), listening(24)]
    expect(listeningTotals(records.slice(0, 2))).toEqual({ total: 9, correct: 6 })
    expect(dailyListening(records, now)).toEqual([{ day: '2026-10-23', total: 9, correct: 6 }, { day: '2026-10-10', total: 5, correct: 4 }])
    expect(dailyListening([], now)).toEqual([])
  })
  it('marks repeated and overlapping exact excerpts without changing any transcript characters', () => {
    const text = 'Il vient. Elle part. Il vient.\n Voilà\u00a0!'
    const parts = transcriptParts(text, ['Il vient.', 'vient. Elle', 'Elle part.', '', 'absent'])
    expect(parts.map((part) => part.text).join('')).toBe(text)
    expect(parts.filter((part) => part.marked).map((part) => part.text)).toEqual(['Il vient. Elle part.', 'Il vient.'])
    expect(parts.filter((part) => part.marked).map((part) => part.numbers)).toEqual([[1, 2, 3], [1]])
    expect(transcriptParts(text, [''])).toEqual([{ text, marked: false, numbers: [] }])
  })
})

describe('dictation gap grading', () => {
  it.each([['école', '  ÉCOLE  '], ['été', 'e\u0301te\u0301'], ['aujourd’hui', "AUJOURD'HUI"], ['porte-monnaie', 'PORTE-MONNAIE'], ['12', '12']])('accepts case, surrounding spaces and equivalent typography: %s / %s', (answer, response) => {
    expect(gradeListeningGap(answer, response)).toEqual({ correct: true, nearMiss: false })
  })
  it.each([['côté', 'cote'], ['où', 'ou'], ['aujourd’hui', 'aujourdhui'], ['été', "e'te"], ['arrive', 'arrivé']])('counts accents/apostrophes as wrong with a near-miss hint: %s / %s', (answer, response) => {
    expect(gradeListeningGap(answer, response)).toEqual({ correct: false, nearMiss: true })
  })
  it.each([['école', ''], ['école', 'écoles'], ['école', 'école.'], ['porte-monnaie', 'portemonnaie'], ['aujourd’hui', 'au jourdhui']])('rejects other differences without an accents hint: %s / %s', (answer, response) => {
    expect(gradeListeningGap(answer, response)).toEqual({ correct: false, nearMiss: false })
  })
})
