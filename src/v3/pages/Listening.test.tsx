import { fixtureBooks } from '../../learn/mainlineFixture'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { learnApi, mainlineApi, acfleApi, booksApi, listeningApi, speakingApi } from '../api'
import type { BlindListening, ListeningQuestion } from '../learn/listening'
import type { LearnRecords, ListeningInput } from '../learn/types'

import { startSpeechRecorder } from '../speaking/recorder'
vi.mock('../speaking/recorder', () => ({ startSpeechRecorder: vi.fn() }))

const material: BlindListening = {
  source: { id: 'rfi-mots-actualite', name: 'Les mots de l’actualité', minutes: 3 },
  episode: { id: 'episode-1', title: 'Titre caché avant le résultat', publishedAt: '2026-10-22', duration: '03:00', audioUrl: 'https://audio.example/test.wav', pageUrl: 'https://francaisfacile.rfi.fr/fr/test' },
}
const transcript = 'Les habitants préparent une fête. Elle commence samedi. Elle est gratuite. On y trouve des films. Tout le monde est invité.'
const evidence = ['Les habitants préparent une fête.', 'Elle commence samedi.', 'Elle est gratuite.', 'On y trouve des films.', 'Tout le monde est invité.']
const gapAnswers = ['samedi', 'gratuite', 'films', 'invité']
const questions: ListeningQuestion[] = [{ kind: 'gist', question: 'Que préparent les habitants ?', options: ['Un voyage', 'Une fête', 'Un repas'], answer: 1, evidence: evidence[0], explanationZh: '原文说明居民准备庆典。' },
  ...gapAnswers.map((answer, index) => ({ kind: 'gap' as const, sentence: evidence[index + 1].replace(answer, '___'), answer, evidence: evidence[index + 1], explanationZh: `第 ${index + 2} 题的词义。` }))]
let records: LearnRecords
const player = () => document.querySelector('audio')!
const ready = () => {
  Object.defineProperty(player(), 'duration', { configurable: true, value: 180 })
  fireEvent.loadedMetadata(player())
}

beforeEach(() => {
  records = { directory: '/tmp/listening-test', settings: { dailyMinutes: 35, reasoningEffort: 'medium' }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
  vi.spyOn(acfleApi, 'exercises').mockResolvedValue([])
  vi.spyOn(booksApi, 'exercises').mockResolvedValue([])
  HTMLElement.prototype.scrollTo = vi.fn()
  HTMLElement.prototype.scrollIntoView = vi.fn()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing')); return Promise.resolve() })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('pause')) })
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'error', { configurable: true, value: null })
    this.dispatchEvent(new Event('loadstart')); this.dispatchEvent(new Event('loadedmetadata'))
  })
  vi.spyOn(learnApi, 'records').mockImplementation(() => Promise.resolve(structuredClone(records)))
  vi.spyOn(learnApi, 'addListening').mockImplementation((input: ListeningInput) => {
    const saved = { ...input, at: new Date().toISOString() }
    records.listening.push(saved)
    return Promise.resolve(saved)
  })
  vi.spyOn(listeningApi, 'next').mockResolvedValue(material)
  vi.spyOn(listeningApi, 'preview').mockRejectedValue(new Error('offline'))
  vi.spyOn(listeningApi, 'catalogue').mockResolvedValue([])
  vi.spyOn(listeningApi, 'questionOptions').mockResolvedValue({ estimatedSeconds: 120 })
  vi.spyOn(listeningApi, 'questions').mockResolvedValue({ questions, filtered: true })
  vi.spyOn(listeningApi, 'transcript').mockResolvedValue({ transcript })
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.location.hash = '' })

async function open(path = '/listening?mode=today') {
  window.location.hash = path
  render(<StrictMode><App /></StrictMode>)
  if (path.startsWith('/listening')) fireEvent.click(await screen.findByRole('button', { name: '出一组新题' }))
  await screen.findByRole('heading', { name: path.startsWith('/listening') ? '第一遍' : /^今天/ })
  if (path.startsWith('/listening')) await screen.findByRole('button', { name: '播放第一遍' })
  return userEvent.setup()
}
async function firstListen(user: ReturnType<typeof userEvent.setup>) {
  ready()
  await user.click(screen.getByRole('button', { name: '播放第一遍' }))
  fireEvent.ended(player())
  expect(screen.getByRole('button', { name: '听完了，开始复述' })).toHaveFocus()
  await user.keyboard('{Enter}')
  await user.click(screen.getByRole('button', { name: '跳过复述' }))
}
async function answerAll(user: ReturnType<typeof userEvent.setup>, values = gapAnswers) {
  expect(await screen.findByRole('button', { name: 'Un voyage' })).toHaveFocus()
  await user.keyboard('2{Enter}')
  for (const [index, answer] of values.entries()) {
    expect(screen.getByRole('textbox', { name: `第 ${index + 2} 题填空` })).toHaveFocus()
    await user.keyboard(`${answer}{Enter}`)
    expect(screen.queryByText(/字母对了/)).not.toBeInTheDocument()
    expect(document.querySelector('.listening3-results')).toBeNull()
  }
  expect(screen.getByRole('heading', { name: '第二遍' })).toHaveFocus()
}

describe('blind listening heading', () => {
  it.each([
    ['/listening?mode=practice&source=rfi-journal-facile', true],
    ['/listening?mode=today', false],
  ])('%s keeps the 盲听 heading for screen readers only when the sidebar already names the page', async (path, hidden) => {
    window.location.hash = path
    render(<StrictMode><App /></StrictMode>)
    await screen.findByRole('button', { name: '出一组新题' })
    const heading = screen.getByRole('heading', { level: 1, name: '盲听' })
    if (hidden) expect(heading).toHaveClass('sr-only')
    else expect(heading).not.toHaveClass('sr-only')
  })
})

describe('blind listening toolbar', () => {
  it.each([
    ['/listening?mode=practice&source=rfi-journal-facile', /^第 1 遍$/u],
    ['/listening?mode=today', /^盲听 · 第 1 遍$/u],
  ])('%s names 盲听 in the toolbar only when the sidebar does not already select it', async (path, text) => {
    await open(path)
    const toolbar = screen.getByRole('banner', { name: '学习工具栏' })
    expect(toolbar.querySelector('.step-progress')?.textContent).toMatch(text)
  })
})

