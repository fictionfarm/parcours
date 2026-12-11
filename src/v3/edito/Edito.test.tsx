import userEvent from '@testing-library/user-event'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useContext, useRef, type ReactNode } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listeningApi } from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { uploadedBooksApi } from '../learn/uploadedBooks'
import { ListeningCatalogue } from '../listening/ListeningCatalogue'
import { SelectionTranslate, type TranslateServices } from '../reading/SelectionTranslate'
import type { Player, PlayerState, AudioSource } from '../shell/player'
import { PlayerContext } from '../shell/playerContext'
import { parentFor } from '../shell/navigation'
import { StepProvider } from '../shell/StepProvider'
import { StepContext } from '../shell/stepContext'
import { textbookApi } from '../textbook/api'
import { ContextMenuProvider } from '../ui/ContextMenuProvider'
import { ShelfPage } from '../pages/ShelfPage'
import { EDITO_ENDPOINT, type EditoFeed } from './api'
import { EditoBookPage } from './EditoBook'
import { EditoDictationPage } from './EditoDictation'
import { SHELL_SELECTION_SKIP } from './noModel'
import type { WordRecord } from '@/learn/words.mjs'

/** The step is in the toolbar (useLearningStep), not on the page; this stands in for it. */
function StepText() { const { step } = useContext(StepContext); return step ? <p data-testid="step">{step.title} · {step.progress}</p> : null }

/* Everything here is invented: no Édito text, audio or PDF. */
const episode = (kind: 'student' | 'workbook', track: number, transcriptAvailable: boolean) => ({
  id: `edito-${kind}-${track}`, title: kind === 'student' ? `Piste inventée ${track}` : `Édito B2 · 练习册 · 音轨 0${track}`, description: '', pageUrl: `/api/library/edito/document?kind=${kind}`,
  audioUrl: `/api/listening/edito/audio?collection=${kind}&track=${track}`, sourceKind: `edito-${kind}` as const, transcriptAvailable, trackNumber: track,
  pageLabel: kind === 'student' ? `教材第 ${10 + track} 页` : '配套教材',
})
const FEED: EditoFeed = { available: true, documents: { student: true, workbook: false, practice: false }, collections: [
  { id: 'edito-student', title: 'Édito B2 · 学生用书', description: '', transcriptMode: 'official-local', episodes: [episode('student', 1, true), episode('student', 2, false)] },
  { id: 'edito-workbook', title: 'Édito B2 · 练习册', description: '', transcriptMode: 'unavailable', episodes: [episode('workbook', 3, false)] },
] }
const EMPTY: EditoFeed = { available: false, documents: { student: false, workbook: false, practice: false }, collections: [] }
const TRANSCRIPT = 'Camille ouvre la fenêtre. Le jardin est calme.'
const WHISPER = 'Paul attend le train de huit heures.'

/** A local Édito endpoint, or the read of the vocabulary kept on this Mac. */
const local = (call: { url: string; method: string }) => EDITO_ENDPOINT.test(call.url) || call.url === '/api/learn/words' && call.method === 'GET'
/** A fetch that answers the local Édito endpoints and records every URL asked for. */
function stubFetch(feed: EditoFeed | 'fail', saved: string | null = null, words: WordRecord[] = []) {
  const calls: { url: string; method: string }[] = []
  const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, method = init?.method ?? 'GET'
    calls.push({ url, method })
    if (url === '/api/listening/edito/feed') return feed === 'fail' ? reply({ error: 'down' }, 500) : reply(feed)
    if (url === '/api/listening/edito/transcript') return reply({ transcript: TRANSCRIPT, title: 'Piste inventée 1', page: 11 })
    if (url.startsWith('/api/learn/edito/transcript?')) return reply(saved ? { transcript: saved } : { transcript: null })
    if (url === '/api/learn/edito/transcribe') return reply({ transcript: WHISPER, modelId: 'demo-large' })
    // The vocabulary kept on this Mac, read to dot the transcript's words: a read, nothing sent.
    if (url === '/api/learn/words' && method === 'GET') return reply(words)
    return reply({ error: `unexpected ${url}` }, 404)
  }))
  return calls
}

