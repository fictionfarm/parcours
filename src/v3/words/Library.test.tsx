import { PlayerProvider } from '../shell/PlayerProvider'
import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SelectionTranslation } from '@/lib/api'
import { validateWordInput, validateWordRecord, type WordRecord } from '@/learn/words.mjs'
import { frhelperApi, referenceApi, wordsApi } from '../api'
import { TranslationCard, type TranslateServices } from '../reading/SelectionTranslate'
import { WordsPage } from '../pages/Words'
import { VerbPage, VerbsPage } from '../pages/Verbs'
import { TensesPage } from '../pages/Tenses'
import { WordsSummary } from './WordComponents'
import tenseFixture from '../../../tests/fixtures/step6a-tenses.json'
import approvedTenses from '../../../content/reference/tenses.json'
import type { TenseReference } from './types'

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: PlayerProvider })

const OriginalResizeObserver = globalThis.ResizeObserver
const at = '2026-10-23T00:00:00Z'
const word = (lemma = 'porter', changes: Partial<WordRecord> = {}) => validateWordRecord({ ...validateWordInput({ lemma, partOfSpeech: '动词', meaningZh: '携带', forms: [{ form: 'portais', context: 'Je portais une lampe.', source: 'Récit inventé', at }] }), id: 'word-1', createdAt: at, updatedAt: at, ...changes })
const lexical: SelectionTranslation = { kind: 'lexical', lemma: 'porter', selection: 'portais', partOfSpeech: '动词', gender: '', meaningZh: '携带', translationZh: '', noteZh: '', cached: false }
let entries: WordRecord[]
beforeEach(() => {
  globalThis.ResizeObserver = class { constructor(private callback: ResizeObserverCallback) {} observe() { this.callback([{ contentRect: { height: 640 } } as ResizeObserverEntry], this) } unobserve() {} disconnect() {} }
  entries = []
  vi.spyOn(wordsApi, 'list').mockImplementation(() => Promise.resolve([...entries]))
  vi.spyOn(wordsApi, 'lookup').mockResolvedValue({ lookups: 1 })
  vi.spyOn(wordsApi, 'add').mockImplementation((input) => {
    const saved = word(input.lemma, { ...input, kind: 'word' })
    entries = [saved]; return Promise.resolve(saved)
  })
  vi.spyOn(frhelperApi, 'status').mockResolvedValue({ available: false })
  vi.spyOn(frhelperApi, 'open').mockResolvedValue({ opened: true })
})
afterEach(() => { globalThis.ResizeObserver = OriginalResizeObserver; cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function card(result = lexical) {
  const services: TranslateServices = { translate: vi.fn().mockResolvedValue(result), speak: vi.fn().mockResolvedValue(new Blob()) }
  const onClose = vi.fn()
  render(<TranslationCard target={{ text: result.selection, context: 'Je portais une lampe.', sentence: 'Je portais une lampe.', sourceRef: { kind: 'literature', id: 'recit', label: 'Récit inventé' }, accuracy: 'original', rect: { left: 250, top: 100, bottom: 120, width: 50 } }} onClose={onClose} services={services} />)
  return { services, onClose }
}

describe('selection capture into the word library', () => {
  it('reveals analysis only on hover/focus and saves the lemma plus the exact encounter', async () => {
    const user = userEvent.setup()
    const { onClose } = card()
    expect(await screen.findByText('原形')).toBeVisible()
    expect(screen.getByRole('tooltip', { hidden: true })).not.toBeVisible()
    const trigger = screen.getByRole('button', { name: '这是哪个形式？' })
    await user.hover(trigger)
    expect(screen.getByRole('tooltip')).toHaveTextContent('未完成过去时 · je / tu')
    await user.unhover(trigger)
    expect(screen.getByRole('tooltip', { hidden: true })).not.toBeVisible()
    await user.tab()
    expect(trigger).toHaveFocus()
    expect(screen.getByRole('tooltip')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('tooltip', { hidden: true })).not.toBeVisible()
    expect(onClose).not.toHaveBeenCalled()
    await user.tab()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('button', { name: '已入库' })).toBeDisabled()
    expect(wordsApi.add).toHaveBeenCalledWith(expect.objectContaining({ lemma: 'porter', meaningZh: '携带', forms: [{ form: 'portais', context: 'Je portais une lampe.', source: 'Récit inventé', sourceRef: { kind: 'literature', id: 'recit', label: 'Récit inventé' }, at: expect.any(String) as string }] }))
  })
  it('records the lookup without saving, once per translated text, and says when it joins review', async () => {
    card()
    expect(await screen.findByText('已记下这次查词，再查一次会进复习')).toBeVisible()
    expect(wordsApi.lookup).toHaveBeenCalledOnce()
    expect(wordsApi.lookup).toHaveBeenCalledWith(expect.objectContaining({ lemma: 'porter', form: 'portais', context: 'Je portais une lampe.', meaningZh: '携带',
      sourceRef: { kind: 'literature', id: 'recit', label: 'Récit inventé' } }))
    expect(wordsApi.add).not.toHaveBeenCalled()
    cleanup()
    vi.mocked(wordsApi.lookup).mockResolvedValueOnce({ lookups: 2, review: { itemId: 'w-x', wordId: 'x', at: '', availableOn: '2026-12-03', lemma: 'porter', meaningZh: '携带', partOfSpeech: '动词', lookups: 2 } })
    card()
    expect(await screen.findByText('第 2 次查这个词，已进复习')).toBeVisible()
  })
  it('does not analyse a plural noun spelled like an -er verb as a verb form', async () => {
    card({ ...lexical, lemma: 'acier', selection: 'aciers', partOfSpeech: '阳性名词', meaningZh: '钢' })
    expect(await screen.findByText('acier')).toBeVisible()
    expect(screen.queryByText('原形')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '这是哪个形式？' })).not.toBeInTheDocument()
  })
  it('shows an existing word but still merges the new form, and keeps failed saves retryable', async () => {
    entries = [word()]
    vi.mocked(wordsApi.add).mockRejectedValueOnce(new Error('磁盘不可写。'))
    const user = userEvent.setup()
    card()
    // 已在词库 is a status; the button beside it says what it does.
    expect(await screen.findByText('已在词库')).not.toHaveAttribute('role', 'button')
    expect(screen.queryByRole('button', { name: '已在词库' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: '记下这一处' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('磁盘不可写')
    expect(screen.queryByRole('button', { name: '已记下' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '记下这一处' }))
    expect(await screen.findByRole('button', { name: '已记下' })).toBeVisible()
    expect(wordsApi.add).toHaveBeenCalledTimes(2)
  })
  it('keeps sentences out of the library and hides the unavailable dictionary action', async () => {
    card({ ...lexical, kind: 'sentence', selection: 'Je portais une lampe.', lemma: '', translationZh: '我拿着一盏灯。' })
    expect(await screen.findByText('我拿着一盏灯。')).toBeVisible()
    expect(screen.queryByRole('button', { name: '入库' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '在法语助手里查' })).not.toBeInTheDocument()
    expect(wordsApi.add).not.toHaveBeenCalled()
  })
  it('uses the lemma for installed French helper and announces launch failures', async () => {
    vi.mocked(frhelperApi.status).mockResolvedValue({ available: true })
    vi.mocked(frhelperApi.open).mockRejectedValue(new Error('没有打开。'))
    const user = userEvent.setup()
    card()
    await user.click(await screen.findByRole('button', { name: '在法语助手里查' }))
    expect(frhelperApi.open).toHaveBeenCalledWith('porter')
    expect(await screen.findByRole('alert')).toHaveTextContent('没有打开')
  })
})

describe('word, verb and tense pages', () => {
  it('searches Chinese and French, filters, saves edits and confirms deletion', async () => {
    entries = [word(), word('lampe', { id: 'noun', partOfSpeech: 'n. f.', gender: 'f', meaningZh: '灯', starred: true, forms: [], frhelper: { definition: 'n. f. 灯（原创测试）' } })]
    vi.spyOn(wordsApi, 'patch').mockImplementation((id, patch) => {
      entries = entries.map((entry) => entry.id === id ? { ...entry, ...patch } : entry)
      window.dispatchEvent(new Event('parcours:words-changed'))
      return Promise.resolve(entries.find((entry) => entry.id === id)!)
    })
    const remove = vi.spyOn(wordsApi, 'remove').mockResolvedValue({ deleted: true })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/words?word=noun']}><WordsPage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'lampe' })).toBeVisible()
    expect(screen.getByText('n. f. 灯（原创测试）')).not.toBeVisible()
    await user.type(screen.getByRole('searchbox'), '灯')
    expect(screen.queryByText('porter')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '只看星标' }))
    await user.click(screen.getByText('编辑词条'))
    const meaning = screen.getByRole('textbox', { name: '中文意思' })
    await user.clear(meaning); await user.type(meaning, '我的灯')
    await user.click(screen.getByRole('button', { name: '保存意思' }))
    expect(wordsApi.patch).toHaveBeenLastCalledWith('noun', { meaningZh: '我的灯' })
    await user.click(screen.getByRole('button', { name: '删除词条' }))
    expect(remove).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: '删除词条' }))
    expect(remove).toHaveBeenCalledWith('noun')
  })
  it('offers pronunciation for French headwords only, not for a Chinese entry without its French yet', async () => {
    entries = [word('黄昏', { id: 'zh', kind: 'zh', partOfSpeech: '', meaningZh: '', forms: [] }), word('lampe', { id: 'noun', partOfSpeech: 'n. f.', meaningZh: '灯', forms: [] })]
    const view = render(<MemoryRouter initialEntries={['/words?word=zh']}><WordsPage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: '黄昏' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '朗读 ‹黄昏›' })).not.toBeInTheDocument()
    view.unmount()
    render(<MemoryRouter initialEntries={['/words?word=noun']}><WordsPage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'lampe' })).toBeVisible()
    expect(screen.getAllByRole('button', { name: '朗读 ‹lampe›' }).length).toBeGreaterThan(0)
  })
  it('shows counts and only the five most recently added words', async () => {
    entries = Array.from({ length: 7 }, (_, index) => word(`mot-${index}`, { id: `w-${index}`, createdAt: `2026-10-${String(index + 10)}T00:00:00Z`, starred: index < 2 }))
    render(<MemoryRouter><WordsSummary /></MemoryRouter>)
    expect(await screen.findByText('共 7 个 · 星标 2 个')).toBeVisible()
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    expect(screen.queryByText('mot-0')).not.toBeInTheDocument()
  })
  it('marks personal verbs, renders tables and links the single-verb practice', async () => {
    entries = [word()]
    render(<MemoryRouter><VerbsPage /></MemoryRouter>)
    await userEvent.setup().type(screen.getByRole('searchbox', { name: '搜索动词' }), 'porter')
    const link = await screen.findByRole('link', { name: /^porter/ })
    expect(link.closest('li')).toHaveTextContent('词汇库')
    cleanup()
    // A noun spelled like an -er verb is not offered as one, neither in the list nor from its word entry.
    entries = [word(), word('acier', { id: 'steel', partOfSpeech: '阳性名词', meaningZh: '钢', forms: [] })]
    render(<MemoryRouter><VerbsPage /></MemoryRouter>)
    await userEvent.setup().type(screen.getByRole('searchbox', { name: '搜索动词' }), 'acier')
    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索动词' })).toHaveValue('acier'))
    expect(screen.queryByRole('link', { name: /^acier/ })).not.toBeInTheDocument()
    cleanup()
    render(<MemoryRouter initialEntries={['/words?word=steel']}><WordsPage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'acier' })).toBeVisible()
    expect(screen.queryByRole('link', { name: '打开动词库' })).not.toBeInTheDocument()
    cleanup()
    render(<MemoryRouter initialEntries={['/verbs/porter']}><Routes><Route path="/verbs/:inf" element={<VerbPage />} /></Routes></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'porter', level: 2 })).toHaveFocus()
    expect(screen.getByText('按规则推出')).toBeVisible()
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(within(screen.getByRole('table')).getByText('portons')).toBeVisible()
    const groups = within(screen.getByRole('radiogroup', { name: '时态分组' }))
    fireEvent.click(groups.getByRole('radio', { name: '条件' }))
    expect(within(screen.getByRole('table')).getByText('porterions')).toBeVisible()
    fireEvent.click(groups.getByRole('radio', { name: '虚拟与命令' }))
    expect(within(screen.getByRole('table')).getByText('portions')).toBeVisible()
    // Five groups cover the fourteen tenses, each tense in one column.
    const heads = new Set<string>()
    for (const radio of groups.getAllByRole('radio')) { fireEvent.click(radio); for (const th of screen.getByRole('table').querySelectorAll('thead th')) heads.add(th.textContent) }
    expect(heads.size).toBe(14)
    expect(screen.getByRole('link', { name: '练这个动词' })).toHaveAttribute('href', '/fluency?mode=conjugation&verb=porter')
    expect(await screen.findByRole('heading', { name: '遇到过的形式' })).toBeVisible()
    expect(await screen.findByText('Je portais une lampe.')).toBeInTheDocument()
  })
  it('lists pronominal verbs with se and drills them as pronominal', async () => {
    entries = []
    render(<MemoryRouter><VerbsPage /></MemoryRouter>)
    await userEvent.setup().type(screen.getByRole('searchbox', { name: '搜索动词' }), 'dépêcher')
    const link = await screen.findByRole('link', { name: 'se dépêcher' })
    expect(link).toHaveAttribute('href', `/verbs/${encodeURIComponent('se dépêcher')}`)
    expect(screen.queryByRole('link', { name: 'dépêcher' })).not.toBeInTheDocument()
    cleanup()
    render(<MemoryRouter initialEntries={[`/verbs/${encodeURIComponent('se dépêcher')}`]}><Routes><Route path="/verbs/:inf" element={<VerbPage />} /></Routes></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'se dépêcher', level: 2 })).toBeVisible()
    fireEvent.click(within(screen.getByRole('radiogroup', { name: '时态分组' })).getByRole('radio', { name: '复合' }))
    expect(within(screen.getByRole('table')).getAllByText(/^me suis dépêché/u).length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: '练这个动词' })).toHaveAttribute('href', `/fluency?${new URLSearchParams({ mode: 'conjugation', verb: 'se dépêcher' })}`)
  })
  it('shows pending review without content and renders the content fixture with grammar links', async () => {
    const tenses = vi.spyOn(referenceApi, 'tenses').mockResolvedValue([])
    render(<MemoryRouter><TensesPage /></MemoryRouter>)
    expect(await screen.findByText('暂时没有内容')).toBeVisible()
    cleanup()
    tenses.mockResolvedValue(tenseFixture as TenseReference[])
    render(<MemoryRouter initialEntries={['/tenses/imparfait']}><Routes><Route path="/tenses/:key" element={<TensesPage />} /></Routes></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: '未完成过去时', level: 2 })).toBeVisible()
    expect(screen.getByText('Nous était au café.').tagName).toBe('DEL')
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(within(screen.getByRole('table')).getAllByRole('columnheader').map((th) => th.querySelector('[lang="fr"]')?.textContent)).toEqual(['parler', 'être', 'aller'])
    expect(screen.getByRole('link', { name: '练这个时态' })).toHaveAttribute('href', '/fluency?mode=conjugation&tense=imparfait')
    expect(screen.getByRole('link', { name: '未完成过去时的构成' })).toHaveAttribute('href', '/practice?point=imparfait-formation')
  })
  it('imports a selected synthetic CSV and displays its report', async () => {
    const imported = vi.spyOn(wordsApi, 'importFrhelper').mockResolvedValue({ added: 2, merged: 1, skipped: 1 })
    const user = userEvent.setup()
    render(<MemoryRouter><WordsPage /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: '导入词汇' }))
    const file = new File(['synthetic csv'], 'synthetic.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('synthetic csv') })
    fireEvent.change(screen.getByLabelText('生词本 CSV'), { target: { files: [file] } })
    await user.click(screen.getByRole('button', { name: '导入' }))
    await waitFor(() => expect(imported).toHaveBeenCalledOnce())
    expect(imported.mock.calls[0][0]).toBe('synthetic csv')
    expect(imported.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
    expect(imported.mock.calls[0][1]?.onProgress).toBeTypeOf('function')
    expect(await screen.findByRole('status', { name: '导入进度' })).toHaveTextContent('新增 2 个、合并 1 个、跳过 1 个')
  })
})