describe('blind listening v2 flow (DOM simulation)', () => {
  it.each([
    ['/listening?mode=today', 'B1', 3],
    ['/listening?mode=today&textbook=latelier-a1&media=audio-0', 'B2', 2],
  ] as const)('restores retell drafts and enforces the original playback budget after leaving %s', async (path, level, limit) => {
    vi.mocked(listeningApi.next).mockResolvedValue({ ...material, level })
    vi.spyOn(listeningApi, 'material').mockResolvedValue({ ...material, textbook: 'latelier-a1', media: 'audio-0', level })
    let resolve!: (value: { questions: ListeningQuestion[]; filtered: boolean }) => void
    vi.mocked(listeningApi.questions).mockReturnValue(new Promise((done) => { resolve = done }))
    const user = await open(path)
    const progress = vi.mocked(listeningApi.questions).mock.calls[0][3]!
    act(() => progress({ stage: 'drafting', startedAt: Date.now() - 65_000 }))
    ready()
    for (let i = 0; i < limit; i++) {
      await user.click(screen.getByRole('button', { name: i ? '再播放一次' : '播放第一遍' }))
      fireEvent.ended(player())
    }
    await user.click(screen.getByRole('button', { name: '听完了，开始复述' }))
    await user.click(screen.getByRole('button', { name: '直接输入复述' }))
    await user.keyboard('Mon brouillon inventé.')
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '书架' }))
    await screen.findByRole('heading', { name: /^课本$/ })
    act(() => { window.location.hash = path })
    await screen.findByRole('heading', { name: /^复述$/ })
    expect(screen.getByRole('textbox', { name: '复述文字' })).toHaveValue('Mon brouillon inventé.')
    expect(screen.getByTestId('listening-play-count')).toHaveTextContent(`已播放 ${limit} 遍`)
    // The toolbar player takes its label from an effect of the page that just came back; wait for it.
    expect(await screen.findByRole('button', { name: '播放第一遍' })).toBeDisabled()
    expect(Number(screen.getByRole('timer', { name: '出题已等待时间' }).textContent.match(/\d+/u)![0])).toBeGreaterThanOrEqual(65)
    expect(listeningApi.questions).toHaveBeenCalledOnce()
    await act(async () => { resolve({ questions, filtered: true }); await Promise.resolve() })
    await user.click(screen.getByRole('button', { name: '提交复述，开始答题' }))
    await user.keyboard('2{Enter}')
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '书架' }))
    act(() => { window.location.hash = path })
    expect(await screen.findByRole('textbox', { name: '第 2 题填空' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: /^复述$/ })).toBeNull()
    expect(listeningApi.questions).toHaveBeenCalledOnce()
  })
  it('remembers a job failure received off-page and only retries on the retry button', async () => {
    let reject!: (reason: Error) => void
    vi.mocked(listeningApi.questions).mockReturnValue(new Promise((_done, fail) => { reject = fail }))
    const user = await open('/listening?mode=practice')
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '书架' }))
    await act(async () => { reject(new Error('自编后台失败。')); await Promise.resolve() })
    act(() => { window.location.hash = '/listening?mode=practice' })
    expect((await screen.findByText(/自编后台失败/)).closest('[role="alert"]')).not.toBeNull()
    expect(listeningApi.questions).toHaveBeenCalledOnce()
    vi.mocked(listeningApi.questions).mockResolvedValue({ questions, filtered: true })
    await user.click(screen.getByRole('button', { name: '重试出题' }))
    await vi.waitFor(() => expect(listeningApi.questions).toHaveBeenCalledTimes(2))
  })
  it('plays while waiting, shows live progress/time, and keeps a slow job alive when choosing listen-only', async () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    let resolve!: (value: { questions: ListeningQuestion[]; filtered: boolean; level?: 'B1' }) => void
    vi.mocked(listeningApi.questions).mockReturnValue(new Promise((done) => { resolve = done }))
    const user = await open()
    const [, , signal, progress] = vi.mocked(listeningApi.questions).mock.calls[0]
    act(() => progress?.({ stage: 'drafting', reasoningEffort: 'high' }))
    expect(screen.getByText(/起草题目.*预计约 3 分钟/)).toBeVisible()
    expect(screen.getByRole('timer')).toHaveTextContent('已等待 0 秒')
    ready()
    await user.click(screen.getByRole('button', { name: '播放第一遍' }))
    player().currentTime = 23
    expect(screen.getByTestId('listening-play-count')).toHaveTextContent('已播放 1 遍')
    act(() => progress?.({ stage: 'filtering', reasoningEffort: 'high' }))
    now = 361_000
    await screen.findByText(/比平常慢/, {}, { timeout: 2000 })
    expect(screen.getByRole('timer')).toHaveTextContent('已等待 361 秒')
    await user.click(screen.getByRole('button', { name: '先只听' }))
    expect(signal?.aborted).toBe(false)
    expect(screen.getByRole('heading', { name: '只听音频' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: '对原文出题' })).not.toBeInTheDocument()
    expect(player().currentTime).toBe(23)
    expect(screen.getByTestId('listening-play-count')).toHaveTextContent('播放不限次数')
    await act(async () => { resolve({ questions, filtered: true, level: 'B1' }); await Promise.resolve() })
    expect(screen.queryByRole('timer')).toBeNull()
    expect(screen.queryByRole('button', { name: '听完了，开始复述' })).toBeNull()
    expect(learnApi.addListening).not.toHaveBeenCalled()
    for (let i = 0; i < 4; i++) {
      fireEvent.ended(player())
      await user.click(screen.getByRole('button', { name: '再播放一次' }))
    }
    expect(screen.getByTestId('listening-play-count')).toHaveTextContent('已播放 5 遍')
    expect(listeningApi.questions).toHaveBeenCalledOnce()
  })
  it('opens a listen-only track without requesting questions and records 80% playback via the shared player', async () => {
    const sourceRef = { kind: 'textbook' as const, id: 'latelier-a1', media: 'short', unit: '0', label: '自编教材' }
    vi.spyOn(listeningApi, 'material').mockResolvedValue({ ...material, textbook: sourceRef.id, media: 'short', sourceRef, listenOnly: true, level: 'B1' })
    const add = vi.spyOn(mainlineApi, 'add').mockImplementation((event) => Promise.resolve(event))
    window.location.hash = '/listening?textbook=latelier-a1&media=short'
    render(<StrictMode><App /></StrictMode>)
    expect(await screen.findByRole('heading', { name: '只听音频' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '听完了，开始复述' })).not.toBeInTheDocument()
    expect(screen.getByTestId('listening-play-count')).toHaveTextContent('播放不限次数')
    const user = userEvent.setup()
    ready()
    await user.click(screen.getByRole('button', { name: '播放音频' }))
    let played = 140
    Object.defineProperty(player(), 'played', { configurable: true, value: { length: 1, start: () => 0, end: () => played } })
    fireEvent.timeUpdate(player())
    expect(add).not.toHaveBeenCalled()
    played = 144
    fireEvent.timeUpdate(player())
    await vi.waitFor(() => expect(add).toHaveBeenCalledWith(expect.objectContaining({ type: 'listened', sourceRef, played: 144, duration: 180 })))
    fireEvent.ended(player())
    expect(listeningApi.questions).not.toHaveBeenCalled()
    expect(learnApi.addListening).not.toHaveBeenCalled()
    expect(add).toHaveBeenCalledOnce()
  })
  it('switches to listen-only after a short ASR response without retrying questions', async () => {
    vi.spyOn(listeningApi, 'material').mockResolvedValue({ ...material, textbook: 'latelier-a1', media: 'unknown', level: 'B1' })
    vi.mocked(listeningApi.questions).mockResolvedValue({ questions: [], filtered: false, listenOnly: true })
    window.location.hash = '/listening?textbook=latelier-a1&media=unknown'
    render(<StrictMode><App /></StrictMode>)
    fireEvent.click(await screen.findByRole('button', { name: '出一组新题' }))
    expect(await screen.findByRole('heading', { name: '只听音频' })).toBeVisible()
    expect(screen.getByText(/这段音频太短，不出题/)).toBeVisible()
    expect(screen.queryByRole('button', { name: '重试出题' })).not.toBeInTheDocument()
    expect(listeningApi.questions).toHaveBeenCalledOnce()
    expect(learnApi.addListening).not.toHaveBeenCalled()
  })
  it('with Codex saved from before, asks for a new choice in 设置 instead of drafting questions, and still offers listen-only', async () => {
    records.settings.generationService = 'codex'
    const user = await open()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('以前选的 Codex 不再提供。在「设置 › AI 服务」里重选一个服务后，可以出题。')
    expect(within(alert).getByRole('link', { name: '设置 › AI 服务' })).toHaveAttribute('href', '#/settings')
    expect(within(alert).queryByRole('button', { name: '重试出题' })).not.toBeInTheDocument()
    await user.click(within(alert).getByRole('button', { name: '先只听' }))
    expect(screen.getByRole('heading', { name: '只听音频' })).toBeVisible()
    expect(listeningApi.questions).not.toHaveBeenCalled()
  })
  it('offers listen-only after insufficient questions, preserving current playback and removing the limit', async () => {
    vi.mocked(listeningApi.questions).mockRejectedValue(new Error('合格题目不足：听写 2/3 空。可以先只听。'))
    const user = await open()
    ready()
    await user.click(screen.getByRole('button', { name: '播放第一遍' }))
    const audio = player()
    audio.currentTime = 42
    await user.click(screen.getByRole('button', { name: '先只听' }))
    expect(screen.getByRole('heading', { name: '只听音频' })).toHaveFocus()
    expect(player()).toBe(audio)
    expect(audio.currentTime).toBe(42)
    expect(screen.getByText('正在播放')).toBeVisible()
    expect(screen.getByTestId('listening-play-count')).toHaveTextContent('播放不限次数')
    expect(listeningApi.questions).toHaveBeenCalledOnce()
    expect(learnApi.addListening).not.toHaveBeenCalled()
  })
  it('opens textbook material, keeps its transcript hidden until submission, saves source/unit/metrics, and allows result playback', async () => {
    vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue(fixtureBooks())
    const sourceRef = { kind: 'textbook' as const, id: 'latelier-a1', media: 'audio-0', unit: '0', page: 2, label: 'Livre inventé A1' }
    const textbook = { ...material, source: { id: sourceRef.id, name: sourceRef.label, minutes: 0 }, textbook: sourceRef.id, media: 'audio-0', sourceRef }
    vi.spyOn(listeningApi, 'material').mockResolvedValue(textbook)
    vi.mocked(listeningApi.questions).mockResolvedValue({ questions, filtered: true, level: 'A1', transcript: { text: transcript, accuracy: 'ocr-verified' }, transcriptVersion: 'authored-v1' })
    const user = await open('/listening?textbook=latelier-a1&media=audio-0&mode=today')
    expect(listeningApi.next).not.toHaveBeenCalled()
    expect(screen.queryByRole('article', { name: '听力原文' })).not.toBeInTheDocument()
    await firstListen(user)
    await user.keyboard('2{Enter}')
    for (const answer of gapAnswers) await user.keyboard(`${answer}{Enter}`)
    await user.click(screen.getByRole('button', { name: '交卷，查看结果与原文' }))
    expect(await screen.findByRole('article', { name: '听力原文' })).toHaveTextContent(evidence[0])
    expect(screen.queryByRole('button', { name: '对原文出题' })).not.toBeInTheDocument()
    expect(listeningApi.transcript).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(records.listening).toHaveLength(1))
    expect(records.listening[0]).toMatchObject({ sourceRef, unitRef: { id: 'latelier-a1', unit: '0' }, gaps: 4, gapsCorrect: 4, playCount: 1, level: 'A1', transcriptVersion: 'authored-v1' })
    await user.click(screen.getByRole('button', { name: '再听一遍' }))
    fireEvent.ended(player())
    expect(screen.getByTestId('listening-play-count')).toHaveTextContent('已播放 1 遍 · 交卷后可无限重听')
    expect(learnApi.addListening).toHaveBeenCalledOnce()
  })
  it('from the catalogue, a textbook result goes on to the unit\'s next asking track by default, with the catalogue as the second choice', async () => {
    vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue(fixtureBooks())
    const sourceRef = { kind: 'textbook' as const, id: 'latelier-a1', media: 'audio-0', unit: '0', page: 2, label: 'Livre inventé A1' }
    const textbook = { ...material, source: { id: sourceRef.id, name: sourceRef.label, minutes: 0 }, textbook: sourceRef.id, media: 'audio-0', sourceRef }
    vi.spyOn(listeningApi, 'material').mockResolvedValue(textbook)
    vi.mocked(listeningApi.catalogue).mockResolvedValue([{ id: 'latelier-a1', title: 'Livre inventé A1', units: [{ unit: '0', title: 'Unité inventée',
      tracks: [textbook, { ...textbook, media: 'short', listenOnly: true }, { ...textbook, media: 'audio-2' }] }] }])
    vi.mocked(listeningApi.questions).mockResolvedValue({ questions, filtered: true, level: 'A1', transcript: { text: transcript, accuracy: 'ocr-verified' }, transcriptVersion: 'authored-v1' })
    const user = await open('/listening?textbook=latelier-a1&media=audio-0')
    await firstListen(user)
    await user.keyboard('2{Enter}')
    for (const answer of gapAnswers) await user.keyboard(`${answer}{Enter}`)
    await user.click(screen.getByRole('button', { name: '交卷，查看结果与原文' }))
    await vi.waitFor(() => expect(records.listening).toHaveLength(1))
    // The track that only plays is passed over; the one after it is next.
    const next = await screen.findByRole('button', { name: '下一条音轨' })
    expect(next).toHaveClass('primary')
    expect(screen.getByRole('button', { name: '完成，回盲听目录' })).not.toHaveClass('primary')
    vi.mocked(listeningApi.material).mockClear()
    await user.click(next)
    await vi.waitFor(() => expect(window.location.hash).toBe('#/listening?textbook=latelier-a1&media=audio-2&questions=auto'))
    await vi.waitFor(() => expect(listeningApi.material).toHaveBeenCalledWith('latelier-a1', 'audio-2', expect.any(AbortSignal)))
    expect(learnApi.addListening).toHaveBeenCalledOnce()
  })
  it('lists books/units and last scores, opens the mainline unit, and does not generate or fetch RFI merely by browsing', async () => {
    vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue(fixtureBooks())
    const track = { ...material, textbook: 'latelier-a1', media: 'audio-0', dictation: true, lastResult: { at: '2026-10-29', correct: 4, total: 5 } }
    vi.mocked(listeningApi.catalogue).mockResolvedValue([{ id: 'latelier-a1', title: 'Livre inventé A1', units: [{ unit: '0', title: 'Unité inventée', tracks: [track, { ...track, media: 'short', listenOnly: true }] }] }])
    window.location.hash = '/listening'
    render(<StrictMode><App /></StrictMode>)
    const unit = await screen.findByRole('button', { name: /^Unité inventée/ })
    expect(unit).toHaveAttribute('aria-pressed', 'true')
    const tracks = screen.getByRole('region', { name: '单元音轨' })
    // Selection and the ready state share the screen: the track is chosen in the list, started from the drawer.
    const [first, second] = within(tracks).getAllByRole('button', { name: new RegExp(`^${material.episode.title}`) })
    expect(first).toHaveTextContent('大意 + 听写')
    expect(first).toHaveTextContent('上次 4 / 5')
    expect(second).toHaveTextContent('只听')
    const user = userEvent.setup()
    await user.click(first)
    const ready = screen.getByRole('complementary', { name: '就绪' })
    await vi.waitFor(() => expect(within(ready).getByRole('link', { name: '开始盲听' })).toHaveAttribute('href', '#/listening?textbook=latelier-a1&media=audio-0&questions=new'))
    expect(within(ready).getByRole('link', { name: '先只听' })).toHaveAttribute('href', '#/listening?textbook=latelier-a1&media=audio-0&listen=1')
    await user.click(screen.getByRole('radio', { name: 'RFI 电台' }))
    expect(within(screen.getByRole('navigation', { name: 'RFI 节目' })).getByRole('button', { name: '每日盲听' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: '每日盲听' })).toBeVisible()
    expect(within(ready).getByRole('link', { name: '开始每日盲听' })).toHaveAttribute('href', '#/listening?mode=practice&questions=auto')
    await user.click(screen.getByRole('button', { name: 'Journal en français facile' }))
    expect(screen.getByRole('region', { name: 'Journal en français facile' })).toBeVisible()
    expect(within(ready).getByRole('link', { name: '开始Journal en français facile' }))
      .toHaveAttribute('href', '#/listening?mode=practice&source=rfi-journal-facile&questions=auto')
    await user.click(screen.getByRole('radio', { name: '课本音轨' }))
    expect(screen.getByRole('region', { name: '单元音轨' })).toBeVisible()
    expect(listeningApi.questions).not.toHaveBeenCalled()
    expect(listeningApi.next).not.toHaveBeenCalled()
  })

  it('offers what the drawer offers from the next episode\'s context menu, with no transcript review before a first round', async () => {
    vi.mocked(listeningApi.catalogue).mockResolvedValue([])
    window.location.hash = '/listening?group=rfi'
    render(<StrictMode><App /></StrictMode>)
    fireEvent.contextMenu(await screen.findByRole('button', { name: /^下一期/u }), { clientX: 120, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['开始盲听', '先只听（不答题）'])
    fireEvent.click(screen.getByRole('menuitem', { name: '先只听（不答题）' }))
    await vi.waitFor(() => expect(window.location.hash).toBe('#/listening?mode=practice&listen=1'))
  })

  it('opens on the RFI programmes when a material prompt returns there', async () => {
    vi.mocked(listeningApi.catalogue).mockResolvedValue([])
    window.location.hash = '/listening?group=rfi'
    render(<StrictMode><App /></StrictMode>)
    expect(await screen.findByRole('button', { name: '每日盲听' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: '每日盲听' })).toBeVisible()
    expect(listeningApi.next).not.toHaveBeenCalled()
  })
  it('exposes the listening entrance on practice without selecting or saving a mainline task', async () => {
    vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue(fixtureBooks())
    const start = vi.spyOn(mainlineApi, 'start')
    const sync = vi.spyOn(mainlineApi, 'sync')
    window.location.hash = '/practice'
    render(<StrictMode><App /></StrictMode>)
    // 盲听 is a place of its own in the sidebar; passing by 练习 starts nothing.
    const navigation = within(await screen.findByRole('navigation', { name: '主导航' }))
    expect(navigation.getByRole('link', { name: '盲听' })).toHaveAttribute('href', '#/listening')
    expect(screen.queryByRole('region', { name: '学习任务' })).not.toBeInTheDocument()
    expect(listeningApi.next).not.toHaveBeenCalled()
    expect(listeningApi.questions).not.toHaveBeenCalled()
    expect(learnApi.addListening).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(sync).not.toHaveBeenCalled()
  })
  it('prepares once on entry, focuses options and gap inputs, replays without a false error, labels evidence and saves gap counts', async () => {
    const user = await open()
    expect(listeningApi.questions).toHaveBeenCalledOnce()
    expect(listeningApi.questions).toHaveBeenCalledWith(material, 'medium', expect.any(AbortSignal), expect.any(Function), true)
    expect(listeningApi.transcript).not.toHaveBeenCalled()
    expect(screen.queryByText(material.episode.title)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '对原文出题' })).not.toBeInTheDocument()
    expect(screen.queryByText(transcript)).not.toBeInTheDocument()
    expect(screen.getByText('正在加载音频…')).toBeVisible()
    await user.click(screen.getByRole('button', { name: /^音频控制 ·/ }))
    expect(screen.getByRole('slider', { name: '播放进度' })).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(player()).not.toHaveAttribute('controls')
    expect(player()).not.toBeVisible()
    const firstPlayer = player()
    await firstListen(user)
    expect(screen.getByRole('button', { name: 'Un voyage' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('先选一个答案')
    await answerAll(user)
    expect(screen.queryByRole('button', { name: '对原文出题' })).not.toBeInTheDocument()
    expect(player()).toBe(firstPlayer)
    expect(player().currentTime).toBe(0)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(listeningApi.transcript).not.toHaveBeenCalled()
    ready()
    for (let i = 0; i < 40 && document.activeElement !== screen.getByRole('button', { name: '再听一遍' }); i++) await user.tab()
    expect(screen.getByRole('button', { name: '再听一遍' })).toHaveFocus()
    await user.keyboard('{Enter}')
    fireEvent.ended(player())
    expect(screen.getByRole('button', { name: '再播放一次' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '查看结果与原文' })).toHaveFocus()
    await user.keyboard('{Enter}')
    await screen.findByRole('article', { name: '官方文稿正文' })
    expect(screen.getByRole('button', { name: '对原文出题' })).toBeVisible()
    expect(screen.getByText('5 题，答对 5 题。')).toBeInTheDocument()
    expect([...document.querySelectorAll('.listening3-transcript mark')].map((node) => node.textContent)).toEqual(evidence)
    expect([...document.querySelectorAll('.listening3-evidence-number')].map((node) => node.textContent)).toEqual(['1', '2', '3', '4', '5'])
    expect([...document.querySelectorAll('.listening3-results mark')].map((node) => node.textContent)).toEqual(gapAnswers)
    await user.click(screen.getByRole('button', { name: '完成，回到今天' }))
    expect(await screen.findByRole('heading', { name: /^今天$/ })).toBeInTheDocument()
    expect(records.listening).toMatchObject([{ kind: 'blind', sourceId: material.source.id, episodeId: material.episode.id, correct: 5, total: 5, gaps: 4, gapsCorrect: 4, replayed: true }])
    expect(records.listening[0].seconds).toBeGreaterThan(0)
    expect(learnApi.addListening).toHaveBeenCalledOnce()
  })
  it('focuses the first option when slow preparation finishes after listening, and can immediately confirm by keyboard', async () => {
    let resolve!: (value: { questions: ListeningQuestion[]; filtered: boolean }) => void
    vi.mocked(listeningApi.questions).mockReturnValue(new Promise((done) => { resolve = done }))
    const user = await open()
    expect(screen.getByText(/预计约 2 分钟/)).toBeVisible()
    await firstListen(user)
    expect(screen.getByText(/预计约 2 分钟/)).toBeVisible()
    await act(async () => { resolve({ questions, filtered: true }); await Promise.resolve() })
    expect(screen.getByRole('button', { name: 'Un voyage' })).toHaveFocus()
    await user.keyboard('2{Enter}')
    expect(screen.getByRole('textbox', { name: '第 2 题填空' })).toHaveFocus()
  })
  it('retries preparation errors on demand and keeps observing on leaving', async () => {
    vi.mocked(listeningApi.questions).mockRejectedValueOnce(new Error('题目不足，请重试。'))
    const user = await open()
    expect(await screen.findByRole('alert')).toHaveTextContent('题目不足')
    vi.mocked(listeningApi.questions).mockReturnValueOnce(new Promise(() => undefined))
    await user.click(screen.getByRole('button', { name: '重试出题' }))
    const signal = vi.mocked(listeningApi.questions).mock.calls[1][2]!
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '练习' }))
    expect(signal.aborted).toBe(false)
    expect(learnApi.addListening).not.toHaveBeenCalled()
  })
  it('keeps accents-only mistakes wrong, shows the hint only in results, and retries the same failed save', async () => {
    vi.mocked(learnApi.addListening).mockRejectedValueOnce(new Error('磁盘暂时不可写。'))
    const user = await open('/listening?mode=practice')
    await firstListen(user)
    await answerAll(user, [' SAMEDI ', 'gratuite', 'films', 'invite'])
    await user.click(screen.getByRole('button', { name: '跳过，查看结果' }))
    expect(screen.getByText('5 题，答对 4 题。')).toBeInTheDocument()
    expect(screen.getByText('第 5 题 · 字母对了，重音或撇号不对')).toBeInTheDocument()
    // Submission saves immediately; the result page retains the same failed input for retry.
    expect(screen.getByRole('alert')).toHaveTextContent('磁盘暂时不可写')
    const first = vi.mocked(learnApi.addListening).mock.calls[0][0]
    expect(first).toMatchObject({ replayed: false, gaps: 4, gapsCorrect: 3, total: 5, correct: 4 })
    await user.click(screen.getByRole('button', { name: '重试保存听力记录' }))
    expect(vi.mocked(learnApi.addListening).mock.calls[1][0]).toEqual(first)
    expect(first.clientId).toEqual(expect.any(String))
    // A round opened from the catalogue goes back to the catalogue, on the source it came from.
    expect(await screen.findByRole('radio', { name: 'RFI 电台' })).toBeChecked()
  })
  it('inserts French letters at the caret and returns focus to the current blank', async () => {
    const user = await open()
    await firstListen(user)
    await user.keyboard('2{Enter}')
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: '第 2 题填空' })
    await user.keyboard('ete')
    input.setSelectionRange(0, 1)
    await user.click(within(screen.getByRole('group', { name: '插入法语字母' })).getByRole('button', { name: 'é' }))
    expect(input).toHaveValue('éte')
    await vi.waitFor(() => { expect(input).toHaveFocus(); expect(input.selectionStart).toBe(1) })
  })
  it('accepts three surviving gaps and retries transcript fetching without preparing again', async () => {
    vi.mocked(listeningApi.questions).mockResolvedValue({ questions: questions.slice(0, 4), filtered: false })
    vi.mocked(listeningApi.transcript).mockRejectedValue(new Error('offline'))
    const user = await open()
    await firstListen(user)
    await answerAll(user, gapAnswers.slice(0, 3))
    await user.click(screen.getByRole('button', { name: '跳过，查看结果' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('RFI 的文稿暂时取不到')
    expect(screen.getByText('4 题，答对 4 题。')).toBeInTheDocument()
    vi.mocked(listeningApi.transcript).mockResolvedValue({ transcript })
    await user.click(screen.getByRole('button', { name: '重试读取原文' }))
    await screen.findByRole('article', { name: '官方文稿正文' })
    expect(listeningApi.questions).toHaveBeenCalledOnce()
  })
  it('reports a real playback failure and reloads only on explicit retry', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(new Error('offline'))
    const user = await open()
    await user.click(screen.getByRole('button', { name: '播放第一遍' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('音频暂时播放不了')
    Object.defineProperty(player(), 'error', { configurable: true, value: { code: 2 } })
    await user.click(screen.getByRole('button', { name: '重试播放' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('正在播放')).toBeInTheDocument()
    expect(listeningApi.questions).toHaveBeenCalledOnce()
  })
  it('does not turn an intentionally interrupted load/play into an audio failure', async () => {
    let reject!: (reason: Error) => void
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail }))
    const user = await open()
    await user.click(screen.getByRole('button', { name: '播放第一遍' }))
    expect(screen.getByText('正在加载音频…')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '暂停' }))
    await act(async () => { reject(new DOMException('play interrupted by pause', 'AbortError')); await Promise.resolve() })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('已暂停')).toBeVisible()
  })
  it('keeps an unavailable RFI task retryable without generating questions', async () => {
    vi.mocked(listeningApi.next).mockRejectedValue(new Error('RFI 暂时连不上'))
    window.location.hash = '/listening?mode=today'
    render(<StrictMode><App /></StrictMode>)
    expect(await screen.findByRole('alert')).toHaveTextContent('RFI 暂时连不上')
    expect(screen.getByRole('button', { name: '重新读取节目' })).toBeEnabled()
    expect(listeningApi.questions).not.toHaveBeenCalled()
  })

})

