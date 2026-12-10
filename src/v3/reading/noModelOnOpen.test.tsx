import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WordRecord } from '@/learn/words.mjs'
import * as api from '../api'
import { LITERATURE } from '../learn/reading'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { LearnRecords } from '../learn/types'
import { LiteratureReaderPage } from '../pages/LiteratureReader'
import { ImportedTextbookPage } from '../pages/ImportedBook'
import { uploadedBooksApi } from '../learn/uploadedBooks'
import { BookContext } from '../textbook/context'
import { TextbookReader } from '../textbook/Reader'
import type { Textbook } from '../textbook/types'
import { TranscriptReading } from './TranscriptReading'

/* Opening a text never asks a model for anything: no translation, no explanation. The dotted
   words and their cards are built from what is already kept on this Mac. A translation or an
   explanation is asked only by its own button. */

const AI = /\/api\/(?:translate|reading\/explain|ai\/|writing|material)/u
const doc = LITERATURE[0]
const records: LearnRecords = { directory: '/tmp/no-model', attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], settings: { dailyMinutes: 15, reasoningEffort: 'medium' } }
const state: RecordsState = { records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
  recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
// A word of the text's first paragraph, kept as if it had been looked up before.
const first = /[\p{L}]{6,}/u.exec(doc.paragraphs[0])![0]
const kept: WordRecord = { id: 'w-kept', kind: 'word', lemma: first.toLowerCase(), partOfSpeech: '', gender: '', meaningZh: '自编释义', ipa: '', starred: false,
  createdAt: '2026-01-01', updatedAt: '2026-01-01', forms: [{ form: first, context: doc.paragraphs[0].slice(0, 80), source: '读书', at: '2026-01-01T00:00:00.000Z' }] }

const original = globalThis.ResizeObserver
let requests: string[]
beforeEach(() => {
  requests = []
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.scrollTo = vi.fn()
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    requests.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    return Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }))
  }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); globalThis.ResizeObserver = original })

it('opens a text, dots its kept words and shows a word card without any translation or explanation request', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([kept])
  const explain = vi.spyOn(api, 'explainParagraph')
  const translate = vi.fn()
  vi.spyOn(api, 'translateServices').mockReturnValue({ translate, speak: vi.fn() })
  render(<MemoryRouter initialEntries={[`/library/literature/${doc.id}`]}>
    <RecordsContext.Provider value={state}><Routes><Route path="/library/literature/:id" element={<LiteratureReaderPage />} /></Routes></RecordsContext.Provider>
  </MemoryRouter>)
  const dotted = await waitFor(() => {
    const word = document.querySelector<HTMLElement>('.v8-kept')
    expect(word).not.toBeNull()
    return word!
  })
  expect(dotted).toHaveTextContent(first)
  fireEvent.click(dotted)
  const card = await screen.findByRole('dialog', { name: `${kept.lemma} 的释义` })
  expect(within(card).getByText('自编释义')).toBeVisible()
  expect(within(card).getByRole('button', { name: 'AI 语境翻译' })).toBeVisible()
  expect(explain).not.toHaveBeenCalled()
  expect(translate).not.toHaveBeenCalled()
  expect(requests.filter((url) => AI.test(url))).toEqual([])
})

/* The other plain-text readers that dot kept words: the built-in textbook's text layer, an imported
   textbook's pages and a finished listening's transcript. Opening them asks no model either. */
const noted: WordRecord = { ...kept, id: 'w-fenetre', lemma: 'fenêtre', meaningZh: '窗户', forms: [] }
async function expectLocalCard() {
  const dotted = await waitFor(() => {
    const word = document.querySelector<HTMLElement>('.v8-kept')
    expect(word).not.toBeNull()
    return word!
  })
  expect(dotted).toHaveTextContent('fenêtre')
  fireEvent.click(dotted)
  const card = await screen.findByRole('dialog', { name: 'fenêtre 的释义' })
  expect(within(card).getByText('窗户')).toBeVisible()
  expect(requests.filter((url) => AI.test(url))).toEqual([])
}

it('dots kept words on the built-in textbook’s text layer without asking a model', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([noted])
  const page = { key: '22', page: 22, order: 22, width: 600, height: 800, sourceRef: { kind: 'textbook' as const, id: 'latelier-a1', label: 'Livre inventé', page: 22 } }
  const book: Textbook = { id: 'latelier-a1', title: 'Livre inventé', sourceRef: page.sourceRef, format: 'epub', pageCount: 1, pages: [page], units: [], sections: [], media: [] }
  const text = vi.fn().mockResolvedValue({ lines: [{ id: '1', text: 'Elle ouvre la fenêtre.', bbox: { x: 40, y: 60, width: 260, height: 20 }, accuracy: 'joined' }], paragraphs: [{ text: 'Elle ouvre la fenêtre.', lineIds: ['1'] }] })
  render(<MemoryRouter initialEntries={['/library/textbooks/latelier-a1/22']}><RecordsContext.Provider value={state}>
    <BookContext.Provider value={{ book, text, view: vi.fn().mockResolvedValue(undefined), play: vi.fn(), image: vi.fn() }}>
      <Routes><Route path="/library/textbooks/:id/:page" element={<TextbookReader />} /></Routes>
    </BookContext.Provider></RecordsContext.Provider></MemoryRouter>)
  await expectLocalCard()
})

it('dots kept words on an imported textbook’s pages without asking a model', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([noted])
  const id = 'book-5555555555555555'
  vi.spyOn(uploadedBooksApi, 'textbook').mockResolvedValue({ id, kind: 'textbook', title: 'Méthode inventée', author: '', level: 'A1', levelReasonZh: '', textSource: 'text', pageCount: 4, processedAt: '2026-11-26T09:00:00.000Z',
    sections: [{ title: 'Unité 1', pages: { from: 1, to: 4 } }], exercisePages: [], listeningPages: [] })
  vi.spyOn(uploadedBooksApi, 'textbookPages').mockResolvedValue({ title: 'Méthode inventée', accuracy: 'original', section: 'Unité 1', pages: [{ page: 2, text: 'Elle ouvre la fenêtre.', wordCount: 4 }] })
  render(<MemoryRouter initialEntries={[`/library/textbooks/imported/${id}/pages/2`]}><RecordsContext.Provider value={state}>
    <Routes><Route path="/library/textbooks/imported/:id/pages/:page" element={<ImportedTextbookPage />} /></Routes>
  </RecordsContext.Provider></MemoryRouter>)
  await expectLocalCard()
})

it('dots kept words in a finished listening’s transcript without asking a model', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([noted])
  render(<MemoryRouter><RecordsContext.Provider value={state}>
    <TranscriptReading source={{ kind: 'rfi', id: 'invented', label: 'Programme inventé' }} text="Elle ouvre la fenêtre. Il fait beau." blindEvidence={['Il fait beau.']} />
  </RecordsContext.Provider></MemoryRouter>)
  await expectLocalCard()
})
