import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import { RecordsContext } from '../learn/recordsContext'
import type { AudioAnalysis, FluencyInput, LearnRecords, SpeakingInput } from '../learn/types'
import { PlayerProvider } from '../shell/PlayerProvider'
import { StepProvider } from '../shell/StepProvider'
import { FluencyPage } from '../pages/Fluency'
import { RetellPage } from '../pages/Retell'
import { SpeakingPage } from '../pages/Speaking'
import { SettingsPage } from '../pages/Settings'
import { AudioAnalysisPanel } from './AudioAnalysisPanel'
import { startSpeechRecorder, type RecordedSpeech } from './recorder'

vi.mock('./recorder', () => ({ startSpeechRecorder: vi.fn() }))

const sampleAnalysis: AudioAnalysis = {
  transcript: 'Bonjour, euh, je vais au marché.',
  wordsPerMinute: 108,
  pauses: { count: 2, longestSeconds: 1.2, fillers: ['euh'] },
  pronunciation: [{ word: 'marché', heard: 'marche', expected: 'maʁ.ʃe', noteZh: '词尾 é 要发清晰。' }],
  referenceDiffs: [
    { kind: 'omitted', expected: 'ce matin', actual: '' },
    { kind: 'added', expected: '', actual: 'euh' },
    { kind: 'misread', expected: 'boulangerie', actual: 'boucherie' },
  ],
  suggestionsZh: ['放慢语速，把词尾元音发完整。', '先跟读两遍再连起来说。'],
  model: 'gemini-4-carbon',
  analyzedAt: '2026-12-09T12:00:00.000Z',
}

const readyStatus: api.AudioAnalysisStatus = {
  configured: true,
  provider: 'gemini',
  model: 'gemini-4-carbon',
  maxSeconds: 420,
  maxBytes: 14 * 1024 * 1024,
  message: '已找到 Gemini 密钥。',
}

const missingStatus: api.AudioAnalysisStatus = {
  configured: false,
  provider: 'gemini',
  model: 'gemini-4-carbon',
  maxSeconds: 420,
  maxBytes: 14 * 1024 * 1024,
  message: '还没有 Gemini 密钥，请在「设置 › AI 服务」粘贴 Gemini 密钥后再分析录音。',
}

const takeBlob = () => new Blob(['wav-bytes'], { type: 'audio/wav' })
const recordedAudio = (): RecordedSpeech => ({
  wav: takeBlob(),
  playback: takeBlob(),
  durationMs: 2000,
  metrics: { durationMs: 2000, voicedMs: 1500, pauseCount: 1, pauseRatio: 0.2 },
})

function PanelHarness({ blob = takeBlob(), mode = 'shadow' as const, referenceText = 'Bonjour, je vais au supermarché ce matin.', onSaved }: {
  blob?: Blob; mode?: 'shadow' | 'reread' | 'retell' | 'speaking'; referenceText?: string; onSaved?: (value: AudioAnalysis) => void
}) {
  const [analysis, setAnalysis] = useState<AudioAnalysis>()
  return <AudioAnalysisPanel blob={blob} mode={mode} referenceText={referenceText} analysis={analysis}
    onAnalysis={(value) => { setAnalysis(value); onSaved?.(value) }} />
}