function fakePlayer() {
  let state: PlayerState = { status: 'ready', time: 0, duration: 0, rate: 1 }
  const listeners = new Set<() => void>()
  const set = (patch: Partial<PlayerState>) => { state = { ...state, ...patch }; listeners.forEach((listener) => listener()) }
  const player = {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => state,
    load: vi.fn((source: AudioSource) => set({ source, status: 'ready' })),
    play: vi.fn((source: AudioSource) => { set({ source, status: 'playing' }); return Promise.resolve() }),
    toggle: vi.fn(), release: vi.fn((key: string) => { if (state.source?.key === key) set({ source: undefined }) }),
  }
  return player
}
const records: RecordsState = { recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
  recordSpeaking: vi.fn(), recordWriting: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }

function renderAt(path: string, player = fakePlayer(), extra?: ReactNode) {
  render(<PlayerContext.Provider value={player as unknown as Player}><RecordsContext.Provider value={records}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/library/textbooks" element={<ShelfPage kind="textbooks" />} />
    <Route path="/library/edito/:kind" element={<EditoBookPage />} />
    <Route path="/listening" element={<ListeningCatalogue />} />
    <Route path="/listening/edito/:kind/:track" element={<EditoDictationPage />} />
  </Routes>{extra}</MemoryRouter></RecordsContext.Provider></PlayerContext.Provider>)
  return player
}

beforeEach(() => {
  vi.spyOn(textbookApi, 'list').mockResolvedValue([])
  vi.spyOn(textbookApi, 'progress').mockResolvedValue({})
  vi.spyOn(uploadedBooksApi, 'list').mockResolvedValue([])
  vi.spyOn(listeningApi, 'catalogue').mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.getSelection()?.removeAllRanges() })

