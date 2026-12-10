import { describe, expect, it, vi } from 'vitest'
import { translateServices } from '../api'
import { dailyReading, LITERATURE, literatureStats, nextReadingSection, progressLabel, readingProgress, type LiteratureText } from './reading'
import { createReadingLookups } from './readingLookups'
import type { ReadingRecord } from './types'

const paragraph = (words: number) => Array(words).fill('mot').join(' ') + '.'
const doc: LiteratureText = { id: 'one', ladder: 1, title: 'Titre', author: 'Auteur', level: 'B1', paragraphs: [paragraph(100), paragraph(70), paragraph(130), paragraph(110), paragraph(50)] }
const second: LiteratureText = { ...doc, id: 'two', ladder: 2 }
const record = (overrides: Partial<ReadingRecord> = {}): ReadingRecord => ({
  kind: 'section', source: 'literature', docId: 'one', from: 1, to: 2, words: 170, seconds: 80, lookups: 2, sessionId: 'r-test', at: new Date(2026, 9, 20, 10).toISOString(), ...overrides,
})

describe('literature sections', () => {
  it('distinguishes not started, partly read, and finished without a zero paragraph', () => {
    expect(progressLabel(doc, [])).toBe('还没开始 · 共 5 段')
    expect(progressLabel(doc, [record()])).toBe('读到第 2 段 / 共 5 段')
    expect(progressLabel(doc, [record({ to: 5 })])).toBe('读完了')
  })
  it.each([{ level: 'A1' as const, to: 2, words: 170 }, { level: 'A2' as const, to: 3, words: 300 }, { level: 'B1' as const, to: 4, words: 410 }])('keeps whole paragraphs to reach the $level paragraph target', ({ level, to, words }) => {
    expect(nextReadingSection([], level, [second, doc])).toEqual({ doc, from: 1, to, words })
  })
  it('resumes after saved progress, finishes the tail, switches work and stops after the ladder', () => {
    expect(nextReadingSection([record()], 'A1', [doc, second])).toMatchObject({ from: 3, to: 4, words: 240 })
    expect(nextReadingSection([record({ to: 4 })], 'B2', [doc, second])).toMatchObject({ from: 5, to: 5, words: 50 })
    const done = record({ to: 5 })
    expect(nextReadingSection([done], 'A1', [second, doc])).toMatchObject({ doc: second, from: 1, to: 2 })
    expect(nextReadingSection([done, record({ docId: 'two', to: 5 })], 'A1', [doc, second])).toBeUndefined()
    expect(readingProgress(doc, [done, record()])).toBe(5)
    expect(progressLabel(doc, [done])).toBe('读完了')
  })
  it('takes the farther progress across sections and free reading, including re-reading earlier paragraphs', () => {
    const history = [record({ to: 2 }), record({ kind: 'free', from: 3, to: 4 }), record({ kind: 'free', from: 1, to: 1 })]
    expect(progressLabel(doc, history)).toBe('读到第 4 段 / 共 5 段')
    expect(nextReadingSection(history, 'B2', [doc, second])).toMatchObject({ doc, from: 5, to: 5 })
    expect(nextReadingSection([...history, record({ kind: 'free', to: 5 })], 'B2', [doc, second])?.doc.id).toBe('two')
  })
  it('counts written words and French sentences, including elisions and abbreviations', () => {
    expect(literatureStats({ ...doc, paragraphs: ['M. Seguin regarde l’image.', 'Il sourit.'] })).toEqual({ words: 6, averageSentence: 3 })
    expect(LITERATURE.map((d) => d.ladder)).toEqual([1, 2, 3, 4])
    expect(LITERATURE.every((d) => literatureStats(d).words > 0 && d.paragraphs.every((p) => p.length <= 3000))).toBe(true)
  })
  it('groups only the last fourteen calendar days and calculates lookup density from total words', () => {
    const days = dailyReading([record(), record({ words: 30, lookups: 1 }), record({ at: new Date(2026, 9, 7, 23).toISOString() }), record({ at: new Date(2026, 9, 6, 23).toISOString() })], new Date(2026, 9, 20, 12))
    expect(days).toHaveLength(2)
    expect(days[0]).toMatchObject({ day: '2026-10-20', words: 200, lookups: 3, perHundred: 1.5, paragraphs: 4 })
    expect(days[1].day).toBe('2026-10-07')
  })
})

describe('reading lookup attribution', () => {
  it('counts only successful requests begun in the active section, excluding cancellation and later visits', async () => {
    const tracker = createReadingLookups()
    const count = vi.fn()
    const other = vi.fn()
    let reply!: (response: Response) => void
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    const services = translateServices(tracker.start)
    const input = { selection: 'mot', context: 'Un mot.' }
    const response = () => new Response(JSON.stringify({ kind: 'lexical', meaningZh: '词' }), { status: 200 })
    try {
      fetch.mockResolvedValueOnce(response())
      await services.translate(input)
      const stop = tracker.subscribe(count)
      fetch.mockRejectedValueOnce(new Error('offline'))
      await expect(services.translate(input)).rejects.toThrow()
      fetch.mockResolvedValueOnce(response())
      await services.translate(input)
      expect(count).toHaveBeenCalledOnce()
      fetch.mockImplementationOnce(() => new Promise((resolve) => { reply = resolve }))
      const controller = new AbortController()
      const canceled = services.translate(input, controller.signal)
      controller.abort()
      reply(response())
      await canceled
      expect(count).toHaveBeenCalledOnce()
      fetch.mockImplementationOnce(() => new Promise((resolve) => { reply = resolve }))
      const late = services.translate(input)
      stop()
      tracker.subscribe(other)
      reply(response())
      await late
      expect(count).toHaveBeenCalledOnce()
      expect(other).not.toHaveBeenCalled()
      expect(JSON.parse(fetch.mock.calls[1][1]!.body as string)).toEqual(input)
    } finally { vi.unstubAllGlobals() }
  })
})