describe('approved tense content', () => {
  beforeEach(() => { vi.spyOn(referenceApi, 'tenses').mockResolvedValue(approvedTenses as TenseReference[]) })
  it('lists the 18 approved entries with their levels', async () => {
    render(<MemoryRouter><TensesPage /></MemoryRouter>)
    const index = screen.getByRole('navigation', { name: '时态索引' })
    await within(index).findByRole('link', { name: new RegExp(`^${approvedTenses[0].labelZh}`) })
    const visited = new Set<string>()
    expect(within(index).getAllByRole('link')).toHaveLength(18)
    expect(within(index).queryByRole('button', { name: '下一页' })).toBeNull()
    for (const link of within(index).getAllByRole('link')) {
      const entry = approvedTenses.find((item) => item.labelZh === link.getAttribute('title'))!
      expect(link).toHaveAttribute('href', `/tenses/${entry.key}`)
      expect(link.closest('li')).toHaveTextContent(entry.level)
      visited.add(entry.key)
    }
    expect(visited.size).toBe(18)
  })
  it.each(approvedTenses)('renders the approved $key explanation and its practice links', async (entry) => {
    render(<MemoryRouter initialEntries={[`/tenses/${entry.key}`]}><Routes><Route path="/tenses/:key" element={<TensesPage />} /></Routes></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: entry.labelZh, level: 2 })).toBeVisible()
    expect(screen.getByText(entry.formationZh)).toBeVisible()
    const uses = screen.getByRole('heading', { name: '用法', level: 3 }).closest('section')!
    expect(within(uses).getByText(entry.uses[0].exampleFr)).toHaveAttribute('lang', 'fr')
    expect(document.querySelectorAll('del')).toHaveLength(entry.pitfalls.length)
    expect(screen.queryAllByRole('table')).toHaveLength(entry.engineTense ? 1 : 0)
    if (entry.engineTense) expect(screen.getByRole('link', { name: '练这个时态' })).toHaveAttribute('href', `/fluency?${new URLSearchParams({ mode: 'conjugation', tense: entry.engineTense })}`)
    for (const point of entry.points) expect(document.querySelector(`a[href="/practice?point=${point}"]`)).toBeInTheDocument()
  })
})