describe('Édito on the 课本 shelf', () => {
  it('shows both books when this Mac has them, opening the Édito page', async () => {
    stubFetch(FEED)
    renderAt('/library/textbooks')
    // The first book on the shelf leads it: its details sit beside the link that opens it.
    expect((await screen.findAllByRole('link', { name: /Édito B2 · 学生用书/ }))[0]).toHaveAttribute('href', '/library/edito/student')
    expect(screen.getByRole('region', { name: '正在读' })).toHaveTextContent('PDF · 2 条音轨')
    // Choosing the other cover shows it on the right, with the link that opens it.
    await userEvent.setup().click(screen.getByRole('button', { name: /Édito B2 · 练习册/ }))
    expect(within(screen.getByRole('complementary', { name: /Édito B2 · 练习册/ })).getByRole('link', { name: /Édito B2 · 练习册/ })).toHaveAttribute('href', '/library/edito/workbook')
  })
  it.each([['no Édito on this Mac', EMPTY], ['the feed failing', 'fail' as const]])('shows nothing and no error with %s', async (_, feed) => {
    const calls = stubFetch(feed)
    renderAt('/library/textbooks')
    await waitFor(() => expect(calls.some((call) => call.url === '/api/listening/edito/feed')).toBe(true))
    await screen.findByText('还没有导入课本')
    expect(screen.queryByText(/Édito/)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('the Édito book page', () => {
  it('shows the PDF and the tracks, and plays a track in the toolbar player', async () => {
    stubFetch(FEED)
    const player = renderAt('/library/edito/student')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Édito B2 · 学生用书')
    expect(await screen.findByTitle('Édito B2 · 学生用书 PDF')).toHaveAttribute('src', '/api/library/edito/document?kind=student')
    const tracks = screen.getByRole('navigation', { name: '音轨' })
    expect(within(tracks).getAllByRole('button')).toHaveLength(2)
    fireEvent.click(within(tracks).getByRole('button', { name: '播放 音轨 001 · Piste inventée 1' }))
    expect(player.play).toHaveBeenCalledWith(expect.objectContaining({ src: '/api/listening/edito/audio?collection=student&track=1', title: '音轨 001 · Piste inventée 1' }))
    expect(within(tracks).getByRole('button', { name: '正在播放 音轨 001 · Piste inventée 1' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(tracks).getByRole('link', { name: '听写 音轨 001 · Piste inventée 1' })).toHaveAttribute('href', '/listening/edito/student/1')
  })
  it('says so when the PDF is not on this Mac, and still lists the tracks', async () => {
    stubFetch(FEED)
    renderAt('/library/edito/workbook')
    expect(await screen.findByText('这台 Mac 上没有这本书的 PDF。')).toBeInTheDocument()
    expect(screen.queryByTitle(/PDF/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '播放 音轨 03' })).toBeInTheDocument()
  })
})

describe('Édito in 盲听', () => {
  it('lists both books and opens a track for dictation', async () => {
    stubFetch(FEED)
    renderAt('/listening')
    // Édito is one of the catalogue's three sources; a track is chosen in the list and started from the panel beside it.
    fireEvent.click(await screen.findByRole('radio', { name: 'Édito 听写' }))
    const index = screen.getByRole('navigation', { name: 'Édito B2' })
    fireEvent.click(await within(index).findByRole('button', { name: /学生用书/ }))
    const tracks = screen.getByRole('list', { name: '音轨列表' })
    fireEvent.click(within(tracks).getByRole('button', { name: /音轨 001/ }))
    expect(screen.getByRole('link', { name: '开始听写' })).toHaveAttribute('href', '/listening/edito/student/1')
    expect(within(tracks).getByRole('button', { name: /音轨 002/ })).toHaveTextContent('没有教材转录')
  })
  it('offers a track\'s two real actions from its context menu: hearing it in the toolbar\'s player, and its dictation', async () => {
    stubFetch(FEED)
    const player = fakePlayer()
    function Where() { return <output data-testid="where">{useLocation().pathname}</output> }
    render(<PlayerContext.Provider value={player as unknown as Player}><RecordsContext.Provider value={records}><MemoryRouter initialEntries={['/listening?edito=student']}>
      <ContextMenuProvider route="/listening" enabled><Routes>
        <Route path="/listening" element={<ListeningCatalogue />} />
        <Route path="/listening/edito/:kind/:track" element={<p>听写页</p>} />
      </Routes></ContextMenuProvider><Where />
    </MemoryRouter></RecordsContext.Provider></PlayerContext.Provider>)
    const row = await screen.findByRole('button', { name: /音轨 001/ })
    fireEvent.contextMenu(row, { clientX: 120, clientY: 80 })
    // No questions and no record for Édito: nothing about a transcript review, nothing greyed out.
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['先只听', '开始听写'])
    fireEvent.click(screen.getByRole('menuitem', { name: '先只听' }))
    expect(player.play).toHaveBeenCalledWith(expect.objectContaining({ key: expect.stringMatching(/^edito:/u) as string, subtitle: expect.stringContaining('学生用书') as string }))
    fireEvent.contextMenu(row, { clientX: 120, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: '开始听写' }))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/listening/edito/student/1'))
  })
  it('opens on 练习册 from its back link, and has no Édito group without Édito', async () => {
    stubFetch(FEED)
    renderAt('/listening?edito=workbook')
    fireEvent.click(await screen.findByRole('button', { name: /音轨 03/ }))
    expect(screen.getByRole('link', { name: '开始听写' })).toHaveAttribute('href', '/listening/edito/workbook/3')
    cleanup()
    const calls = stubFetch(EMPTY)
    renderAt('/listening')
    await waitFor(() => expect(calls.some((call) => call.url === '/api/listening/edito/feed')).toBe(true))
    expect(screen.queryByRole('heading', { name: 'Édito B2' })).not.toBeInTheDocument()
  })
})

describe('Édito dictation', () => {
  it('loads the track, then compares what was written with the book transcript word by word', async () => {
    stubFetch(FEED)
    const player = renderAt('/listening/edito/student/1')
    await waitFor(() => expect(screen.getByRole('button', { name: '对照转录' })).toBeEnabled())
    await waitFor(() => expect(player.load).toHaveBeenCalledWith(expect.objectContaining({ src: '/api/listening/edito/audio?collection=student&track=1' })))
    expect(player.load.mock.calls[0][0].playbackBudget).toBeUndefined()
    fireEvent.change(screen.getByRole('textbox', { name: '听写' }), { target: { value: 'Camille ouvre la fenetre. Le jardin calme.' } })
    fireEvent.click(screen.getByRole('button', { name: '对照转录' }))
    expect(await screen.findByText(/^对 6 \/ 8 词/u)).toHaveTextContent('对 6 / 8 词 · 写错 1 · 漏写 1')
    const diff = screen.getByLabelText('逐词对照')
    expect(within(diff).getByTitle('写错：fenetre → fenêtre')).toBeInTheDocument()
    expect(within(diff).getByTitle('漏写')).toHaveTextContent('est')
    fireEvent.click(screen.getByRole('button', { name: '重新听写' }))
    expect(screen.getByRole('textbox', { name: '听写' })).toHaveValue('')
  })
  it('names its step in the toolbar and leaves the way back to the toolbar', async () => {
    stubFetch(FEED)
    render(<PlayerContext.Provider value={fakePlayer() as unknown as Player}><RecordsContext.Provider value={records}><MemoryRouter initialEntries={['/listening/edito/student/1']}><StepProvider>
      <StepText /><Routes><Route path="/listening/edito/:kind/:track" element={<EditoDictationPage />} /></Routes>
    </StepProvider></MemoryRouter></RecordsContext.Provider></PlayerContext.Provider>)
    await waitFor(() => expect(screen.getByRole('button', { name: '对照转录' })).toBeEnabled())
    expect(screen.getByTestId('step')).toHaveTextContent('本机逐词听写 · 边听边写')
    expect(screen.queryByRole('link', { name: '返回盲听' })).not.toBeInTheDocument()
    expect(parentFor('/listening/edito/student/1')).toEqual({ to: '/listening?edito=student', label: '盲听' })
    fireEvent.click(screen.getByRole('button', { name: '对照转录' }))
    await waitFor(() => expect(screen.getByTestId('step')).toHaveTextContent('本机逐词听写 · 对照转录'))
  })
  it('shows the plain transcript after retelling aloud (nothing written)', async () => {
    stubFetch(FEED)
    renderAt('/listening/edito/student/1')
    fireEvent.click(await screen.findByRole('button', { name: '对照转录' }))
    expect(await screen.findByText('Camille ouvre la fenêtre. Le jardin est calme.')).toBeInTheDocument()
    expect(screen.queryByLabelText('逐词对照')).not.toBeInTheDocument()
  })
  it('练习册: offers local Whisper when there is no transcript yet, then compares with it', async () => {
    const calls = stubFetch(FEED)
    renderAt('/listening/edito/workbook/3')
    fireEvent.change(await screen.findByRole('textbox', { name: '听写' }), { target: { value: 'Paul attend le train de huit heures.' } })
    fireEvent.click(screen.getByRole('button', { name: '对照转录' }))
    fireEvent.click(await screen.findByRole('button', { name: '用本机转写' }))
    expect(await screen.findByText(/^对 7 \/ 7 词/u)).toHaveTextContent('本机转写')
    expect(calls.find((call) => call.url === '/api/learn/edito/transcribe')?.method).toBe('POST')
  })
  it('练习册: uses a transcript kept in this profile without transcribing again', async () => {
    const calls = stubFetch(FEED, WHISPER)
    renderAt('/listening/edito/workbook/3')
    fireEvent.click(await screen.findByRole('button', { name: '对照转录' }))
    expect(await screen.findByText(WHISPER)).toBeInTheDocument()
    expect(calls.some((call) => call.url === '/api/learn/edito/transcribe')).toBe(false)
  })
})

describe('Édito pages offer no AI tools', () => {
  const rangeRect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1040, 700))
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(300, 150, 50, 25) })
  })
  afterEach(() => {
    if (rangeRect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', rangeRect)
    else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  })
  /** The app shell's own selection tools around the page, with the shell's skip rule (App.tsx). */
  function Shell({ path, services }: { path: string; services: TranslateServices }) {
    const main = useRef<HTMLElement>(null)
    return <PlayerContext.Provider value={fakePlayer() as unknown as Player}><RecordsContext.Provider value={records}><MemoryRouter initialEntries={[path]}>
      <main ref={main}>
        <p lang="fr">Une consigne inventée hors Édito.</p>
        <Routes>
          <Route path="/library/edito/:kind" element={<EditoBookPage />} />
          <Route path="/listening/edito/:kind/:track" element={<EditoDictationPage />} />
        </Routes>
      </main>
      <SelectionTranslate root={main} services={services} skip={SHELL_SELECTION_SKIP} />
    </MemoryRouter></RecordsContext.Provider></PlayerContext.Provider>
  }
  const select = (element: Element, from: number, to: number) => {
    const range = document.createRange()
    range.setStart(element.firstChild!, from); range.setEnd(element.firstChild!, to)
    window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range)
    fireEvent.pointerUp(element); fireEvent.keyUp(element, { key: 'Shift' })
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

  it('selecting transcript text on the dictation page shows no translate tools and sends nothing', async () => {
    const calls = stubFetch(FEED)
    const services = { translate: vi.fn<TranslateServices['translate']>(), speak: vi.fn<TranslateServices['speak']>() }
    render(<Shell path="/listening/edito/student/1" services={services} />)
    fireEvent.change(await screen.findByRole('textbox', { name: '听写' }), { target: { value: 'Camille ouvre' } })
    fireEvent.click(screen.getByRole('button', { name: '对照转录' }))
    fireEvent.click(await screen.findByText('原文'))
    const paragraph = screen.getByText(TRANSCRIPT)
    select(paragraph, 8, 13)
    await settle()
    expect(screen.queryByRole('toolbar', { name: '划词工具' })).not.toBeInTheDocument()
    select(screen.getByLabelText('逐词对照').querySelector('.is-equal')!, 0, 4)
    await settle()
    expect(screen.queryByRole('toolbar', { name: '划词工具' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // The same tools still work outside the Édito page, so the check above is not vacuous.
    select(screen.getByText('Une consigne inventée hors Édito.'), 4, 12)
    expect(await screen.findByRole('toolbar', { name: '划词工具' })).toBeInTheDocument()
    expect(services.translate).not.toHaveBeenCalled()
    expect(services.speak).not.toHaveBeenCalled()
    // Every request the Édito page made is a local Édito endpoint: no translate, explain, lookups, AI.
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.filter((call) => !local(call))).toEqual([])
    expect(calls.some((call) => /translate|explain|lookups|\/api\/ai\/|questions|retell|correct/u.test(call.url))).toBe(false)
  })

  it('dots the transcript’s kept words with a local card: read aloud here, no translation in context', async () => {
    const kept: WordRecord = { id: 'w-fenetre', kind: 'word', lemma: 'fenêtre', partOfSpeech: '名词', gender: 'f', meaningZh: '窗户', ipa: '', starred: false,
      createdAt: '2026-01-01', updatedAt: '2026-01-01', forms: [] }
    const calls = stubFetch(FEED, null, [kept])
    const services = { translate: vi.fn<TranslateServices['translate']>(), speak: vi.fn<TranslateServices['speak']>() }
    render(<Shell path="/listening/edito/student/1" services={services} />)
    fireEvent.click(await screen.findByRole('button', { name: '对照转录' }))
    const word = await screen.findByRole('button', { name: 'fenêtre' })
    expect(word).toHaveClass('v8-kept')
    fireEvent.click(word)
    const card = within(await screen.findByRole('dialog', { name: 'fenêtre 的释义' }))
    expect(card.getByText('窗户')).toBeVisible()
    expect(card.getByRole('button', { name: /朗读/u })).toBeInTheDocument()
    expect(card.queryByRole('button', { name: /AI/u })).not.toBeInTheDocument()
    expect(services.translate).not.toHaveBeenCalled()
    expect(calls.filter((call) => !local(call))).toEqual([])
  })

  it('the book page makes only local Édito requests and its track list takes no selection tools', async () => {
    const calls = stubFetch(FEED)
    const services = { translate: vi.fn<TranslateServices['translate']>(), speak: vi.fn<TranslateServices['speak']>() }
    render(<Shell path="/library/edito/student" services={services} />)
    const label = (await screen.findByRole('button', { name: '播放 音轨 001 · Piste inventée 1' })).querySelector('span')!
    select(label, 0, 5)
    await settle()
    expect(screen.queryByRole('toolbar', { name: '划词工具' })).not.toBeInTheDocument()
    expect(calls.filter((call) => !local(call))).toEqual([])
    expect(services.translate).not.toHaveBeenCalled()
  })
})
