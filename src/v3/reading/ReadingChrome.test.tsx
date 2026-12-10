import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WordRecord } from '@/learn/words.mjs'
import { emptyRecords } from '@/learn/mainlineFixture'
import { wordsApi } from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { localDate } from '../learn/schedule'
import type { LearnRecords } from '../learn/types'
import { ReadingChrome } from './ReadingChrome'

// The reading margin says what the review queue says (查两次进复习). Authored words and text only.
const original = globalThis.ResizeObserver
beforeEach(() => {
  globalThis.ResizeObserver = class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() { this.callback([], this) }
    unobserve() {} disconnect() {}
  }
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); globalThis.ResizeObserver = original })
const today = localDate(new Date()), tomorrow = localDate(new Date(Date.now() + 86_400_000))
const met = (paragraph: number) => ({ form: 'x', context: '', source: '读书', at: new Date().toISOString(), sourceRef: { kind: 'literature' as const, id: 'texte-invente', label: 'Texte inventé', paragraph } })
const word = (id: string, lemma: string, paragraphs: number[]): WordRecord => ({ id, kind: 'word', lemma, partOfSpeech: '', gender: '', meaningZh: `${lemma} 的释义`, ipa: '', starred: false,
  createdAt: today, updatedAt: today, forms: paragraphs.map((paragraph, index) => ({ ...met(paragraph), form: `${lemma}${index}` })) })

function open(records: LearnRecords) {
  const state: RecordsState = { records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
    recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  render(<RecordsContext.Provider value={state}><ReadingChrome>
    <article className="reader-article" data-source-kind="literature" data-source-id="texte-invente">
      <p data-reading-number="1">Premier paragraphe inventé.</p><p data-reading-number="2">Deuxième paragraphe inventé.</p>
    </article>
  </ReadingChrome></RecordsContext.Provider>)
}

it('marks a word as in review only once the queue has it, and says when a deferred one joins', async () => {
  vi.spyOn(wordsApi, 'list').mockResolvedValue([word('a', 'once', [0]), word('b', 'queued', [0, 1]), word('c', 'deferred', [0, 1]), word('d', 'pending', [0, 1])])
  const records = emptyRecords()
  records.wordReviews = [
    { at: new Date().toISOString(), wordId: 'b', availableOn: today, itemId: 'w-b', lemma: 'queued', meaningZh: '', partOfSpeech: '', lookups: 2 },
    { at: new Date().toISOString(), wordId: 'c', availableOn: tomorrow, itemId: 'w-c', lemma: 'deferred', meaningZh: '', partOfSpeech: '', lookups: 2 },
  ]
  open(records)
  const margin = await screen.findByRole('list', { name: '第 1 段' })
  const line = (lemma: string) => within(margin).getByText(lemma).closest('li')!
  expect(line('once').querySelector('small')).toBeNull()
  expect(line('queued')).toHaveTextContent('查过 2 次 · 已进复习')
  expect(line('deferred')).toHaveTextContent('查过 2 次 · 明天进复习')
  expect(line('pending')).toHaveTextContent('查过 2 次')
  expect(line('pending')).not.toHaveTextContent('复习')
})

it('moves between the paragraphs on the page shown in focus mode, also on page 2 of a paged book', async () => {
  vi.spyOn(wordsApi, 'list').mockResolvedValue([])
  HTMLElement.prototype.scrollIntoView = vi.fn()
  const state: RecordsState = { records: emptyRecords(), recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
    recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  render(<RecordsContext.Provider value={state}><ReadingChrome>
    <div className="page5-head-right" />
    <div className="reader-main"><article className="reader-article" data-source-kind="literature" data-source-id="texte-invente">
      {[201, 202, 203].map((number) => <p key={number} data-reading-number={number}>Paragraphe inventé {number}.</p>)}
    </article></div>
  </ReadingChrome></RecordsContext.Provider>)
  fireEvent.click(await screen.findByRole('button', { name: '专注' }))
  const current = () => document.querySelector('[data-rd-current]')?.getAttribute('data-reading-number')
  await waitFor(() => expect(current()).toBe('201'))
  fireEvent.keyDown(document, { key: 'ArrowDown' })
  await waitFor(() => expect(current()).toBe('202'))
  fireEvent.keyDown(document, { key: 'j' }); fireEvent.keyDown(document, { key: 'j' })
  await waitFor(() => expect(current()).toBe('203'))
  fireEvent.keyDown(document, { key: 'ArrowUp' })
  await waitFor(() => expect(current()).toBe('202'))
})