// Short authored view fixture; count policy and the 562-word engine fixture are tested server-side.
describe('listening-v2 retell and sentence UI', () => {
  const words = 'Demain, nous ouvrirons plus tôt.'
  const v2Questions: ListeningQuestion[] = [questions[0],
    { kind: 'discrimination', sentence: 'Elle ___ samedi.', options: ['commence', 'commençait', 'commencera'], answer: 0, evidence: evidence[1], explanationZh: '自编形式。' },
    { kind: 'sentence', answer: words, evidence: words, cue: '最后的短句。', explanationZh: '自编整句。' }]
  const points = evidence.slice(0, 4).map((quote, i) => ({ id: `point-${i + 1}`, summaryZh: `自编要点 ${i + 1}`, evidence: [quote], positions: [{ start: transcript.indexOf(quote), end: transcript.indexOf(quote) + quote.length }] }))
  const feedback = { id: 'f'.repeat(64), points: { covered: 1, partial: 1, missed: 1, wrong: 1 }, warnings: [],
    items: points.map((point, i) => ({ pointId: point.id, status: (['covered', 'partial', 'missed', 'wrong'] as const)[i], quote: i === 2 ? '' : 'Les habitants préparent une fête.', explanationZh: i === 3 ? '原文说人人都受邀。' : '' })) }
  beforeEach(() => {
    vi.mocked(listeningApi.next).mockResolvedValue({ ...material, level: 'B1', levelSource: 'programme' })
    vi.mocked(listeningApi.questions).mockResolvedValue({ questions: v2Questions, points, filtered: true, level: 'B1', levelSource: 'programme', cacheKey: 'a'.repeat(64), transcript: { text: `${transcript} ${words}`, accuracy: 'original' } })
    vi.spyOn(listeningApi, 'retell').mockResolvedValue(feedback)
    vi.spyOn(listeningApi, 'cachedQuestions').mockResolvedValue({ questions: v2Questions, points, filtered: true, transcript: { text: `${transcript} ${words}`, accuracy: 'original' } })
    vi.spyOn(listeningApi, 'feedback').mockResolvedValue(feedback)
    vi.spyOn(listeningApi, 'attachRetell').mockImplementation((sessionId) => {
      const row = records.listening.find((r) => r.sessionId === sessionId)!
      row.retell = { ...row.retell!, feedbackId: feedback.id, points: feedback.points }
      return Promise.resolve(row)
    })
  })
  async function retell(user: ReturnType<typeof userEvent.setup>) {
    ready(); await user.click(screen.getByRole('button', { name: '播放第一遍' })); fireEvent.ended(player())
    await user.keyboard('{Enter}')
    expect(screen.getByRole('heading', { name: /^复述$/ })).toHaveFocus()
    expect(listeningApi.retell).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '直接输入复述' }))
    expect(screen.getByRole('textbox', { name: '复述文字' })).toHaveFocus()
    await user.keyboard('Les habitants préparent une fête.')
    await user.click(screen.getByRole('button', { name: '提交复述，开始答题' }))
  }
  async function submit(user: ReturnType<typeof userEvent.setup>) {
    expect(screen.queryByRole('region', { name: '复述反馈' })).toBeNull()
    await user.keyboard('2{Enter}')
    // Today's round adds the mode after the progress (« · 盲听 »); elsewhere the sidebar names it.
    expect(screen.getByText(/^理解 1\/1 · 听辨 0\/1 · 整句 0\/1( ·)?$/u)).toBeVisible()
    await user.keyboard('1{Enter}')
    expect(screen.getByRole('textbox', { name: '第 3 题整句听写' })).toHaveFocus()
    expect(screen.queryByText(words)).toBeNull()
    await user.keyboard('Vraiment demain ouvrirons plus tot{Enter}')
    await user.click(screen.getByRole('button', { name: '跳过，查看结果' }))
  }
  it('receives and saves pending feedback even after leaving a submitted result, without a duplicate record', async () => {
    let resolve!: (value: typeof feedback) => void
    vi.mocked(listeningApi.retell).mockReturnValue(new Promise((done) => { resolve = done }))
    const user = await open('/listening?mode=practice')
    await retell(user); await submit(user)
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '书架' }))
    act(() => { window.location.hash = '/listening?mode=practice' })
    await screen.findByRole('heading', { name: '结果与原文' })
    expect(screen.getByRole('region', { name: '复述反馈' })).toHaveTextContent('正在对照复述要点')
    await act(async () => { resolve(feedback); await Promise.resolve() })
    await vi.waitFor(() => expect(screen.getByRole('button', { name: '完成，回盲听目录' })).toBeEnabled())
    expect(records.listening).toHaveLength(1)
    expect(records.listening[0].responses).toEqual([1, 0, 'Vraiment demain ouvrirons plus tot'])
    expect(records.listening[0].retell?.feedbackId).toBe(feedback.id)
    expect(screen.getByRole('status', { name: '各类答题结果' })).toHaveTextContent('理解 1/1 · 听辨 1/1 · 整句 0/1')
    expect(listeningApi.retell).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('button', { name: '完成，回盲听目录' }))
    expect(await screen.findByRole('radio', { name: 'RFI 电台' })).toBeChecked()
    // Re-entering daily practice now reviews the saved result; starting again is explicit.
    act(() => { window.location.hash = '/listening?mode=practice' })
    await screen.findByRole('heading', { name: /^结果与原文$/ })
    expect(listeningApi.questions).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('button', { name: '再听一期' }))
    await user.click(await screen.findByRole('button', { name: '出一组新题' }))
    await screen.findByRole('heading', { name: /^第一遍$/ })
    expect(screen.getByTestId('listening-play-count')).toHaveTextContent('已播放 0 遍')
    expect(learnApi.addListening).toHaveBeenCalledOnce()
  })
  it('returns to the submitted daily result without Finish, survives an App remount, and generates only on Another', async () => {
    const user = await open('/listening?mode=practice')
    await firstListen(user); await submit(user)
    await vi.waitFor(() => expect(records.listening).toHaveLength(1))
    const saved = structuredClone(records.listening)
    expect(saved[0].dailyPractice).toBe(true)
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '书架' }))
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '盲听' }))
    await user.click(await screen.findByRole('radio', { name: 'RFI 电台' }))
    await user.click(await screen.findByRole('link', { name: '开始每日盲听' }))
    await screen.findByRole('heading', { name: '结果与原文' })
    expect(screen.getByRole('heading', { name: material.episode.title })).toBeVisible()
    expect(screen.getByRole('button', { name: '再听一期' })).toHaveAccessibleDescription('会为新的一期出题，约需几分钟')
    expect(screen.getByRole('link', { name: '完成' })).toHaveAttribute('href', '#/listening?tab=rfi')
    expect(listeningApi.questions).toHaveBeenCalledOnce()
    expect(listeningApi.retell).not.toHaveBeenCalled()
    expect(learnApi.addListening).toHaveBeenCalledOnce()
    expect(records.listening).toEqual(saved)
    const selections = vi.mocked(listeningApi.next).mock.calls.length
    cleanup()
    render(<StrictMode><App /></StrictMode>)
    await screen.findByRole('heading', { name: '结果与原文' })
    expect(listeningApi.next).toHaveBeenCalledTimes(selections)
    expect(listeningApi.questions).toHaveBeenCalledOnce()
    vi.mocked(listeningApi.next).mockResolvedValue({ ...material, episode: { ...material.episode, id: 'episode-next' } })
    // Started from the catalogue's drawer: with no earlier group for the new episode there is nothing to choose.
    await user.click(screen.getByRole('button', { name: '再听一期' }))
    await screen.findByRole('heading', { name: '第一遍' })
    await vi.waitFor(() => expect(listeningApi.questions).toHaveBeenCalledTimes(2))
    expect(learnApi.addListening).toHaveBeenCalledOnce()
    // The explicitly started new episode remains resumable despite today's older result.
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '书架' }))
    act(() => { window.location.hash = '/listening?mode=practice' })
    await screen.findByRole('heading', { name: '第一遍' })
    expect(listeningApi.questions).toHaveBeenCalledTimes(2)
  })
  it.each([
    ['/listening?mode=practice', 0, true, '结果与原文'],
    ['/listening?mode=practice', 1, true, '第一遍'],
    ['/listening?mode=practice', 0, undefined, '第一遍'],
    ['/listening?mode=practice&source=rfi-un-mot', 0, true, '第一遍'],
    ['/listening?mode=today', 0, true, '第一遍'],
  ] as const)('daily entry respects date and entry identity: %s / daysAgo=%s / daily=%s', async (path, daysAgo, dailyPractice, heading) => {
    const at = new Date(); at.setDate(at.getDate() - daysAgo)
    records.listening = [{ at: at.toISOString(), kind: 'blind', dailyPractice, sourceId: material.source.id, episodeId: material.episode.id,
      title: '自编已存结果', sessionId: 'authored-saved', correct: 1, total: 1, seconds: 1, replayed: false }]
    if (!daysAgo && dailyPractice) records.listening.unshift({ ...records.listening[0], at: new Date(at.getTime() - 1).toISOString(), title: '自编较早结果', sessionId: 'older' })
    window.location.hash = path
    render(<StrictMode><App /></StrictMode>)
    if (heading === '第一遍') fireEvent.click(await screen.findByRole('button', { name: '出一组新题' }))
    await screen.findByRole('heading', { name: heading })
    if (heading === '结果与原文') {
      expect(screen.getByRole('heading', { name: '自编已存结果' })).toBeVisible()
      expect(listeningApi.next).not.toHaveBeenCalled()
      expect(listeningApi.questions).not.toHaveBeenCalled()
    } else await vi.waitFor(() => expect(listeningApi.questions).toHaveBeenCalledOnce())
    expect(listeningApi.retell).not.toHaveBeenCalled()
    expect(learnApi.addListening).not.toHaveBeenCalled()
  })
  it.each(['complete', 'missing-cache', 'old', 'missing-feedback'])('reopens %s records using only saved data, without AI or another attempt', async (mode) => {
    const cached = { questions: v2Questions, points, filtered: true, cacheKey: 'a'.repeat(64), transcript: { text: `${transcript} ${words}`, accuracy: 'original' } }
    vi.spyOn(listeningApi, 'cachedQuestions').mockResolvedValue(cached)
    vi.spyOn(listeningApi, 'feedback').mockResolvedValue(feedback)
    if (mode === 'missing-cache') vi.mocked(listeningApi.cachedQuestions).mockRejectedValue(new Error('missing'))
    if (mode === 'missing-feedback') vi.mocked(listeningApi.feedback).mockRejectedValue(new Error('missing'))
    records.listening.push({ at: new Date().toISOString(), kind: 'blind', sourceId: material.source.id, episodeId: material.episode.id, title: material.episode.title,
      sessionId: 'saved-result', correct: 2, total: 3, gaps: 0, gapsCorrect: 0, seconds: 30, replayed: false,
      comprehension: { total: 1, correct: 1 }, discrimination: { total: 1, correct: 1 }, sentenceDictation: { total: 1, correct: 0 },
      questionCacheKey: cached.cacheKey, responses: mode === 'old' ? undefined : [1, 0, 'Demain ouvrirons plus tot'],
      retell: { mode: 'typed', text: 'Les habitants préparent une fête.', points: feedback.points, feedbackId: feedback.id } })
    window.location.hash = '/me?tab=听'
    render(<StrictMode><App /></StrictMode>)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('link', { name: material.episode.title }))
    await screen.findByRole('heading', { name: '结果与原文' })
    await vi.waitFor(() => expect(screen.queryByText('正在读取已保存的题目与反馈…')).toBeNull())
    expect(screen.getByRole('status', { name: '各类答题结果' })).toHaveTextContent('理解 1/1 · 听辨 1/1 · 整句 0/1')
    if (mode === 'missing-cache') {
      expect(screen.getByText('题目缓存不可用，无法显示题目、原文和依据。')).toBeVisible()
      expect(screen.queryByRole('article')).toBeNull()
    } else {
      expect(screen.getByRole('article', { name: '官方文稿正文' })).toBeVisible()
      if (mode === 'old') expect(screen.getByText('这条旧记录没有逐题答案，无法还原逐题判定和听写差异。')).toBeVisible()
      else expect(screen.getByLabelText('整句听写逐词差异')).toHaveTextContent('漏写 nous')
    }
    if (mode === 'missing-feedback') expect(screen.getByText('复述反馈文件不可用，保留已保存的复述与汇总。')).toBeVisible()
    else expect(screen.getByRole('region', { name: '复述反馈' })).toHaveTextContent('说到')
    expect(screen.queryByRole('button', { name: '重试复述反馈' })).toBeNull()
    expect(screen.queryByRole('button', { name: '对原文出题' })).toBeNull()
    expect(listeningApi.questions).not.toHaveBeenCalled()
    expect(listeningApi.retell).not.toHaveBeenCalled()
    expect(listeningApi.next).not.toHaveBeenCalled()
    expect(listeningApi.transcript).not.toHaveBeenCalled()
    expect(learnApi.addListening).not.toHaveBeenCalled()
  })
  it('starts feedback only on retell submit, hides answers until results and persists pending feedback', async () => {
    let resolve!: (value: typeof feedback) => void
    vi.mocked(listeningApi.retell).mockReturnValue(new Promise((done) => { resolve = done }))
    const user = await open()
    expect(screen.getByText('按节目等级 B1 出题')).toBeVisible()
    await retell(user)
    expect(listeningApi.retell).toHaveBeenCalledWith('a'.repeat(64), 'Les habitants préparent une fête.', expect.any(AbortSignal))
    await submit(user)
    expect(screen.getByRole('region', { name: '复述反馈' })).toHaveTextContent('正在对照复述要点')
    expect(screen.getByText('3 题，答对 2 题。')).toBeVisible()
    expect(learnApi.addListening).not.toHaveBeenCalled()
    await act(async () => { resolve(feedback); await Promise.resolve() })
    await vi.waitFor(() => expect(records.listening).toHaveLength(1))
    expect(records.listening[0]).toMatchObject({ level: 'B1', levelSource: 'programme', comprehension: { total: 1, correct: 1 }, discrimination: { total: 1, correct: 1 }, sentenceDictation: { total: 1, correct: 0 },
      retell: { mode: 'typed', text: 'Les habitants préparent une fête.', points: feedback.points, feedbackId: feedback.id } })
    const section = screen.getByRole('region', { name: '复述反馈' })
    expect(section).toHaveTextContent('说到了 1 · 说了一部分 1 · 漏了 1 · 听错了 1')
    await user.click(within(section).getAllByRole('button', { name: '定位原文依据' })[0])
    expect(document.querySelector('.material5-rfi-evidence')).toHaveTextContent(evidence[0])
    const original = screen.getByRole('article', { name: '官方文稿正文' })
    for (const kind of ['wrong', 'missing', 'extra']) expect(original.querySelector(`[data-dictation-status="${kind}"]`)).not.toBeNull()
    expect(screen.getByLabelText('整句听写逐词差异')).toHaveTextContent('漏写 nous')
  })
  it('saves other results when feedback fails, then attaches a successful retry to the same record', async () => {
    vi.mocked(listeningApi.retell).mockRejectedValueOnce(new Error('反馈连接失败。'))
    const user = await open(); await retell(user); await submit(user)
    await vi.waitFor(() => expect(records.listening).toHaveLength(1))
    expect(records.listening[0].retell?.feedbackId).toBeUndefined()
    expect(screen.getByRole('region', { name: '复述反馈' })).toHaveTextContent('其余答题结果不受影响')
    await user.click(screen.getByRole('button', { name: '重试复述反馈' }))
    await vi.waitFor(() => expect(listeningApi.attachRetell).toHaveBeenCalledWith(records.listening[0].sessionId, feedback.id))
    expect(records.listening).toHaveLength(1)
    expect(records.listening[0].retell?.points).toEqual(feedback.points)
    expect(learnApi.addListening).toHaveBeenCalledOnce()
  })
  it('records locally, allows transcript correction, and sends the confirmed text only on submit', async () => {
    const audio = { wav: new Blob(['authored'], { type: 'audio/wav' }), playback: new Blob(['authored']), durationMs: 1000, metrics: { durationMs: 1000, voicedMs: 0, pauseCount: 0, pauseRatio: 0 } }
    const cancel = vi.fn()
    vi.mocked(startSpeechRecorder).mockResolvedValue({ stop: vi.fn().mockResolvedValue(audio), cancel, level: () => 0 })
    vi.spyOn(speakingApi, 'transcribe').mockResolvedValue({ text: 'Texte reconnu.' })
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:authored'), revokeObjectURL: vi.fn() }))
    const user = await open()
    ready(); await user.click(screen.getByRole('button', { name: '播放第一遍' })); fireEvent.ended(player())
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: '开始录音' }))
    await user.click(await screen.findByRole('button', { name: '停止' }))
    const text = await screen.findByRole('textbox', { name: '复述文字' })
    await vi.waitFor(() => expect(text).toBeEnabled())
    expect(text).toHaveValue('Texte reconnu.')
    expect(speakingApi.transcribe).toHaveBeenCalledWith(audio.wav, expect.any(AbortSignal))
    expect(listeningApi.retell).not.toHaveBeenCalled()
    fireEvent.change(text, { target: { value: 'Les habitants préparent une fête.' } })
    await user.click(screen.getByRole('button', { name: '提交复述，开始答题' }))
    await submit(user)
    await vi.waitFor(() => expect(records.listening).toHaveLength(1))
    expect(records.listening[0].retell).toMatchObject({ mode: 'spoken', text: 'Les habitants préparent une fête.', feedbackId: feedback.id })
    expect(records.listening[0].retell?.seconds).toBeGreaterThanOrEqual(0)
  })
  it('skips retell explicitly without a feedback request', async () => {
    const user = await open(); await firstListen(user); await submit(user)
    await vi.waitFor(() => expect(records.listening).toHaveLength(1))
    expect(records.listening[0].retell).toEqual({ mode: 'skipped' })
    expect(listeningApi.retell).not.toHaveBeenCalled()
    expect(screen.getByText('已跳过复述，本次没有复述反馈。')).toBeVisible()
  })
})

