import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { validateWordInput, validateWordRecord, type WordRecord } from '@/learn/words.mjs'
import { filterWords, isConjugatableVocabularyVerb, isVocabularyVerb, moveWord, wordPage, wordSourceUrl } from './presentation'
import { WordsPage } from '../pages/Words'
import { frhelperApi, wordsApi } from '../api'

const OriginalResizeObserver = globalThis.ResizeObserver
const at = '2026-10-30T00:00:00Z'
const word = (index: number, changes: Partial<WordRecord> = {}) => validateWordRecord({ ...validateWordInput({ lemma: `mot-${index}`, meaningZh: `自编词 ${index}`, starred: index % 2 === 0 }), id: `w-${index}`, createdAt: at, updatedAt: at, ...changes })
afterEach(() => { globalThis.ResizeObserver = OriginalResizeObserver; cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('paginates 2646 synthetic words without dropping or duplicating any identity; resizing preserves the selection', () => {
  const words = Array.from({ length: 2646 }, (_, i) => word(i))
  for (const size of [3, 8, 12]) {
    const visited = Array.from({ length: Math.ceil(words.length / size) }, (_, page) => wordPage(words, words[page * size].id, size).items).flat()
    expect(visited.map((word) => word.id)).toEqual(words.map((word) => word.id))
    expect(wordPage(words, 'w-2645', size).selected?.id).toBe('w-2645')
  }
  expect(wordPage([], undefined, 8)).toMatchObject({ page: 1, pages: 1, items: [], selected: undefined })
  expect(wordPage(words, 'deleted', 3).selected?.id).toBe('w-0')
})
it('combines supported filters, searches encountered forms and Chinese, and sorts numerically in French', () => {
  const words = [word(10), word(2, { lemma: 'porter', partOfSpeech: '动词', forms: [{ form: 'portais', context: 'Je portais un sac.', source: '自编', at }] }), word(1, { partOfSpeech: '名词', kind: 'phrase' })]
  expect(filterWords(words, 'PORTAIS', 'verb', true, 'recent').map((word) => word.id)).toEqual(['w-2'])
  expect(filterWords(words, '自编词 1', 'all', false, 'alphabetical').map((word) => word.id)).toEqual(['w-1', 'w-10'])
  expect(filterWords(words, '', 'noun', true, 'recent')).toEqual([])
  expect(filterWords(words, '', 'phrase', false, 'recent').map((word) => word.id)).toEqual(['w-1'])
  expect(moveWord(0, 'ArrowUp', 2646, 8)).toBe(0)
  expect(moveWord(2645, 'ArrowDown', 2646, 8)).toBe(2645)
  expect(moveWord(7, 'PageDown', 2646, 8)).toBe(15)
  expect(moveWord(7, 'End', 2646, 8)).toBe(2645)
})
it('treats a vocabulary word as a verb by its part of speech, using -er spelling only when none is recorded', () => {
  // Nouns and adjectives spelled like -er verbs stay out (user 10-30: « acier » was listed as a verb).
  for (const [lemma, partOfSpeech] of [['acier', '阳性名词'], ['premier', '形容词'], ['prisonnier', '名词；形容词']]) {
    expect(isVocabularyVerb({ lemma, partOfSpeech })).toBe(false); expect(isConjugatableVocabularyVerb({ lemma, partOfSpeech })).toBe(false)
  }
  for (const [lemma, partOfSpeech] of [['porter', '动词'], ['boucher', '动词；阳性名词'], ['se connecter', '动词短语'], ['se retrouver', '代词式动词'], ['parler', 'v.t.']]) {
    expect(isConjugatableVocabularyVerb({ lemma, partOfSpeech })).toBe(true)
  }
  // Without a part of speech the spelling still decides; a verb Parcours cannot conjugate stays out of the library.
  expect(isConjugatableVocabularyVerb({ lemma: 'préconiser', partOfSpeech: '' })).toBe(true)
  expect(isVocabularyVerb({ lemma: 'coudre', partOfSpeech: '动词' })).toBe(true)
  expect(isConjugatableVocabularyVerb({ lemma: 'coudre', partOfSpeech: '动词' })).toBe(false)
  const words = [word(1, { lemma: 'acier', partOfSpeech: '阳性名词' }), word(2, { lemma: 'porter', partOfSpeech: '动词' }), word(3, { lemma: 'préconiser', partOfSpeech: '' })]
  expect(filterWords(words, '', 'verb', false, 'alphabetical').map((entry) => entry.lemma)).toEqual(['porter', 'préconiser'])
})
it('links only supported sources, without inventing an example ID for a word encounter', () => {
  expect(wordSourceUrl({ kind: 'textbook', id: 'authored-book', label: '自编书', page: 3 })).toBe('/library/textbooks/authored-book/3')
  expect(wordSourceUrl({ kind: 'literature', id: 'authored', label: '自编文', paragraph: 0 })).toBe('/library/literature/authored?paragraph=0')
  expect(wordSourceUrl({ kind: 'free', id: 'authored', label: '自编' })).toBeUndefined()
  // 书库: an imported textbook page and an imported magazine article open their own readers.
  expect(wordSourceUrl({ kind: 'textbook', id: 'book-0123456789abcdef', label: '自编教材', page: 7 })).toBe('/library/textbooks/imported/book-0123456789abcdef/pages/7')
  expect(wordSourceUrl({ kind: 'magazine', id: 'book-0123456789abcdef-a2', label: '自编杂志', paragraph: 1 })).toBe('/library/magazines/book-0123456789abcdef-a2?paragraph=1')
  expect(wordSourceUrl({ kind: 'magazine', id: 'authored-article', label: '自编手册' })).toBe('/library/cahiers/authored-article')
})
it('moves through the scrolling index with arrows and PageUp/PageDown, Enter focuses detail, and filters reset the selection', async () => {
  const words = Array.from({ length: 12 }, (_, i) => word(i))
  vi.spyOn(wordsApi, 'list').mockResolvedValue(words)
  vi.spyOn(frhelperApi, 'status').mockResolvedValue({ available: false })
  let resize: ResizeObserverCallback = () => {}
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) { resize = callback }
    // Four 46px rows are in view.
    observe() { resize([{ contentRect: { height: 184 } } as ResizeObserverEntry], this) }
    disconnect() {} unobserve() {}
  }
  const user = userEvent.setup()
  render(<MemoryRouter><WordsPage /></MemoryRouter>)
  const list = await screen.findByRole('list', { name: '词条列表' })
  // Every word is in the index; it scrolls instead of paging.
  expect(within(list).getAllByRole('button')).toHaveLength(12)
  expect(screen.queryByRole('button', { name: '下一页' })).not.toBeInTheDocument()
  within(list).getAllByRole('button')[0].focus()
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
  expect(within(list).getByRole('button', { pressed: true })).toHaveFocus()
  expect(within(list).getByRole('button', { pressed: true })).toHaveTextContent('mot-3')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(screen.getByRole('region', { name: '词条详情' })).toHaveFocus())
  expect(screen.getByRole('heading', { name: 'mot-3' })).toBeVisible()
  within(list).getByRole('button', { pressed: true }).focus()
  await user.keyboard('{PageDown}')
  expect(within(list).getByRole('button', { pressed: true })).toHaveTextContent('mot-7')
  // A taller index moves further per page, and resizing keeps the selected word.
  act(() => resize([{ contentRect: { height: 276 } } as ResizeObserverEntry], {} as ResizeObserver))
  expect(screen.getByRole('heading', { name: 'mot-7' })).toBeVisible()
  await user.keyboard('{PageUp}')
  expect(within(list).getByRole('button', { pressed: true })).toHaveTextContent('mot-1')
  await user.keyboard('{End}')
  expect(within(list).getByRole('button', { pressed: true })).toHaveFocus()
  expect(screen.getByRole('heading', { name: 'mot-11' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: '只看星标' }))
  expect(screen.getByRole('heading', { name: 'mot-0' })).toBeVisible()
  expect(within(screen.getByRole('list', { name: '词条列表' })).getAllByRole('button')).toHaveLength(6)
  await user.type(screen.getByRole('searchbox', { name: '搜索词汇' }), '自编词 2')
  expect(within(screen.getByRole('list', { name: '词条列表' })).getAllByRole('button')).toHaveLength(1)
  expect(screen.getByRole('heading', { name: 'mot-2' })).toBeVisible()
})
