import { describe, expect, it } from 'vitest'
import { clockLabel, defaultRetellSource, durationLabel, elapsedSeconds, nextSpeakingDocument, recentSpeaking, retellSummary, SPEAKING_DOCUMENTS, SPEAKING_SECONDS, todayOutput } from './speaking'
import type { ReadingRecord, SpeakingRecord, WritingRecord } from './types'
const at = (day: number) => new Date(2026, 9, day, 12).toISOString()
const now = new Date(2026, 9, 23, 18)
const speak = (day: number, documentId = 's-01'): SpeakingRecord => ({ kind: 'debate', at: at(day), documentId, seconds: 125, transcript: 'Je suis pour.', recognized: 'ok', structure: null, followUps: [], sessionId: `s-${day}` })
const write = (day: number): WritingRecord => ({ kind: 'piece', at: at(day), mode: 'daily', sujetId: 'w-01', text: 'Oui.', words: 1, seconds: 60, provider: 'deepseek', corrections: [],
  structure: { problematique: false, arguments: 1, exemples: false, connecteurs: [], conclusion: true, adviceZh: '' }, sessionId: `w-${day}` })
const read = (day: number): ReadingRecord => ({ kind: 'section', at: at(day), source: 'literature', docId: 'daudet-chevre', from: 2, to: 3, words: 100, seconds: 60, lookups: 0, sessionId: `r-${day}` })

describe('speaking schedule and records', () => {
  it('starts with writing and chooses the less recently practised output', () => {
    expect(todayOutput([], [], now)).toBe('writing')
    expect(todayOutput([{ ...write(22), mode: 'exam' }], [], now)).toBe('writing')
    expect(todayOutput([write(21)], [], now)).toBe('speaking')
    expect(todayOutput([], [speak(21)], now)).toBe('writing')
    expect(todayOutput([write(20)], [speak(21)], now)).toBe('writing')
    expect(todayOutput([write(22)], [speak(21)], now)).toBe('speaking')
  })
  it('keeps today’s most recent completed output visible until the following day', () => {
    expect(todayOutput([write(22)], [speak(23)], now)).toBe('speaking')
    expect(todayOutput([write(23)], [speak(22)], now)).toBe('writing')
    expect(todayOutput([write(22)], [speak(23)], new Date(2026, 9, 24))).toBe('writing')
  })
  it('alternates B1/B2 in content order, skips all used documents and stops at exhaustion', () => {
    const records: SpeakingRecord[] = []
    const ids: string[] = []
    for (let index = 0; index < SPEAKING_DOCUMENTS.length; index++) {
      const doc = nextSpeakingDocument(records)!
      expect(doc.level).toBe(index % 2 ? 'B2' : 'B1')
      ids.push(doc.id); records.unshift(speak(index + 1, doc.id))
    }
    expect(ids.slice(0, 4)).toEqual(['s-01', 's-11', 's-02', 's-12'])
    expect(new Set(ids).size).toBe(20)
    expect(nextSpeakingDocument(records)).toBeUndefined()
    expect(nextSpeakingDocument([speak(1, 'unknown')])?.id).toBe('s-01')
  })
  it.each([['A1', 60], ['A2', 120], ['B1', 180], ['B2', 240]] as const)('uses %s mainline targets', (level, seconds) => {
    expect(SPEAKING_SECONDS[level]).toBe(seconds)
  })
  it('uses the latest available literature section or debate as retell content', () => {
    expect(defaultRetellSource([], []).sourceId).toBe('s-01')
    expect(defaultRetellSource([read(22)], [speak(21)])).toMatchObject({ source: 'literature', sourceId: 'daudet-chevre:2-3' })
    expect(defaultRetellSource([read(21)], [speak(22, 's-11')])).toMatchObject({ source: 'speaking', sourceId: 's-11' })
    expect(defaultRetellSource([{ ...read(23), docId: 'missing' }], [speak(21)])).toMatchObject({ source: 'speaking' })
  })
  it('shows 14 calendar days and excludes unassessed recordings from the recognition ratio', () => {
    const records = [speak(23), { ...speak(22), recognized: 'poor' as const }, { ...speak(21), recognized: null }, speak(10), speak(9), speak(24)]
    expect(recentSpeaking(records, now)).toMatchObject({ assessed: 3, okRatio: 2 / 3 })
    expect(recentSpeaking(records, now).records).toHaveLength(4)
    expect(recentSpeaking([{ ...speak(23), recognized: null }], now).okRatio).toBeNull()
  })
  it('clamps timing to each round maximum and formats carry at a minute boundary', () => {
    expect(elapsedSeconds(1000, 1500, 240)).toBe(0.5)
    expect(elapsedSeconds(1000, 999, 240)).toBe(0)
    expect(elapsedSeconds(1000, 999999, 180)).toBe(180)
    expect(durationLabel(125)).toBe('2 分 05 秒')
    expect(durationLabel(59.8)).toBe('1 分 00 秒')
    expect(clockLabel(240)).toBe('4:00')
  })
  it('describes increasing fluency only when all three rounds are strictly shorter', () => {
    expect(retellSummary([240, 180, 120])).toBe('同样的内容讲得越来越短，就是在练流利度。')
    expect(retellSummary([10, 180, 120])).toBe('这一次三轮的用时：0 分 10 秒、3 分 00 秒、2 分 00 秒。目标是同样的内容一轮比一轮讲得短。')
    for (const rounds of [[30, 30, 20], [30, 20, 20], [10, 20, 30], [30, 10, 20]]) {
      expect(retellSummary(rounds)).toContain('目标是同样的内容一轮比一轮讲得短。')
    }
  })
})