it('keeps retell actions outside the scrolling text, shows waiting seconds and preserves focus when questions become ready', async () => {
  let resolve!: (value: { questions: ListeningQuestion[]; filtered: boolean }) => void
  vi.mocked(listeningApi.questions).mockReturnValue(new Promise((done) => { resolve = done }))
  const user = await open()
  act(() => vi.mocked(listeningApi.questions).mock.calls[0][3]!({ stage: 'drafting', startedAt: Date.now() - 40_000 }))
  ready(); await user.click(screen.getByRole('button', { name: '播放第一遍' })); fireEvent.ended(player())
  await user.click(screen.getByRole('button', { name: '听完了，开始复述' }))
  await user.click(screen.getByRole('button', { name: '直接输入复述' }))
  const text = screen.getByRole('textbox', { name: '复述文字' }), submit = screen.getByRole('button', { name: '提交复述，开始答题' })
  await user.keyboard('Une fête inventée.')
  expect(submit).toBeDisabled()
  expect(screen.getByRole('timer', { name: '提交复述等待原因' })).toHaveTextContent(/题目还在准备，已等 4\d 秒/u)
  expect(submit.closest('.page5-scroll')).toBeNull()
  expect(screen.getByRole('button', { name: '跳过复述' }).closest('.page5-scroll')).toBeNull()
  await act(async () => { resolve({ questions, filtered: true }); await Promise.resolve() })
  expect(screen.queryByRole('timer', { name: '提交复述等待原因' })).toBeNull()
  expect(text).toHaveFocus(); expect(submit).toBeEnabled()
  expect(screen.getByRole('button', { name: '提交复述，开始答题' })).toBe(submit)
  await user.click(submit)
  expect(await screen.findByRole('button', { name: 'Un voyage' })).toHaveFocus()
})

