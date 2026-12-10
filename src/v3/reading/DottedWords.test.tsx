import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WordRecord } from '@/learn/words.mjs'
import type { WordReview } from '@/learn/wordReviews.mjs'
import * as api from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { LearnRecords } from '../learn/types'
import { DottedText, DottedWords } from './DottedWords'
import * as events from './readingEvents'

/* The card of a dotted word: what it offers, and that none of it asks a model. */

const word = (id: string, lemma: string, more: Partial<WordRecord> = {}): WordRecord => ({ id, kind: 'word', lemma, partOfSpeech: '', gender: '', meaningZh: '', ipa: '', starred: false,
  createdAt: '2026-01-01', updatedAt: '2026-01-01', forms: [], ...more })
const records = (wordReviews: WordReview[] = []) => ({ directory: '/tmp/dotted', attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], wordReviews,
  settings: { dailyMinutes: 15, reasoningEffort: 'medium' } }) as unknown as LearnRecords
const state = (wordReviews?: WordReview[]) => ({ records: records(wordReviews) }) as RecordsState

function page(text: string, { noModel = false, accuracy = 'original', reviews }: { noModel?: boolean; accuracy?: string; reviews?: WordReview[] } = {}) {
  return render(<MemoryRouter><RecordsContext.Provider value={state(reviews)}>
    <DottedWords noModel={noModel}><article data-source-kind="book" data-source-id="book-0000000000000001" data-source-label="Revue" data-accuracy={accuracy}>
      <p data-paragraph={1} lang="fr"><DottedText text={text} /></p>
    </article></DottedWords>
  </RecordsContext.Provider></MemoryRouter>)
}
async function openCard(shown: string, name: string) {
  const dotted = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>('.v8-kept')].find((element) => element.textContent === shown)
    expect(found).toBeDefined()
    return found!
  })
  fireEvent.click(dotted)
  return within(await screen.findByRole('dialog', { name: `${name} 的释义` }))
}

const original = globalThis.ResizeObserver
type Translate = ReturnType<typeof api.translateServices>['translate']
let ai: ReturnType<typeof vi.fn<Translate>>
beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  ai = vi.fn<Translate>()
  vi.spyOn(api, 'translateServices').mockReturnValue({ translate: ai, speak: vi.fn().mockResolvedValue(new Blob()) })
  vi.spyOn(api.overridesApi, 'list').mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); globalThis.ResizeObserver = original })

it('closes with its own button and says the word is in the library', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([word('w1', 'fenêtre', { meaningZh: '窗户' })])
  page('La fenêtre est ouverte.')
  const card = await openCard('fenêtre', 'fenêtre')
  expect(card.getByText('窗户')).toBeVisible()
  expect(card.getByText('已在词库')).toBeVisible()
  expect(card.queryByRole('button', { name: '加入词库' })).not.toBeInTheDocument()
  fireEvent.click(card.getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('points to the translation in context when nothing is kept for the word, and not on a page that asks no model', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([word('w1', 'fenêtre')])
  const first = page('La fenêtre est ouverte.')
  expect((await openCard('fenêtre', 'fenêtre')).getByText('本机暂无释义，点下方「AI 语境翻译」结合当前段获取')).toBeVisible()
  first.unmount()
  page('La fenêtre est ouverte.', { noModel: true })
  const card = await openCard('fenêtre', 'fenêtre')
  expect(card.getByText('本机暂无释义')).toBeVisible()
  expect(card.queryByRole('button', { name: /AI/u })).not.toBeInTheDocument()
  expect(ai).not.toHaveBeenCalled()
})

it('shows a verb’s present tense in the card itself, and its note again', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([word('w1', 'regarder', { partOfSpeech: '动词', meaningZh: '看，注视' })])
  const asked = vi.spyOn(events, 'askQuickLookup')
  page('Camille regarde le jardin.', { noModel: true })
  const card = await openCard('regarde', 'regarder')
  fireEvent.click(card.getByRole('button', { name: '看变位' }))
  const forms = within(card.getByLabelText('regarder 现在时变位'))
  expect(forms.getByRole('button', { name: '朗读 regardons' })).toBeVisible()
  expect(forms.getAllByRole('button')).toHaveLength(6)
  expect(card.queryByText('看，注视')).not.toBeInTheDocument()
  expect(asked).not.toHaveBeenCalled()
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  fireEvent.click(card.getByRole('button', { name: '看释义' }))
  expect(card.getByText('看，注视')).toBeVisible()
})

it('lets a misread word of recognised text be put right on this Mac, without a translation', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([word('w1', 'fenêtre', { meaningZh: '窗户' })])
  const save = vi.spyOn(api.overridesApi, 'save').mockResolvedValue({ original: 'fenêtre', text: 'fenêtres' } as never)
  page('La fenêtre est ouverte.', { accuracy: 'ocr' })
  const card = await openCard('fenêtre', 'fenêtre')
  const field = card.getByRole('textbox', { name: '修正识别文字' })
  expect(field).toHaveValue('fenêtre')
  fireEvent.change(field, { target: { value: ' fenêtres ' } })
  fireEvent.click(card.getByRole('button', { name: '修正原文' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ original: 'fenêtre', text: 'fenêtres', accuracy: 'ocr' })))
  expect(save.mock.calls[0]?.[0].sourceRef).toMatchObject({ id: 'book-0000000000000001', paragraph: 1 })
  expect(await card.findByText(/已保存在本机/u)).toBeVisible()
  expect(ai).not.toHaveBeenCalled()
})

it('offers no correction on text that was not recognised', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([word('w1', 'fenêtre', { meaningZh: '窗户' })])
  page('La fenêtre est ouverte.')
  const card = await openCard('fenêtre', 'fenêtre')
  expect(card.queryByRole('textbox')).not.toBeInTheDocument()
  expect(api.overridesApi.list).not.toHaveBeenCalled()
})

it('puts a word in review that left the library back in it: one lookup on record, then the word', async () => {
  vi.spyOn(api.wordsApi, 'list').mockResolvedValue([])
  const lookup = vi.spyOn(api.wordsApi, 'lookup').mockResolvedValue({ lookups: 3 })
  const add = vi.spyOn(api.wordsApi, 'add').mockResolvedValue(word('w9', 'chemin'))
  const review: WordReview = { at: '2026-12-01T08:00:00.000Z', wordId: 'gone', availableOn: '2026-12-02', itemId: 'word:gone', lemma: 'chemin', meaningZh: '路', partOfSpeech: '名词', lookups: 2,
    sentence: { form: 'chemin', before: 'Une lampe éclaire le ', after: '.' } }
  page('Elle prend le chemin du jardin.', { reviews: [review] })
  const card = await openCard('chemin', 'chemin')
  fireEvent.click(card.getByRole('button', { name: '加入词库' }))
  await waitFor(() => expect(add).toHaveBeenCalledWith(expect.objectContaining({ lemma: 'chemin', meaningZh: '路' })))
  expect(add.mock.calls[0]?.[0].forms?.[0]).toMatchObject({ form: 'chemin', context: 'Elle prend le chemin du jardin.' })
  expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ lemma: 'chemin', form: 'chemin' }))
  expect(await card.findByText('已加入词库')).toBeVisible()
  expect(ai).not.toHaveBeenCalled()
})
