import { PlayerProvider } from '../shell/PlayerProvider'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import { RecordsProvider } from '../learn/records'
import type { DebateResult, LearnRecords } from '../learn/types'
import { startSpeechRecorder, type RecordedSpeech, type SpeechRecorder } from '../speaking/recorder'
import { SpeakingPage } from './Speaking'
import { RetellPage } from './Retell'
import { TodayPage } from './Today'
import { PracticeFluencyPage, PracticeOutputPage, PracticePage } from './Practice'
import { MeArchivePage as MePage } from './Me'

vi.mock('../speaking/recorder', () => ({ startSpeechRecorder: vi.fn() }))
const original = 'Je suis pour les téléphones.'
const corrected = 'Je suis contre les téléphones au cinéma.'
const result: DebateResult = { structure: { position: true, positionFr: corrected, arguments: [{ summaryZh: '需要安静', evidenceFr: '', hasExample: false }], conclusion: false, connecteurs: [], adviceZh: '再举个例子。' },
  followUps: [{ questionFr: 'Comment rester joignable ?', whyZh: '回应反方。' }, { questionFr: 'Que faites-vous au cinéma ?', whyZh: '展开例子。' }] }
const audio: RecordedSpeech = { wav: new Blob(['wav'], { type: 'audio/wav' }), playback: new Blob(['play']), durationMs: 1000, metrics: { durationMs: 1000, voicedMs: 0, pauseCount: 0, pauseRatio: 0 } }
const revokeUrl = vi.fn()
let records: LearnRecords
let clock: number
beforeEach(() => {
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  records = { directory: '/tmp/speaking-ui', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
  vi.spyOn(api.learnApi, 'records').mockImplementation(() => Promise.resolve(structuredClone(records)))
  vi.spyOn(api.listeningApi, 'next').mockRejectedValue(new Error('测试使用精读'))
  vi.spyOn(api.speakingApi, 'transcribe').mockResolvedValue({ text: original })
  vi.spyOn(api.speakingApi, 'debate').mockResolvedValue(result)
  vi.spyOn(api, 'frenchSpeech').mockResolvedValue(new Blob(['speech']))
  vi.spyOn(api.learnApi, 'addSpeaking').mockImplementation((record) => { const saved = { ...record, at: new Date().toISOString() }; records.speaking.push(saved); return Promise.resolve(saved) })
  vi.spyOn(api.learnApi, 'addFluency').mockImplementation((record) => { const saved = { ...record, at: new Date().toISOString() }; records.fluency.push(saved); return Promise.resolve(saved) })
  vi.mocked(startSpeechRecorder).mockReset().mockImplementation(() => Promise.resolve({ stop: vi.fn().mockResolvedValue(audio), cancel: vi.fn(), level: () => 0 }))
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:test-audio'), revokeObjectURL: revokeUrl.mockReset() }))
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function open(path = '/speaking?mode=today') {
  return render(<PlayerProvider><MemoryRouter initialEntries={[path]}><RecordsProvider><Routes>
    <Route path="/speaking" element={<SpeakingPage />} /><Route path="/retell" element={<RetellPage />} /><Route path="/" element={<TodayPage />} />
    <Route path="/practice" element={<PracticePage />} /><Route path="/practice/output" element={<PracticeOutputPage />} /><Route path="/practice/fluency" element={<PracticeFluencyPage />} /><Route path="/me" element={<MePage />} />
  </Routes></RecordsProvider></MemoryRouter></PlayerProvider>)
}
async function record(label: string, seconds = 12) {
  fireEvent.click(await screen.findByRole('button', { name: '开始录音' }))
  await screen.findByRole('button', { name: '停止' })
  clock += seconds * 1000
  fireEvent.click(screen.getByRole('button', { name: '停止' }))
  const field = await screen.findByRole('textbox', { name: `${label}文字` })
  await waitFor(() => expect(field).toBeEnabled())
  return field
}
async function statement() {
  fireEvent.click(await screen.findByRole('button', { name: '准备好了，开始陈述' }))
  const field = await record('陈述', 125)
  fireEvent.change(field, { target: { value: corrected } })
  fireEvent.click(screen.getByRole('button', { name: '基本对' }))
}
async function analyze() {
  fireEvent.click(screen.getByRole('button', { name: '检查结构，开始追问' }))
  await screen.findByRole('heading', { name: '结构检查' })
}
describe('speaking flow', () => {
  it('with Codex saved from before, offers no structure check: a note leads to 设置, the statement can still be saved', async () => {
    records.settings.generationService = 'codex'
    open('/speaking?mode=practice')
    fireEvent.click(await screen.findByRole('button', { name: '直接输入陈述' }))
    fireEvent.change(screen.getByRole('textbox', { name: '陈述文字' }), { target: { value: corrected } })
    expect(screen.getByText(/以前选的 Codex 不再提供/u)).toHaveTextContent('里重选一个服务后，可以检查结构和追问。')
    expect(screen.getByRole('link', { name: '设置 › AI 服务' })).toHaveAttribute('href', '#/settings')
    expect(screen.queryByRole('button', { name: /检查结构/u })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '跳过分析和追问' }))
    // Free practice: 完成 is the default button, 再练一题 the second choice.
    expect(screen.getByRole('button', { name: '完成' })).toHaveClass('primary')
    expect(screen.getByRole('button', { name: '再练一题' })).not.toHaveClass('primary')
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await screen.findByRole('heading', { name: '写与说' })
    expect(records.speaking[0]).toMatchObject({ structure: null, followUps: [] })
    expect(api.speakingApi.debate).not.toHaveBeenCalled()
  })
  it('types a statement and both follow-ups, checks structure on request and saves without a recognition rating', async () => {
    open('/speaking?mode=practice')
    fireEvent.click(await screen.findByRole('button', { name: '直接输入陈述' }))
    const field = screen.getByRole('textbox', { name: '陈述文字' })
    expect(field).toHaveFocus()
    expect(screen.getByRole('button', { name: '检查结构，开始追问' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '跳过分析和追问' })).toBeDisabled()
    fireEvent.change(field, { target: { value: corrected } })
    expect(screen.queryByRole('group', { name: '识别得怎么样？' })).not.toBeInTheDocument()
    expect(api.speakingApi.debate).not.toHaveBeenCalled()
    await analyze()
    expect(api.speakingApi.debate).toHaveBeenCalledWith(expect.any(String), expect.any(String), corrected, expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: '开始第一个追问' }))
    for (const [index, answer] of ['Première réponse.', 'Deuxième réponse.'].entries()) {
      await waitFor(() => expect(api.frenchSpeech).toHaveBeenCalledWith(result.followUps[index].questionFr, 1, expect.any(AbortSignal)))
      fireEvent.click(screen.getByRole('button', { name: '直接输入回答' }))
      const answerField = screen.getByRole('textbox', { name: `追问 ${index + 1} 的回答文字` })
      expect(answerField).toHaveFocus()
      fireEvent.change(answerField, { target: { value: '   ' } })
      expect(screen.queryByRole('button', { name: /^确认回答/ })).not.toBeInTheDocument()
      fireEvent.change(answerField, { target: { value: answer } })
      fireEvent.click(screen.getByRole('button', { name: index === 0 ? '确认回答，下一问' : '确认回答，看小结' }))
    }
    expect(screen.getByRole('heading', { name: '答辩小结' })).toHaveFocus()
    expect(document.querySelectorAll('audio:not([aria-hidden])')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await screen.findByRole('heading', { name: '写与说' })
    expect(records.speaking).toHaveLength(1)
    expect(records.speaking[0]).toMatchObject({ transcript: corrected, seconds: 0, recognized: null, structure: result.structure, followUps: [
      { questionFr: result.followUps[0].questionFr, answerTranscript: 'Première réponse.' },
      { questionFr: result.followUps[1].questionFr, answerTranscript: 'Deuxième réponse.' },
    ] })
    expect(startSpeechRecorder).not.toHaveBeenCalled()
    expect(api.speakingApi.transcribe).not.toHaveBeenCalled()
    expect(api.speakingApi.debate).toHaveBeenCalledOnce()
  })
  it('records, confirms corrected text, checks structure, reads two follow-ups and saves exactly one text-only record', async () => {
    open(); await statement()
    expect(api.speakingApi.debate).not.toHaveBeenCalled()
    await analyze()
    expect(api.speakingApi.debate).toHaveBeenCalledWith(expect.any(String), expect.any(String), corrected, expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: '开始第一个追问' }))
    await waitFor(() => expect(api.frenchSpeech).toHaveBeenCalledWith(result.followUps[0].questionFr, 1, expect.any(AbortSignal)))
    fireEvent.change(await record('追问 1 的回答'), { target: { value: 'Première réponse corrigée.' } })
    fireEvent.click(await screen.findByRole('button', { name: '确认回答，下一问' }))
    await waitFor(() => expect(api.frenchSpeech).toHaveBeenCalledWith(result.followUps[1].questionFr, 1, expect.any(AbortSignal)))
    fireEvent.change(await record('追问 2 的回答'), { target: { value: 'Deuxième réponse corrigée.' } })
    fireEvent.click(await screen.findByRole('button', { name: '确认回答，看小结' }))
    expect(await screen.findByRole('heading', { name: '答辩小结' })).toHaveFocus()
    expect(document.querySelectorAll('audio:not([aria-hidden])')).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await screen.findByRole('heading', { name: /^今天$/ })
    expect(records.speaking).toHaveLength(1)
    expect(records.speaking[0]).toMatchObject({ transcript: corrected, recognized: 'ok', seconds: 125, followUps: [
      { questionFr: result.followUps[0].questionFr, answerTranscript: 'Première réponse corrigée.' },
      { questionFr: result.followUps[1].questionFr, answerTranscript: 'Deuxième réponse corrigée.' },
    ] })
    expect(JSON.stringify(records.speaking)).not.toContain('audio')
    expect(api.speakingApi.debate).toHaveBeenCalledOnce()
    expect(api.frenchSpeech).toHaveBeenCalledTimes(2)
    expect(revokeUrl).toHaveBeenCalled()
  })
  it('allows recording-only completion when the transcription model is absent, without inventing poor recognition', async () => {
    vi.mocked(api.speakingApi.transcribe).mockRejectedValue(new Error('还没有安装本机转写模型。请到设置安装。'))
    open('/speaking?mode=practice')
    fireEvent.click(await screen.findByRole('button', { name: '准备好了，开始陈述' }))
    await record('陈述')
    expect(await screen.findByRole('alert')).toHaveTextContent('还没有安装本机转写模型')
    expect(screen.getByRole('link', { name: '到设置安装转写模型' })).toHaveAttribute('href', '#/settings')
    fireEvent.click(screen.getByRole('button', { name: '跳过分析和追问' }))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await screen.findByRole('heading', { name: '写与说' })
    expect(records.speaking[0]).toMatchObject({ recognized: null, structure: null, transcript: '', followUps: [] })
    expect(api.speakingApi.debate).not.toHaveBeenCalled()
  })
  it('keeps analysis and save failures retryable without losing corrected text or recording', async () => {
    vi.mocked(api.speakingApi.debate).mockRejectedValueOnce(new Error('DeepSeek 额度已经用完，请充值后重试。'))
    vi.mocked(api.learnApi.addSpeaking).mockRejectedValueOnce(new Error('磁盘暂时不可写。'))
    open(); await statement()
    fireEvent.click(screen.getByRole('button', { name: '检查结构，开始追问' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('额度已经用完')
    expect(screen.getByRole('textbox')).toHaveValue(corrected)
    fireEvent.click(screen.getByRole('button', { name: '重试结构检查' }))
    await screen.findByRole('heading', { name: '结构检查' })
    fireEvent.click(screen.getByRole('button', { name: '跳过追问' }))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('磁盘暂时不可写')
    expect(records.speaking).toHaveLength(0)
    expect(document.querySelectorAll('audio:not([aria-hidden])')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
    await screen.findByRole('heading', { name: /^今天$/ })
    expect(records.speaking).toHaveLength(1)
    expect(api.speakingApi.debate).toHaveBeenCalledTimes(2)
    const sent = vi.mocked(api.learnApi.addSpeaking).mock.calls.map(([record]) => record.clientId)
    expect(sent).toHaveLength(2); expect(sent[0]).toEqual(expect.any(String)); expect(sent[1]).toBe(sent[0])
  })
  it('ignores an analysis response after leaving the page', async () => {
    let finish!: (result: DebateResult) => void
    vi.mocked(api.speakingApi.debate).mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const view = open(); await statement()
    fireEvent.click(screen.getByRole('button', { name: '检查结构，开始追问' }))
    const signal = vi.mocked(api.speakingApi.debate).mock.calls[0][3]
    view.unmount(); finish(result)
    expect(signal?.aborted).toBe(true)
    expect(api.learnApi.addSpeaking).not.toHaveBeenCalled()
  })
  it('再练一题 saves the debate and opens a new one; 再来一轮 saves the retell and comes back to choosing', async () => {
    open('/speaking?mode=practice')
    fireEvent.click(await screen.findByRole('button', { name: '直接输入陈述' }))
    fireEvent.change(screen.getByRole('textbox', { name: '陈述文字' }), { target: { value: corrected } })
    fireEvent.click(screen.getByRole('button', { name: '跳过分析和追问' }))
    fireEvent.click(screen.getByRole('button', { name: '再练一题' }))
    await screen.findByRole('button', { name: '准备好了，开始陈述' })
    expect(records.speaking).toHaveLength(1)
    cleanup()
    open('/retell')
    fireEvent.click(await screen.findByRole('button', { name: '开始三轮复述' }))
    for (const index of [0, 1, 2]) {
      fireEvent.click(await screen.findByRole('button', { name: '开始' }))
      await screen.findByRole('button', { name: '提前结束' }); clock += 10_000
      fireEvent.click(screen.getByRole('button', { name: '提前结束' }))
      if (index < 2) await screen.findByRole('button', { name: '开始' })
    }
    fireEvent.click(await screen.findByRole('button', { name: '再来一轮' }))
    await screen.findByRole('button', { name: '开始三轮复述' })
    expect(records.fluency.filter((record) => record.kind === 'retell')).toHaveLength(1)
  })
  it('completes three optional recorded retell rounds without transcription or AI', async () => {
    open('/retell')
    fireEvent.click(await screen.findByRole('checkbox', { name: '录音，方便本次回放' }))
    fireEvent.click(screen.getByRole('button', { name: '开始三轮复述' }))
    for (const [index, seconds] of [30, 20, 10].entries()) {
      expect(await screen.findByRole('timer', { name: '复述倒计时' })).toHaveTextContent(`${4 - index}:00`)
      fireEvent.click(screen.getByRole('button', { name: '开始' }))
      await screen.findByRole('button', { name: '提前结束' }); clock += seconds * 1000
      fireEvent.click(screen.getByRole('button', { name: '提前结束' }))
      if (index < 2) await screen.findByRole('button', { name: '开始' })
    }
    await screen.findByRole('heading', { name: '4/3/2 复述小结' })
    expect(screen.getByText('同样的内容讲得越来越短，就是在练流利度。')).toBeInTheDocument()
    expect(document.querySelectorAll('audio:not([aria-hidden])')).toHaveLength(3)
    // Free practice: another round is the default button, 完成 (back to 流利度) the second choice. Both save.
    expect(screen.getByRole('button', { name: '再来一轮' })).toHaveClass('primary')
    expect(screen.getByRole('button', { name: '完成' })).not.toHaveClass('primary')
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await screen.findByRole('heading', { name: '流利度' })
    expect(records.fluency[0]).toMatchObject({ kind: 'retell', source: 'speaking', sourceId: 's-01', rounds: [30, 20, 10] })
    expect(api.speakingApi.transcribe).not.toHaveBeenCalled(); expect(api.speakingApi.debate).not.toHaveBeenCalled()
  })
})

describe('speaking boundary cases', () => {
  it('shows the 15-second timeout and keeps typing available while opening the microphone', async () => {
    let grant!: (value: SpeechRecorder) => void
    const cancel = vi.fn()
    vi.mocked(startSpeechRecorder).mockImplementation(() => new Promise((resolve) => { grant = resolve }))
    open()
    fireEvent.click(await screen.findByRole('button', { name: '准备好了，开始陈述' }))
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '开始录音' }))
    expect(screen.getByRole('button', { name: '正在打开麦克风…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '直接输入陈述' })).toBeEnabled()
    await act(() => vi.advanceTimersByTimeAsync(14999))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(screen.getByRole('alert')).toHaveTextContent('麦克风还没打开。请看看屏幕上有没有权限窗口；也可以不录音，直接输入你的陈述。')
    expect(vi.mocked(startSpeechRecorder).mock.calls[0][1]?.aborted).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '直接输入陈述' }))
    const field = screen.getByRole('textbox', { name: '陈述文字' })
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: corrected } })
    await act(async () => { grant({ cancel, stop: vi.fn(), level: () => 0 }); await Promise.resolve() })
    expect(cancel).toHaveBeenCalledOnce()
    expect(field).toHaveValue(corrected)
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '检查结构，开始追问' })).toBeEnabled()
  })
  it.each(['麦克风权限被拒绝。', '没有找到可用的麦克风。', '这个浏览器不支持麦克风录音。'])('allows typing and analysis after %s', async (message) => {
    vi.mocked(startSpeechRecorder).mockRejectedValueOnce(new Error(message))
    open()
    fireEvent.click(await screen.findByRole('button', { name: '准备好了，开始陈述' }))
    fireEvent.click(screen.getByRole('button', { name: '开始录音' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    fireEvent.click(screen.getByRole('button', { name: '直接输入陈述' }))
    fireEvent.change(screen.getByRole('textbox', { name: '陈述文字' }), { target: { value: corrected } })
    await analyze()
    expect(api.speakingApi.debate).toHaveBeenCalledWith(expect.any(String), expect.any(String), corrected, expect.any(AbortSignal))
    expect(api.speakingApi.transcribe).not.toHaveBeenCalled()
  })
  it('releases an active recording immediately when switching to typing', async () => {
    const cancel = vi.fn(), stop = vi.fn()
    vi.mocked(startSpeechRecorder).mockResolvedValue({ cancel, stop, level: () => 0 })
    open()
    fireEvent.click(await screen.findByRole('button', { name: '准备好了，开始陈述' }))
    fireEvent.click(screen.getByRole('button', { name: '开始录音' }))
    await screen.findByRole('button', { name: '停止' })
    fireEvent.click(screen.getByRole('button', { name: '直接输入陈述' }))
    expect(cancel).toHaveBeenCalledOnce()
    expect(stop).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: '陈述文字' })).toHaveFocus()
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
    expect(api.speakingApi.transcribe).not.toHaveBeenCalled()
  })
  it('cancels transcription on switching to typing and ignores its late result', async () => {
    let finish!: (value: { text: string }) => void
    vi.mocked(api.speakingApi.transcribe).mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    open()
    fireEvent.click(await screen.findByRole('button', { name: '准备好了，开始陈述' }))
    fireEvent.click(screen.getByRole('button', { name: '开始录音' }))
    await screen.findByRole('button', { name: '停止' })
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    await screen.findByText('正在本机转写…')
    const signal = vi.mocked(api.speakingApi.transcribe).mock.calls[0][1]
    fireEvent.click(screen.getByRole('button', { name: '直接输入陈述' }))
    const field = screen.getByRole('textbox', { name: '陈述文字' })
    fireEvent.change(field, { target: { value: corrected } })
    await act(async () => { finish({ text: 'late' }); await Promise.resolve() })
    expect(signal?.aborted).toBe(true)
    expect(field).toHaveValue(corrected)
    expect(screen.queryByText('正在本机转写…')).not.toBeInTheDocument()
    await analyze()
    expect(api.speakingApi.debate).toHaveBeenCalledWith(expect.any(String), expect.any(String), corrected, expect.any(AbortSignal))
  })
  it('preserves edited text but clears an earlier recognition rating when switching to typing', async () => {
    open('/speaking?mode=practice'); await statement()
    fireEvent.click(screen.getByRole('button', { name: '直接输入陈述' }))
    expect(screen.getByRole('textbox', { name: '陈述文字' })).toHaveValue(corrected)
    expect(screen.queryByRole('group', { name: '识别得怎么样？' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '跳过分析和追问' }))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await screen.findByRole('heading', { name: '写与说' })
    expect(records.speaking[0]).toMatchObject({ transcript: corrected, recognized: null, seconds: 0 })
  })
  it('clears the previous recognition choice on rerecord and sends only the new corrected take', async () => {
    open(); await statement()
    fireEvent.click(screen.getByRole('button', { name: '重录' }))
    await screen.findByRole('button', { name: '停止' }); clock += 60000
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    const field = await screen.findByRole('textbox', { name: '陈述文字' })
    await waitFor(() => expect(field).toBeEnabled())
    expect(await screen.findByRole('button', { name: '基本对' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: '检查结构，开始追问' })).toBeDisabled()
    fireEvent.change(field, { target: { value: 'Nouvelle prise confirmée.' } })
    fireEvent.click(screen.getByRole('button', { name: '有不少不对' }))
    await analyze()
    expect(api.speakingApi.debate).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'Nouvelle prise confirmée.', expect.any(AbortSignal))
  })
  it('holds the transcript and recording fixed while analysis is pending', async () => {
    let finish!: (result: DebateResult) => void
    vi.mocked(api.speakingApi.debate).mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    open(); await statement()
    fireEvent.click(screen.getByRole('button', { name: '检查结构，开始追问' }))
    expect(screen.getByRole('textbox', { name: '陈述文字' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '重录' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '基本对' })).toBeDisabled()
    finish(result)
    await screen.findByRole('heading', { name: '结构检查' })
  })
  it('ignores late local transcription when the session is closed', async () => {
    let finish!: (value: { text: string }) => void
    vi.mocked(api.speakingApi.transcribe).mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const view = open()
    fireEvent.click(await screen.findByRole('button', { name: '准备好了，开始陈述' }))
    fireEvent.click(screen.getByRole('button', { name: '开始录音' }))
    await screen.findByRole('button', { name: '停止' }); clock += 1000
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    await screen.findByText('正在本机转写…')
    // The label shows before the recording is handed to transcribe; wait for the call itself.
    await waitFor(() => expect(api.speakingApi.transcribe).toHaveBeenCalled())
    const signal = vi.mocked(api.speakingApi.transcribe).mock.calls[0][1]
    view.unmount(); finish({ text: 'late' })
    expect(signal?.aborted).toBe(true)
    expect(api.speakingApi.debate).not.toHaveBeenCalled()
    expect(api.learnApi.addSpeaking).not.toHaveBeenCalled()
  })
  it('shows recognition history without counting unassessed recordings and includes retell rounds', async () => {
    const base = { kind: 'debate' as const, documentId: 's-01', transcript: '', structure: null, followUps: [], seconds: 125, at: new Date().toISOString() }
    records.speaking = [{ ...base, sessionId: 's-ok', recognized: 'ok' }, { ...base, sessionId: 's-poor', recognized: 'poor' }, { ...base, sessionId: 's-none', recognized: null }]
    records.fluency = [{ kind: 'retell', source: 'speaking', sourceId: 's-01', rounds: [240, 180, 120], sessionId: 'f-test', at: new Date().toISOString() }]
    open('/me')
    fireEvent.click(await screen.findByRole('tab', { name: '说' }))
    await screen.findByText('「基本对」的比例：50%（2 次已评价）')
    // 说 lists the retells first, then the debates.
    const history = [...screen.getByRole('tabpanel').querySelectorAll<HTMLElement>('.speaking3-history')].at(-1)!
    for (let page = 0; page < 3 && !within(history).queryByText(/2 分 05 秒 · 未评价识别/); page++) fireEvent.click(within(history).getByRole('button', { name: '下一页' }))
    expect(screen.getByText(/2 分 05 秒 · 未评价识别/)).toBeInTheDocument()
    expect(screen.getByText(/4 分 00 秒 \/ 3 分 00 秒 \/ 2 分 00 秒/)).toBeInTheDocument()
  })
})

it('shows telephone notes only for the actual telephone topic, not general phone or family topics', async () => {
  open('/speaking?book=latelier-a1&unit=8')
  expect(await screen.findByRole('button', { name: /补充讲解 · 打电话的常用说法/ })).toBeVisible()
  cleanup()
  open('/speaking?book=latelier-a1&unit=1')
  await screen.findByRole('heading', { name: '读材料，准备陈述' })
  expect(screen.queryByRole('button', { name: /打电话的常用说法/ })).not.toBeInTheDocument()
  cleanup()
  open('/speaking?mode=practice')
  await screen.findByRole('heading', { name: '读材料，准备陈述' })
  expect(screen.queryByRole('button', { name: /打电话的常用说法/ })).not.toBeInTheDocument()
})