it('11c offers two explicit choices and redoes checked old questions without generating or comparing absent points', async () => {
  const key = 'd'.repeat(64)
  vi.mocked(listeningApi.questionOptions).mockResolvedValue({ previousKey: key, estimatedSeconds: 420 })
  vi.spyOn(listeningApi, 'cachedQuestions').mockResolvedValue({ questions, filtered: true, cacheKey: key, retellComparison: false, points: [], promptVersion: 'old-version' })
  const compare = vi.spyOn(listeningApi, 'retell')
  window.location.hash = '/listening?mode=today'
  render(<StrictMode><App /></StrictMode>)
  const user = userEvent.setup()
  expect(await screen.findByRole('button', { name: '重做上次的题' })).toBeVisible()
  expect(screen.getByRole('button', { name: '出一组新题' })).toBeVisible()
  expect(screen.getByText('新题预计约 7 分钟。')).toBeVisible()
  expect(listeningApi.questions).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '重做上次的题' }))
  await screen.findByRole('button', { name: '播放第一遍' }); ready()
  await user.click(screen.getByRole('button', { name: '播放第一遍' })); fireEvent.ended(player())
  await user.click(screen.getByRole('button', { name: '听完了，开始复述' }))
  expect(screen.getByText('这组没有核对过的复述要点，复述只保存，不对照。')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '直接输入复述' }))
  fireEvent.change(screen.getByRole('textbox', { name: '复述文字' }), { target: { value: 'Les habitants préparent une fête.' } })
  await user.click(screen.getByRole('button', { name: '提交复述，开始答题' }))
  await answerAll(user)
  await user.click(screen.getByRole('button', { name: '跳过，查看结果' }))
  await vi.waitFor(() => expect(records.listening).toHaveLength(1))
  expect(records.listening[0]).toMatchObject({ questionMode: 'redo', questionCacheKey: key, retellComparison: false, retell: { mode: 'typed', text: 'Les habitants préparent une fête.' } })
  expect(listeningApi.questions).not.toHaveBeenCalled(); expect(compare).not.toHaveBeenCalled()
})

