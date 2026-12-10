import { PlayerProvider } from '../shell/PlayerProvider'
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CahiersArticleReading, SelectionTranslation } from '@/lib/api'
import { sourceKey } from '@/learn/sourceRef.mjs'
import { examplesApi, frhelperApi, libraryApi, overridesApi, wordsApi } from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { LITERATURE } from '../learn/reading'
import { LiteratureReaderPage } from '../pages/LiteratureReader'
import { ReaderPage } from '../pages/Reader'
import { TranslationCard, type TranslateServices } from './SelectionTranslate'
import { readSelection, type SelectionPayload } from './selection'

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: PlayerProvider })

const ref = { kind: 'literature' as const, id: 'invented', label: 'Récit inventé', paragraph: 0 }
const target: SelectionPayload = { text: 'Elle marche près du fleuve.', sentence: 'Elle marche près du fleuve.', context: 'Elle marche près du fleuve.', sourceRef: ref, accuracy: 'original', rect: { left: 300, top: 100, bottom: 125, width: 100 } }
const translated: SelectionTranslation = { kind: 'sentence', selection: target.text, lemma: '', partOfSpeech: '', gender: '', meaningZh: '', translationZh: '她在河边走。', noteZh: '', cached: false }
const records: RecordsState = { records: { directory: '/tmp/test', settings: { dailyMinutes: 15 }, attempts: [], fluency: [], reading: [], flags: [], listening: [], writing: [], speaking: [] }, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordSpeaking: vi.fn(), recordWriting: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
const magazine: CahiersArticleReading = {
  issue: { id: 'issue-test', documentId: 'issue-test', title: 'Magazine', number: '1' },
  article: { id: 'article-test', issueId: 'issue-test', title: 'Le fleuve', author: 'Test', level: 'B1', pages: [2], readMinutes: 1, cadenceDays: 1, wordCount: 20, focusZh: '', questionZh: '',
    spreads: [{ page: 2, wordCount: 20, standfirst: 'Un matin calme.', text: target.text }] },
  originalUrl: '', sequence: { index: 1, total: 1 },
}
const rect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(300, 100, 100, 25) })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1040, 700))
  HTMLElement.prototype.scrollIntoView = vi.fn(); HTMLElement.prototype.scrollTo = vi.fn()
  vi.spyOn(examplesApi, 'list').mockResolvedValue({ examples: [], daily: {} })
  vi.spyOn(examplesApi, 'add').mockImplementation((event) => Promise.resolve(event))
  vi.spyOn(wordsApi, 'list').mockResolvedValue([])
  vi.spyOn(frhelperApi, 'status').mockResolvedValue({ available: false })
  vi.spyOn(overridesApi, 'list').mockResolvedValue([])
  vi.spyOn(overridesApi, 'save').mockImplementation((input) => Promise.resolve({ ...input, key: sourceKey(input.sourceRef), accuracy: 'ocr-verified', at: new Date().toISOString() }))
})
afterEach(() => {
  cleanup(); window.getSelection()?.removeAllRanges(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  if (rect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', rect)
  else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})
function select(element: Element, start = 0, end = element.textContent.length) {
  const range = document.createRange()
  range.setStart(element.firstChild!, start); range.setEnd(element.firstChild!, end)
  window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range)
  return readSelection(document.querySelector('main'))
}
describe('SelectionPayload from actual readers', () => {
  it('uses literature file ids, zero-based paragraph numbers, and default original accuracy', () => {
    const doc = LITERATURE[0]
    render(<MemoryRouter initialEntries={[`/library/literature/${doc.id}`]}><RecordsContext.Provider value={records}><Routes><Route path="/library/literature/:id" element={<main><LiteratureReaderPage /></main>} /></Routes></RecordsContext.Provider></MemoryRouter>)
    const paragraph = document.querySelector('[data-paragraph="0"] > p')!
    const payload = select(paragraph, 0, 10)!
    expect(payload.sourceRef).toEqual({ kind: 'literature', id: doc.id, label: doc.title, paragraph: 0 })
    expect(payload.accuracy).toBe('original')
    expect(payload.context).toBe(doc.paragraphs[0].replace(/\s+/gu, ' ').trim().slice(0, 1800))
    expect(payload.sentence).toContain(payload.text)
    expect(payload.rect).toEqual({ left: 300, top: 100, bottom: 125, width: 100 })
  })
  it.each([false, true])('uses article ids and stable paragraph indices including the standfirst (ocr=%s)', async (ocr) => {
    vi.spyOn(libraryApi, 'cahiersArticle').mockResolvedValue({ ...magazine, issue: { ...magazine.issue, ...(ocr ? { textSource: 'ocr' as const } : {}) } })
    render(<MemoryRouter initialEntries={['/library/cahiers/article-test']}><RecordsContext.Provider value={records}><Routes><Route path="/library/cahiers/:articleId" element={<main><ReaderPage /></main>} /></Routes></RecordsContext.Provider></MemoryRouter>)
    await screen.findByRole('heading', { name: magazine.article.title })
    const payload = select(document.querySelector('[data-paragraph="1"] > p')!)!
    expect(payload).toMatchObject({ text: target.text, sourceRef: { kind: 'magazine', id: 'article-test', label: 'Le fleuve', paragraph: 1 }, accuracy: ocr ? 'ocr' : 'original' })
  })
  it('reads inherited page/unit/accuracy metadata and legacy source labels, but rejects cross-paragraph selections and controls', () => {
    render(<main><article data-source-kind="textbook" data-source-id="latelier-b2" data-reading-source="L’atelier" data-source-unit="3" data-page="54" data-accuracy="joined">
      <p data-paragraph="0">Elle parle. Il attend.</p><p>Autre paragraphe.</p><button>Fermer</button>
    </article></main>)
    const paragraphs = document.querySelectorAll('p')
    const payload = select(paragraphs[0], 17, 18)!
    expect(payload.text).toBe('attend')
    expect(payload.sentence).toBe('Il attend.')
    expect(payload.sourceRef).toMatchObject({ kind: 'textbook', id: 'latelier-b2', unit: '3', page: 54, paragraph: 0, label: 'L’atelier' })
    expect(payload.accuracy).toBe('joined')
    document.querySelector('article')!.setAttribute('data-accuracy', 'asr')
    expect(select(paragraphs[0], 17, 18)).toBeUndefined()
    document.querySelector('article')!.setAttribute('data-accuracy', 'joined')
    select(paragraphs[0], 17, 18)
    const range = window.getSelection()!.getRangeAt(0); range.setEnd(paragraphs[1].firstChild!, 5)
    expect(readSelection(document.querySelector('main'))).toBeUndefined()
    expect(select(document.querySelector('button')!)).toBeUndefined()
  })
})
describe('editable selection card', () => {
  it('hides the stale analysis while editing, then adds the corrected word with structured and legacy sources', async () => {
    const lexical = { ...translated, kind: 'lexical' as const, lemma: 'porter', partOfSpeech: '动词', meaningZh: '携带', translationZh: '' }
    const services: TranslateServices = { translate: vi.fn().mockResolvedValue(lexical), speak: vi.fn() }
    const add = vi.spyOn(wordsApi, 'add').mockResolvedValue({} as Awaited<ReturnType<typeof wordsApi.add>>)
    const user = userEvent.setup()
    render(<TranslationCard target={{ ...target, text: 'portais', sentence: 'Je portais une lampe.', context: 'Je portais une lampe.' }} services={services} onClose={vi.fn()} />)
    await screen.findByRole('button', { name: '入库' })
    const editor = screen.getByRole('textbox', { name: '修改划选文字' })
    fireEvent.change(editor, { target: { value: 'porte' } })
    expect(screen.queryByRole('button', { name: '入库' })).not.toBeInTheDocument()
    await user.keyboard('{Enter}')
    await user.click(await screen.findByRole('button', { name: '入库' }))
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ forms: [{ form: 'porte', context: 'Je porte une lampe.', source: ref.label, sourceRef: ref, at: expect.any(String) as string }] }))
  })
  it('commits Enter and blur, never stores original-text overrides, and collects the edit with the original anchor even if translation fails', async () => {
    const services: TranslateServices = { translate: vi.fn().mockResolvedValue(translated), speak: vi.fn() }
    const user = userEvent.setup()
    render(<TranslationCard target={target} services={services} onClose={vi.fn()} />)
    const editor = screen.getByRole('textbox', { name: '修改划选文字' })
    expect(editor).toHaveFocus()
    fireEvent.change(editor, { target: { value: 'Il marche près du fleuve.' } })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(services.translate).toHaveBeenLastCalledWith({ selection: 'Il marche près du fleuve.', context: target.context }, expect.any(AbortSignal)))
    vi.mocked(services.translate).mockRejectedValue(new Error('离线。'))
    await user.click(screen.getByRole('button', { name: '下划线' }))
    expect(await screen.findByText('已保存例句（下划线）。')).toBeVisible()
    expect(await screen.findByRole('alert')).toHaveTextContent('例句已保存，翻译未完成')
    expect(examplesApi.add).toHaveBeenCalledWith(expect.objectContaining({ type: 'collect', text: 'Il marche près du fleuve.', anchor: target.text, sourceRef: ref, style: 'underline' }))
    expect(overridesApi.save).not.toHaveBeenCalled()
  })
  it('reads and persists only the matching OCR override, and marks it verified', async () => {
    const services: TranslateServices = { translate: vi.fn().mockResolvedValue(translated), speak: vi.fn() }
    vi.mocked(overridesApi.list).mockResolvedValue([{ key: sourceKey(ref), sourceRef: ref, original: target.text, text: 'Elle marche au bord du fleuve.', accuracy: 'ocr-verified', at: '2026-10-24T00:00:00Z' }])
    const user = userEvent.setup()
    render(<TranslationCard target={{ ...target, accuracy: 'ocr' }} services={services} onClose={vi.fn()} />)
    const editor = await screen.findByRole('textbox', { name: '修改划选文字' })
    await waitFor(() => expect(editor).toHaveValue('Elle marche au bord du fleuve.'))
    expect(screen.getByText('文字已核对')).toBeVisible()
    expect(services.translate).not.toHaveBeenCalledWith(expect.objectContaining({ selection: target.text }), expect.anything())
    fireEvent.change(editor, { target: { value: 'Il marche au bord du fleuve.' } }); await user.tab()
    await waitFor(() => expect(overridesApi.save).toHaveBeenCalledWith({ sourceRef: ref, original: target.text, text: 'Il marche au bord du fleuve.', accuracy: 'ocr' }))
    expect(overridesApi.list).toHaveBeenCalledWith(sourceKey(ref))
  })
  it('does not save collection on an override failure and leaves a retry at the edit', async () => {
    vi.mocked(overridesApi.save).mockRejectedValue(new Error('磁盘不可写。'))
    const services: TranslateServices = { translate: vi.fn().mockResolvedValue(translated), speak: vi.fn() }
    const user = userEvent.setup()
    render(<TranslationCard target={{ ...target, accuracy: 'ocr' }} services={services} onClose={vi.fn()} />)
    const editor = screen.getByRole('textbox', { name: '修改划选文字' })
    await waitFor(() => expect(editor).toBeEnabled())
    fireEvent.change(editor, { target: { value: 'Il marche près du fleuve.' } })
    await user.click(screen.getByRole('button', { name: '底色' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('修改没有保存上')
    expect(examplesApi.add).not.toHaveBeenCalled()
  })
})