beforeEach(() => {
  HTMLElement.prototype.scrollTo = vi.fn()
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() }))
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.mocked(startSpeechRecorder).mockReset().mockImplementation(() => Promise.resolve({
    stop: vi.fn().mockResolvedValue(recordedAudio()),
    cancel: vi.fn(),
    level: () => 0,
  }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('AudioAnalysisPanel', () => {
  it('shows a clear settings entry without an error alert when no Gemini key is configured, and updates after saving a key', async () => {
    const statusSpy = vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValueOnce(missingStatus).mockResolvedValueOnce(readyStatus)
    const analyzeSpy = vi.spyOn(api.audioAnalysisApi, 'analyze')
    render(<PanelHarness />)

    const link = await screen.findByRole('link', { name: '到设置填写 Gemini 密钥' })
    expect(link).toHaveAttribute('href', '#/settings')
    expect(screen.getByText(/填了 Gemini 密钥才能分析/u)).toBeInTheDocument()
    expect(screen.getByText(/录音会发给 Google/u)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /分析录音/u })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(analyzeSpy).not.toHaveBeenCalled()

    act(() => { window.dispatchEvent(new Event('parcours:audio-status-changed')) })
    expect(await screen.findByRole('button', { name: '分析录音' })).toBeEnabled()
    expect(statusSpy).toHaveBeenCalledTimes(2)
  })

  it('sends audio only when clicked and renders transcription, pace, pauses, pronunciation, diffs and suggestions in place', async () => {
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue(readyStatus)
    const analyzeSpy = vi.spyOn(api.audioAnalysisApi, 'analyze').mockResolvedValue(sampleAnalysis)
    const onSaved = vi.fn()
    render(<PanelHarness onSaved={onSaved} />)

    const button = await screen.findByRole('button', { name: '分析录音' })
    await waitFor(() => expect(button).toBeEnabled())
    expect(screen.getByText('点后录音会发给 Google。')).toBeInTheDocument()
    expect(analyzeSpy).not.toHaveBeenCalled()

    fireEvent.click(button)
    expect(await screen.findByText('108 词/分钟')).toBeInTheDocument()
    expect(analyzeSpy).toHaveBeenCalledOnce()
    expect(onSaved).toHaveBeenCalledWith(sampleAnalysis)
    expect(screen.getByText('2 次')).toBeInTheDocument()
    expect(screen.getByText('1.2 秒')).toBeInTheDocument()
    expect(screen.getByText('Bonjour, euh, je vais au marché.')).toBeInTheDocument()
    expect(screen.getByText('marché')).toBeInTheDocument()
    expect(screen.getByText('maʁ.ʃe')).toBeInTheDocument()
    expect(screen.getByText('漏读')).toBeInTheDocument()
    expect(screen.getByText('加读')).toBeInTheDocument()
    expect(screen.getByText('读错')).toBeInTheDocument()
    expect(screen.getByText('放慢语速，把词尾元音发完整。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新分析录音' })).toBeEnabled()
  })

  it('renders nullable and empty uncertain fields honestly without crashing', async () => {
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue(readyStatus)
    vi.spyOn(api.audioAnalysisApi, 'analyze').mockResolvedValue({
      transcript: null,
      wordsPerMinute: null,
      pauses: null,
      pronunciation: [],
      referenceDiffs: null,
      suggestionsZh: [],
      model: 'gemini-4-carbon',
      analyzedAt: '2026-12-09T12:00:00.000Z',
    })
    render(<PanelHarness mode="speaking" referenceText="" />)
    const button = await screen.findByRole('button', { name: '分析录音' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByText('未能可靠转写出这段录音。')).toBeInTheDocument()
    expect(screen.getAllByText('未确定')).toHaveLength(4)
    expect(screen.getByText('未发现明显影响理解的发音问题。')).toBeInTheDocument()
    expect(screen.queryByText('与原文差异')).not.toBeInTheDocument()
    expect(screen.getByText('本次没有把握给出具体练习建议。')).toBeInTheDocument()
  })

  it.each([
    ['missing_key', 503, '还没有 Gemini 密钥，请在「设置 › AI 服务」粘贴 Gemini 密钥后再分析录音。', true],
    ['invalid_key', 401, 'Gemini 密钥无效或没有使用权限，请在「设置 › AI 服务」移除后重新粘贴。', true],
    ['quota_exceeded', 429, 'Gemini 账户额度不足或已达用量上限，请在 Google AI Studio 检查额度后重试。', false],
    ['audio_too_long', 413, '录音超过 7 分钟上限，请分段录音后再分析。', false],
    ['unsupported_format', 415, '录音格式不支持：需要应用录制的 WAVE（PCM）音频。', false],
    ['network_error', 502, '无法连接 Google Gemini，请检查网络后重试。', false],
    ['invalid_response', 502, 'Gemini 返回的分析结果格式不对，请重试。', false],
  ])('displays distinct error feedback for %s and allows retrying', async (code, status, message, showsSettings) => {
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue(readyStatus)
    const analyzeSpy = vi.spyOn(api.audioAnalysisApi, 'analyze')
      .mockRejectedValueOnce(new api.ApiError(message, status, code))
      .mockResolvedValueOnce(sampleAnalysis)
    render(<PanelHarness />)

    const button = await screen.findByRole('button', { name: '分析录音' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    if (showsSettings) expect(screen.getByRole('link', { name: '到设置检查 Gemini 密钥' })).toHaveAttribute('href', '#/settings')
    else expect(screen.queryByRole('link', { name: '到设置检查 Gemini 密钥' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试分析录音' }))
    expect(await screen.findByText('108 词/分钟')).toBeInTheDocument()
    expect(analyzeSpy).toHaveBeenCalledTimes(2)
  })

  it('aborts an in-flight request when the recording changes and ignores late responses', async () => {
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue(readyStatus)
    let resolveFirst!: (value: AudioAnalysis) => void
    const analyzeSpy = vi.spyOn(api.audioAnalysisApi, 'analyze').mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
    const onSaved = vi.fn()
    const first = takeBlob(), second = takeBlob()
    const { rerender } = render(<PanelHarness blob={first} onSaved={onSaved} />)

    const button = await screen.findByRole('button', { name: '分析录音' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    const firstSignal = analyzeSpy.mock.calls[0][1]
    rerender(<PanelHarness blob={second} onSaved={onSaved} />)
    expect(firstSignal?.aborted).toBe(true)
    await act(async () => { resolveFirst(sampleAnalysis); await Promise.resolve() })
    expect(onSaved).not.toHaveBeenCalled()
  })
})

describe('page integration with learning records and settings', () => {
  const emptyRecords = (): LearnRecords => ({
    directory: '/tmp/audio-analysis-ui',
    settings: {},
    attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [],
  })

  function renderPage(path: string, {
    recordFluency = vi.fn<(record: FluencyInput) => Promise<void>>().mockResolvedValue(undefined),
    attachFluencyAudioAnalysis = vi.fn<(sessionId: string, rep: number, analysis: AudioAnalysis) => Promise<void>>().mockResolvedValue(undefined),
    recordSpeaking = vi.fn<(record: SpeakingInput) => Promise<void>>().mockResolvedValue(undefined),
  }: {
    recordFluency?: (record: FluencyInput) => Promise<void>
    attachFluencyAudioAnalysis?: (sessionId: string, rep: number, analysis: AudioAnalysis) => Promise<void>
    recordSpeaking?: (record: SpeakingInput) => Promise<void>
  } = {}) {
    return render(<PlayerProvider><MemoryRouter initialEntries={[path]}>
      <RecordsContext.Provider value={{
        records: emptyRecords(),
        recordFluency, attachFluencyAudioAnalysis, recordSpeaking,
        recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(),
        recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), flagItem: vi.fn(),
        saveSettings: vi.fn(), flush: vi.fn(), reload: vi.fn(),
      }}><StepProvider><Routes>
        <Route path="/fluency" element={<FluencyPage />} />
        <Route path="/retell" element={<RetellPage />} />
        <Route path="/speaking" element={<SpeakingPage />} />
        <Route path="/practice/fluency" element={<p>流利度列表</p>} />
        <Route path="/practice/output" element={<p>输出列表</p>} />
      </Routes></StepProvider></RecordsContext.Provider>
    </MemoryRouter></PlayerProvider>)
  }

  it('Retell saves per-round audio analysis inside RetellRecord only after explicit click', async () => {
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue(readyStatus)
    const retellAnalysis = { ...sampleAnalysis, referenceDiffs: null }
    const analyzeSpy = vi.spyOn(api.audioAnalysisApi, 'analyze').mockResolvedValue(retellAnalysis)
    const recordFluency = vi.fn<(record: FluencyInput) => Promise<void>>().mockResolvedValue(undefined)
    renderPage('/retell', { recordFluency })

    fireEvent.click(await screen.findByRole('checkbox', { name: '录音，方便本次回放' }))
    fireEvent.click(screen.getByRole('button', { name: '开始三轮复述' }))
    for (let i = 0; i < 3; i += 1) {
      fireEvent.click(await screen.findByRole('button', { name: '开始' }))
      fireEvent.click(await screen.findByRole('button', { name: '提前结束' }))
    }
    await screen.findByRole('heading', { name: '4/3/2 复述小结' })
    expect(analyzeSpy).not.toHaveBeenCalled()

    const button = await screen.findByRole('button', { name: '分析录音（第 1 轮）' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByText('108 词/分钟')).toBeInTheDocument()
    expect(analyzeSpy).toHaveBeenCalledOnce()
    expect(analyzeSpy.mock.calls[0][0].mode).toBe('retell')
    expect(analyzeSpy.mock.calls[0][0].referenceText).toBeTruthy()
    expect(analyzeSpy.mock.calls[0][1]).toBeInstanceOf(AbortSignal)

    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() => expect(recordFluency).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'retell',
      audioAnalyses: [{ round: 1, analysis: retellAnalysis }],
    })))
  })

  it('Fluency shadow records and analyzes a sentence, then persists audioAnalyses with ShadowRecord', async () => {
    vi.spyOn(api, 'frenchSpeech').mockResolvedValue(takeBlob())
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue(readyStatus)
    const analyzeSpy = vi.spyOn(api.audioAnalysisApi, 'analyze').mockResolvedValue(sampleAnalysis)
    const recordFluency = vi.fn<(record: FluencyInput) => Promise<void>>().mockResolvedValue(undefined)
    renderPage('/fluency?mode=shadow', { recordFluency })

    fireEvent.click(await screen.findByRole('button', { name: '录音跟读' }))
    fireEvent.click(await screen.findByRole('button', { name: '停止录音' }))
    const button = await screen.findByRole('button', { name: '分析录音' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByText('108 词/分钟')).toBeInTheDocument()
    expect(analyzeSpy).toHaveBeenCalledOnce()
    expect(analyzeSpy.mock.calls[0][0].mode).toBe('shadow')
    expect(analyzeSpy.mock.calls[0][0].referenceText).toBeTruthy()
    expect(analyzeSpy.mock.calls[0][1]).toBeInstanceOf(AbortSignal)

    while (screen.queryByRole('button', { name: '下一句' })) {
      fireEvent.click(screen.getByRole('button', { name: '下一句' }))
    }
    fireEvent.click(screen.getByRole('button', { name: '完成跟读' }))
    await waitFor(() => expect(recordFluency).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'shadow',
      audioAnalyses: [{ sentenceIndex: 0, analysis: sampleAnalysis }],
    })))
  })

  it('Fluency reread records a pass and attaches Gemini audio analysis to the saved repetition', async () => {
    vi.spyOn(api, 'frenchSpeech').mockResolvedValue(takeBlob())
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue(readyStatus)
    vi.spyOn(api.audioAnalysisApi, 'analyze').mockResolvedValue(sampleAnalysis)
    const recordFluency = vi.fn<(record: FluencyInput) => Promise<void>>().mockResolvedValue(undefined)
    const attachFluencyAudioAnalysis = vi.fn<(sessionId: string, rep: number, analysis: AudioAnalysis) => Promise<void>>().mockResolvedValue(undefined)
    renderPage('/fluency?mode=reread', { recordFluency, attachFluencyAudioAnalysis })

    fireEvent.click(screen.getByRole('checkbox', { name: '录音，方便回放和分析' }))
    fireEvent.click(screen.getByRole('button', { name: '开始计时' }))
    fireEvent.click(await screen.findByRole('button', { name: '读完了' }))
    await waitFor(() => expect(recordFluency).toHaveBeenCalledWith(expect.objectContaining({ kind: 'reread', rep: 1 })))

    const button = await screen.findByRole('button', { name: '分析录音（第 1 遍）' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByText('108 词/分钟')).toBeInTheDocument()
    await waitFor(() => expect(attachFluencyAudioAnalysis).toHaveBeenCalledWith(expect.any(String), 1, sampleAnalysis))
  })

  it('Speaking analyzes the statement recording on click and saves it inside SpeakingRecord', async () => {
    vi.spyOn(api.speakingApi, 'transcribe').mockResolvedValue({ text: 'Je suis pour.' })
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue(readyStatus)
    const speakingAnalysis = { ...sampleAnalysis, referenceDiffs: null }
    vi.spyOn(api.audioAnalysisApi, 'analyze').mockResolvedValue(speakingAnalysis)
    const recordSpeaking = vi.fn<(record: SpeakingInput) => Promise<void>>().mockResolvedValue(undefined)
    renderPage('/speaking?mode=practice', { recordSpeaking })

    fireEvent.click(await screen.findByRole('button', { name: '准备好了，开始陈述' }))
    fireEvent.click(screen.getByRole('button', { name: '开始录音' }))
    fireEvent.click(await screen.findByRole('button', { name: '停止' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: '陈述文字' })).toBeEnabled())

    const button = await screen.findByRole('button', { name: '分析录音' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByText('108 词/分钟')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '跳过分析和追问' }))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() => expect(recordSpeaking).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'debate',
      audioAnalysis: speakingAnalysis,
    })))
  })

  it('Settings AI section states that recording analysis uses Gemini and sends audio only on click', async () => {
    vi.spyOn(api.speakingApi, 'status').mockResolvedValue({ engine: { available: true }, models: [], download: null })
    vi.spyOn(api, 'readingProviderStatus').mockResolvedValue({ configured: true, model: 'deepseek-flash', message: '已找到密钥' })
    vi.spyOn(api, 'generationServicesStatus').mockResolvedValue({
      deepseek: { configured: true, message: '已找到密钥' },
      claude: { configured: false, message: '还没有 Claude 密钥' },
      gemini: { configured: false, message: '还没有 Gemini 密钥' },
    })
    render(<RecordsContext.Provider value={{
      records: emptyRecords(),
      recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
      recordWriting: vi.fn(), recordSpeaking: vi.fn(), recordMaterialAttempt: vi.fn(),
      recordAttempt: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), flush: vi.fn(), reload: vi.fn(),
    }}><SettingsPage /></RecordsContext.Provider>)

    expect(await screen.findByText('录音分析')).toBeInTheDocument()
    expect(screen.getByText('录音分析用 Gemini，录音只在点「分析录音」时发送。')).toBeInTheDocument()
  })
})