it('11c explains missing old questions before explicitly starting a new group', async () => {
  window.location.hash = '/listening?mode=today'
  render(<StrictMode><App /></StrictMode>)
  expect(await screen.findByText('没有可重做的本机题组，会重新出题。')).toBeVisible()
  expect(screen.queryByRole('button', { name: '重做上次的题' })).toBeNull()
  expect(listeningApi.questions).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '出一组新题' }))
  await screen.findByRole('button', { name: '播放第一遍' })
  await vi.waitFor(() => expect(listeningApi.questions).toHaveBeenCalledOnce())
  expect(vi.mocked(listeningApi.questions).mock.calls[0][4]).toBe(true)
})

it('11c reopens the exact saved programme without selecting a feed episode or regenerating', async () => {
  const key = 'e'.repeat(64)
  vi.spyOn(listeningApi, 'cachedQuestions').mockResolvedValue({ questions, filtered: true, cacheKey: key, material, points: [], retellComparison: false })
  window.location.hash = `/listening?repeat=${key}&questions=redo`
  render(<StrictMode><App /></StrictMode>)
  expect(await screen.findByRole('button', { name: '播放第一遍' })).toBeVisible()
  expect(listeningApi.next).not.toHaveBeenCalled(); expect(listeningApi.questions).not.toHaveBeenCalled()
  expect(listeningApi.cachedQuestions).toHaveBeenCalledWith(key, expect.any(AbortSignal))
})
