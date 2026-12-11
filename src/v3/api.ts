import type { PruningDecision, PruningOverview } from '@/learn/pruning.mjs'
import type { MaterialAttempt, MaterialSubmission, MaterialPromptItem } from './materials/types'
import type { QuizStarted, QuizFinished } from '@/learn/unitQuiz.mjs'
import { importFrhelper } from './words/importStream'
import { requestListeningQuestions } from './listening/questionsStream'
import type { ExampleEvent, ExampleState, LiteratureExample } from '@/learn/examples.mjs'
import type { SourceRef } from '@/learn/sourceRef.mjs'
import type { WordInput, WordRecord } from '@/learn/words.mjs'
import type { LookupEvent, WordReview } from '@/learn/wordReviews.mjs'
import type { TenseReference } from './words/types'
// The new app's calls to the local service. Nothing here touches the old app's archive.
import type { CahiersArchiveIndex, CahiersArticleReading, SelectionTranslation } from '@/lib/api'
import type { TranslateServices } from './reading/SelectionTranslate'
import type { Attempt, AudioAnalysis, AudioAnalysisMode, Flag, FluencyInput, FluencyRecord, LearnRecords, LearnSettings, ListeningInput, ListeningRecord, ReadingInput, ReadingRecord, WritingInput, WritingRecord, WritingResult, SpeakingInput, SpeakingRecord, DebateResult } from './learn/types'
import type { BlindListening, ListeningBook, ListeningQuestions, ListeningRetellFeedback } from './learn/listening'
import type { MainlineEvent, SessionCandidates, SessionSelection } from '@/learn/coreSession.mjs'
import type { Textbook } from './textbook/types'
import type { AcfleItem } from '@/learn/acfle.mjs'
import type { BookItem } from '@/learn/books.mjs'
import type { Exam, ExamCatalogue, ExamResult, SectionCode, MockState, WritingEstimate, OralTranscript, OralFeedback, CriterionConfirmation } from './exams/types'
import type { LiveTicket, LiveTurn } from './exams/liveSession'

/** The local service said no: its message, and the HTTP status that says what kind of no
    (409: something is not set up yet). */
export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  constructor(message: string, status: number, code?: string) { super(message); this.status = status; this.code = code }
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw new Error('本机服务没有响应，请稍后再试。', { cause: error })
  }
  const payload = await response.json().catch(() => ({})) as { error?: string; code?: string }
  if (!response.ok) throw new ApiError(payload.error ?? `请求失败（${response.status}）。`, response.status, payload.code)
  return payload as T
}

export const materialApi = {
  prompt: (id: string, signal?: AbortSignal) => fetchJson<MaterialPromptItem>(`/api/material-prompts/item?id=${encodeURIComponent(id)}`, { signal }),
  submit: (input: MaterialSubmission) => fetchJson<MaterialAttempt>('/api/material-questions/attempt', { method: 'POST', body: JSON.stringify(input) }),
}

export const pruningApi = {
  overview: (signal?: AbortSignal) => fetchJson<PruningOverview>('/api/learn/pruning', { signal }),
  undo: (id: string) => fetchJson<PruningDecision>('/api/learn/pruning/undo', { method: 'POST', body: JSON.stringify({ id }) }),
}

export const learnApi = {
  records: () => fetchJson<LearnRecords>('/api/learn/records'),
  addAttempt: (attempt: Omit<Attempt, 'at'>) => fetchJson<Attempt>('/api/learn/attempts', { method: 'POST', body: JSON.stringify(attempt) }),
  addFlag: (flag: Omit<Flag, 'at'>) => fetchJson<Flag>('/api/learn/flags', { method: 'POST', body: JSON.stringify(flag) }),
  addFluency: (record: FluencyInput) => fetchJson<FluencyRecord>('/api/learn/fluency', { method: 'POST', body: JSON.stringify(record) }),
  attachFluencyAudioAnalysis: (sessionId: string, rep: number, audioAnalysis: AudioAnalysis) => fetchJson<FluencyRecord>('/api/learn/fluency/audio-analysis', { method: 'POST', body: JSON.stringify({ sessionId, rep, audioAnalysis }) }),
  addReading: (record: ReadingInput) => fetchJson<ReadingRecord>('/api/learn/reading', { method: 'POST', body: JSON.stringify(record), keepalive: record.kind === 'free' }),
  addListening: (record: ListeningInput) => fetchJson<ListeningRecord>('/api/learn/listening', { method: 'POST', body: JSON.stringify(record) }),
  addSpeaking: (record: SpeakingInput) => fetchJson<SpeakingRecord>('/api/learn/speaking', { method: 'POST', body: JSON.stringify(record) }),
  addWriting: (record: WritingInput) => fetchJson<WritingRecord>('/api/learn/writing', { method: 'POST', body: JSON.stringify(record) }),
  saveSettings: (settings: Partial<LearnSettings>) => fetchJson<LearnSettings>('/api/learn/settings', { method: 'PUT', body: JSON.stringify(settings) }),
}

export const examsApi = {
  // `redo` asks for a second opinion; the server picks the service saved in 设置 › AI 服务.
  writingEstimate: (activityId: string, redo = false) => fetchJson<WritingEstimate>('/api/learn/exams/writing-estimate', { method: 'POST', body: JSON.stringify({ activityId, ...(redo ? { redo } : {}) }) }),
  oralFeedback: (activityId: string, redo = false) => fetchJson<OralFeedback>('/api/learn/exams/oral-feedback', { method: 'POST', body: JSON.stringify({ activityId, ...(redo ? { redo } : {}) }) }),
  oralTranscribe: (activityId: string) => fetchJson<OralTranscript>('/api/learn/exams/oral-transcribe', { method: 'POST', body: JSON.stringify({ activityId }) }),
  oralTranscript: (activityId: string, text: string) => fetchJson<OralTranscript>('/api/learn/exams/oral-transcript', { method: 'POST', body: JSON.stringify({ activityId, text }) }),
  oralExam: (activityId: string) => fetchJson<{ at: string }>('/api/learn/exams/oral-exam', { method: 'POST', body: JSON.stringify({ activityId }) }),
  // The live examiner (设置 › 语音与朗读 › 口语考官): a single-use token for one connection to Google, then both sides as transcribed.
  oralLiveToken: (activityId: string, handle?: string) => fetchJson<LiveTicket>('/api/learn/exams/oral-live-token', { method: 'POST', body: JSON.stringify({ activityId, ...(handle ? { handle } : {}) }) }),
  oralLiveTranscript: (activityId: string, partId: string, turns: LiveTurn[]) => fetchJson<OralTranscript>('/api/learn/exams/oral-live-transcript', { method: 'POST', body: JSON.stringify({ activityId, partId, turns }) }),
  practiceRecording: (activityId: string, blob: Blob) => fetchJson<{ recording: string }>(`/api/learn/exams/practice-recording?activity=${encodeURIComponent(activityId)}`, { method: 'POST', body: blob, headers: { 'Content-Type': 'audio/wav' } }),
  mock: (mockId: string, signal?: AbortSignal) => fetchJson<MockState>(`/api/learn/exams/mock?mock=${encodeURIComponent(mockId)}`, { signal }),
  mockStart: (mockId: string, sourceRef: SourceRef) => fetchJson<MockState>('/api/learn/exams/mock-start', { method: 'POST', body: JSON.stringify({ mockId, sourceRef }) }),
  mockAction: (mockId: string, action: string, activityId?: string, answers?: Record<string, string>) => {
    const body = JSON.stringify({ mockId, action, activityId, answers })
    return fetchJson<MockState>('/api/learn/exams/mock-action', { method: 'POST', body, keepalive: action === 'draft' && new TextEncoder().encode(body).byteLength < 60_000 })
  },
  mockRecording: (mockId: string, blob: Blob) => fetchJson<{ recording: string }>(`/api/learn/exams/mock-recording?mock=${encodeURIComponent(mockId)}`, { method: 'POST', body: blob, headers: { 'Content-Type': 'audio/wav' } }),
  catalogue: (signal?: AbortSignal) => fetchJson<ExamCatalogue>('/api/exams', { signal }),
  exam: (id: string, signal?: AbortSignal) => fetchJson<Exam>(`/api/exams/${encodeURIComponent(id)}`, { signal }),
  result: (activityId: string, signal?: AbortSignal) => fetchJson<ExamResult>(`/api/learn/exams/result?activity=${encodeURIComponent(activityId)}`, { signal }),
  start: (input: { sourceRef: SourceRef; section: SectionCode; activityId: string; sessionId: string; timed: boolean }) => fetchJson<ExamResult>('/api/learn/exams/start', { method: 'POST', body: JSON.stringify(input) }),
  submit: (activityId: string, answers: Record<string, string>) => fetchJson<ExamResult>('/api/learn/exams/submit', { method: 'POST', body: JSON.stringify({ activityId, answers }) }),
  selfGrade: (activityId: string, itemId: string, points: number, confirmation?: CriterionConfirmation) => fetchJson<ExamResult>('/api/learn/exams/self-grade', { method: 'POST', body: JSON.stringify({ activityId, itemId, points, ...confirmation }) }),
}

export const mainlineApi = {
  quizStart: (sourceRef: SourceRef) => fetchJson<QuizStarted>('/api/learn/mainline/quiz-start', { method: 'POST', body: JSON.stringify({ sourceRef }) }),
  quizFinish: (activityId: string) => fetchJson<QuizFinished>('/api/learn/mainline/quiz-finish', { method: 'POST', body: JSON.stringify({ activityId }) }),
  catalogue: () => fetchJson<Textbook[]>('/api/learn/mainline/catalogue'),
  start: (input: { sourceRef: SourceRef; candidates: SessionCandidates; mode?: 'extra'; line?: string }) => fetchJson<SessionSelection>('/api/learn/mainline/start', { method: 'POST', body: JSON.stringify(input) }),
  add: (event: Exclude<MainlineEvent, SessionSelection>) => fetchJson<MainlineEvent>('/api/learn/mainline/events', { method: 'POST', body: JSON.stringify(event) }),
  sync: () => fetchJson<{ completed?: MainlineEvent }>('/api/learn/mainline/sync', { method: 'POST', body: '{}' }),
}

export const booksApi = {
  exercises: (book: string, unit: string) => fetchJson<BookItem[]>(`/api/books/exercises?unit=${encodeURIComponent(`${book}:${unit}`)}`),
  exercise: (id: string) => fetchJson<BookItem>(`/api/books/exercises/${encodeURIComponent(id)}`),
}

export const acfleApi = {
  exercises: (book: string, unit: string) => fetchJson<AcfleItem[]>(`/api/acfle/exercises?unit=${encodeURIComponent(`${book}:${unit}`)}`),
}

export const listeningApi = {
  catalogue: (signal?: AbortSignal) => fetchJson<ListeningBook[]>('/api/listening/catalogue', { signal }),
  material: (textbook: string, media: string, signal?: AbortSignal) => fetchJson<BlindListening>(`/api/listening/material?${new URLSearchParams({ textbook, media })}`, { signal }),
  /** What the next free pick would be, without choosing it: the server writes nothing (`preview=1`). */
  preview: (signal?: AbortSignal) => fetchJson<BlindListening>('/api/listening/next?preview=1', { signal }),
  /** A programme's recent episodes, newest first, as its RFI feed lists them. */
  episodes: (sourceId: string, signal?: AbortSignal) => fetchJson<{ episodes: RadioEpisode[] }>(`/api/listening/episodes?${new URLSearchParams({ source: sourceId })}`, { signal }).then((result) => result.episodes),
  next: (sourceId?: string, signal?: AbortSignal, activityId?: string, episodeId?: string) => {
    const params = new URLSearchParams()
    if (sourceId) params.set('source', sourceId)
    if (sourceId && episodeId) params.set('episode', episodeId)
    if (activityId) params.set('activity', activityId)
    return fetchJson<BlindListening>(`/api/listening/next${params.size ? `?${params}` : ''}`, { signal })
  },
  replayMaterial: (key: string, signal?: AbortSignal) => fetchJson<BlindListening>(`/api/listening/replay-material?${new URLSearchParams({ key })}`, { signal }),
  questionOptions: (material: BlindListening, signal?: AbortSignal) => fetchJson<{ previousKey?: string; estimatedSeconds: number; reasoningEffort?: string }>(`/api/listening/options?${new URLSearchParams(material.textbook ? { textbook: material.textbook, media: material.media! } : { sourceId: material.source.id, episodeId: material.episode.id })}`, { signal }),
  questions: requestListeningQuestions,
  cachedQuestions: (key: string, signal?: AbortSignal) => fetchJson<ListeningQuestions>(`/api/listening/questions?${new URLSearchParams({ key })}`, { signal }),
  retell: (cacheKey: string, text: string, signal?: AbortSignal) => fetchJson<ListeningRetellFeedback>('/api/listening/retell', { method: 'POST', signal, body: JSON.stringify({ cacheKey, text }) }),
  feedback: (id: string, signal?: AbortSignal) => fetchJson<ListeningRetellFeedback>(`/api/listening/retell?${new URLSearchParams({ id })}`, { signal }),
  attachRetell: (sessionId: string, feedbackId: string) => fetchJson<ListeningRecord>('/api/learn/listening/retell', { method: 'POST', body: JSON.stringify({ sessionId, feedbackId }) }),
  transcript: (pageUrl: string, signal?: AbortSignal) => fetchJson<{ transcript: string }>('/api/listening/transcript', { method: 'POST', signal, body: JSON.stringify({ url: pageUrl }) }),
}

export const libraryApi = {
  /** `preview` asks for today's article without counting it as opened (a cover on 今天, not a reading). */
  cahiersDaily: (date: string, preview = false) => fetchJson<CahiersArticleReading & { date: string }>(`/api/library/cahiers/daily?date=${encodeURIComponent(date)}${preview ? '&preview=1' : ''}`),
  cahiersArticle: (id: string) => fetchJson<CahiersArticleReading>(`/api/library/cahiers/article?id=${encodeURIComponent(id)}`),
  cahiersIndex: () => fetchJson<CahiersArchiveIndex>('/api/library/cahiers/index'),
}

export interface BackupExport { path: string; name: string; bytes: number }
/** `books` only when the backup carries 书库 (then 书库 is replaced too); an older backup leaves 书库 alone. */
export interface RestoreCounts { attempts: number; listening: number; reading: number; writing: number; speaking: number; fluency: number; words: number; exams: number; books?: number }
/** `backupAtFrom`: the time comes from the exported file name, or else from the newest file inside. */
export interface RestorePreview { id: string; fileName: string; backupAt: string; backupAtFrom: 'name' | 'files'; counts: RestoreCounts; current: RestoreCounts | null }
export interface RestoreResult { restored: true; safetyBackup: { name: string; path: string } | null; previous: string | null; counts: RestoreCounts; library?: { restored: true; books: number; previous: string | null } | null }
export interface ResetResult { reset: true; safetyBackup: { name: string; path: string } | null; previous: string | null }
/** The sentence typed three times before the records are wiped (server/learnRestore.mjs checks it again). */
export const RESET_PHRASE = "Je suis d'accord"
export const RESET_PHRASE_TIMES = 3
const foldPhrase = (value: string) => value.normalize('NFC').trim().replace(/[’ʼ`´]/gu, "'").replace(/\s+/gu, ' ').toLowerCase()
export const isResetPhrase = (value: string) => foldPhrase(value) === foldPhrase(RESET_PHRASE)
export const MAX_RESTORE_BYTES = 1024 * 1024 * 1024
/** After a restore the whole app starts again from 今天, so nothing shows the replaced records. */
export const appReload = { toRoot: () => { window.location.replace('/') } }
export interface CahiersRefresh { added: { title: string; articles: number }[]; failed: { fileName: string; title: string; message: string }[]; known: number }
/** 设置: the learning folder, backups, Google Drive and the magazine index. */
export const settingsApi = {
  revealLearnFolder: (target: 'records' | 'backup' = 'records') => fetchJson<{ path: string }>('/api/learn/folder/reveal', { method: 'POST', body: JSON.stringify({ target }) }),
  exportBackup: () => fetchJson<BackupExport>('/api/learn/backup', { method: 'POST' }),
  /** 从备份恢复 (server/learnRestore.mjs): upload the zip, then confirm or cancel the staged copy. */
  prepareRestore: (file: File) => fetchJson<RestorePreview>('/api/learn/restore', {
    method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream', 'X-Parcours-File-Name': encodeURIComponent(file.name) },
  }),
  confirmRestore: (id: string) => fetchJson<RestoreResult>('/api/learn/restore/confirm', { method: 'POST', body: JSON.stringify({ id }) }),
  cancelRestore: (id: string) => fetchJson<{ cancelled: true }>('/api/learn/restore/cancel', { method: 'POST', body: JSON.stringify({ id }) }),
  /** 从零开始 (learnRestore.reset): the records are exported, the folder is renamed beside itself, an empty one takes its place. */
  resetLearning: (phrases: string[]) => fetchJson<ResetResult>('/api/learn/reset', { method: 'POST', body: JSON.stringify({ phrases }) }),
  refreshCahiers: () => fetchJson<CahiersRefresh>('/api/library/cahiers/refresh', { method: 'POST' }),
}

export type ExplanationProvider = 'deepseek' | 'codex' | 'claude' | 'openai' | 'gemini'
/** `redo`: a flagged paragraph, redone by the service chosen in 设置 instead of the ordinary DeepSeek flash explanation. */
export interface ParagraphExplanation { provider: ExplanationProvider; cacheKey: string; redo?: boolean; meaningZh: string; notes: { fr: string; zh: string }[] }
/** A marked paragraph would be redone by Codex, which the app no longer offers: nothing is sent (ai/CodexRetired.tsx). */
export class CodexRetiredError extends Error {
  constructor() { super('以前选的 Codex 不再提供。') }
}
export async function explainParagraph(text: string, context: string, signal?: AbortSignal, onProvider?: (provider: ExplanationProvider, redo?: boolean) => void) {
  // Resolve the saved choice before generation so a reopened reader also shows the right waiting message.
  const status = await fetchJson<Pick<ParagraphExplanation, 'provider' | 'cacheKey' | 'redo'>>('/api/reading/explain/status', {
    method: 'POST', signal, body: JSON.stringify({ text }),
  })
  signal?.throwIfAborted()
  if (status.provider === 'codex') throw new CodexRetiredError()
  onProvider?.(status.provider, status.redo)
  return fetchJson<ParagraphExplanation>('/api/reading/explain', { method: 'POST', signal, body: JSON.stringify({ text, context }) })
}

export interface CodexStatus {
  reachable: boolean
  message?: string
  reasoningEfforts?: string[]
}

export const codexStatus = () => fetchJson<CodexStatus>('/api/ai/codex/status')

export interface ReadingProviderStatus { configured: boolean; model: string; message: string }
export const readingProviderStatus = () => fetchJson<ReadingProviderStatus>('/api/ai/reading/status')

/** Keychain presence for each drafting option; checked locally, no model request. */
export interface GenerationServicesStatus {
  deepseek: ClaudeKeyStatus
  claude: ClaudeKeyStatus
  /** Absent only from a server older than these two services. */
  openai?: ClaudeKeyStatus
  gemini?: ClaudeKeyStatus
}
/** The services whose key is pasted in 设置 or the guide. */
export type KeyedService = 'deepseek' | 'claude' | 'openai' | 'gemini'
/** `scope`: the key in use is this profile's own Keychain item, or the one shared by every profile (saved before keys were per profile). `profile`: this profile in words (« 正式档案 »). */
/** `fixed` (DeepSeek only): the key comes from a place that outranks a pasted one (a Keychain item set up outside the app, or the environment), named in words; no field is offered then. */
export interface ClaudeKeyStatus { configured: boolean; message?: string; scope?: 'profile' | 'shared'; profile?: string; fixed?: string }
export const generationServicesStatus = () => fetchJson<GenerationServicesStatus>('/api/ai/generation/status')
/** The key goes to the login Keychain and is never sent back; 检查连接 is the only request to Claude here. */
const keyApi = (service: KeyedService) => ({
  saveKey: async (key: string) => {
    const result = await fetchJson<ClaudeKeyStatus>(`/api/ai/${service}/key`, { method: 'POST', body: JSON.stringify({ key }) })
    if (service === 'gemini' && typeof window !== 'undefined') window.dispatchEvent(new Event('parcours:audio-status-changed'))
    return result
  },
  removeKey: async () => {
    const result = await fetchJson<ClaudeKeyStatus>(`/api/ai/${service}/key`, { method: 'DELETE' })
    if (service === 'gemini' && typeof window !== 'undefined') window.dispatchEvent(new Event('parcours:audio-status-changed'))
    return result
  },
  check: () => fetchJson<{ ok: boolean; message: string }>(`/api/ai/${service}/check`, { method: 'POST' }),
})
export const keyApis: Record<KeyedService, ReturnType<typeof keyApi>> = { deepseek: keyApi('deepseek'), claude: keyApi('claude'), openai: keyApi('openai'), gemini: keyApi('gemini') }
export const claudeApi = keyApis.claude

/** `onDemand`: the learner clicked to hear this text. Only then may the server use Google when it is chosen in
    设置 › 语音与朗读; automatic reading and prefetching leave it out and are read on this Mac. */
export async function frenchSpeech(text: string, speed = 1, signal?: AbortSignal, onDemand = false): Promise<Blob> {
  let response: Response
  try {
    response = await fetch('/api/speech/french', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, speed, ...(onDemand ? { onDemand } : {}) }) })
  } catch (error) {
    throw new Error('本机朗读服务没有响应。', { cause: error })
  }
  if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? '朗读失败。')
  return response.blob()
}

/** Selection translation uses DeepSeek flash; Codex effort settings do not apply here. */
export function translateServices(startLookup?: () => () => void): TranslateServices {
  return {
    translate: async (input, signal) => {
      const completed = startLookup?.()
      const result = await fetchJson<SelectionTranslation>('/api/translate/selection', {
        method: 'POST', signal, body: JSON.stringify(input),
      })
      if (!signal?.aborted) completed?.()
      return result
    },
    speak: (text) => frenchSpeech(text, 1, undefined, true),
  }
}

export const writingApi = {
  /** `redo` asks for a second opinion; the server picks the service saved in 设置 › AI 服务. */
  correct: (consigne: string, text: string, redo: boolean, reasoningEffort?: string, signal?: AbortSignal) =>
    fetchJson<WritingResult>('/api/writing/correct', { method: 'POST', signal, body: JSON.stringify({ consigne, text, ...(redo ? { redo } : {}), reasoningEffort }) }),
}

export interface TranscriptionStatus {
  engine: { available: boolean; message?: string };
  models: { id: string; label: string; description: string; installed: boolean; recommended: boolean; expectedBytes: number }[];
  download: { modelId: string; state: string; receivedBytes: number; totalBytes?: number; error?: string } | null
}
export interface AudioAnalysisStatus {
  configured: boolean
  provider: 'gemini'
  model: string
  maxSeconds: number
  maxBytes: number
  message: string
}
export interface AudioAnalysisRequest {
  blob: Blob
  mode: AudioAnalysisMode
  referenceText?: string
  prompt?: string
}
async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer())
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(new Error('无法读取录音数据。'))
    reader.readAsArrayBuffer(blob)
  })
}
function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}
export const audioAnalysisApi = {
  status: (signal?: AbortSignal) => fetchJson<AudioAnalysisStatus>('/api/audio/status', { signal }),
  analyze: async (input: AudioAnalysisRequest, signal?: AbortSignal): Promise<AudioAnalysis> => {
    const bytes = await blobBytes(input.blob)
    signal?.throwIfAborted()
    return fetchJson<AudioAnalysis>('/api/audio/analyze', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        audioBase64: bytesToBase64(bytes),
        mimeType: input.blob.type || 'audio/wav',
        mode: input.mode,
        ...(input.referenceText ? { referenceText: input.referenceText } : {}),
        ...(input.prompt ? { prompt: input.prompt } : {}),
      }),
    })
  },
}

export const speakingApi = {
  status: (signal?: AbortSignal) => fetchJson<TranscriptionStatus>('/api/transcription/status', { signal }),
  download: (modelId: string) => fetchJson('/api/transcription/models/download', { method: 'POST', body: JSON.stringify({ modelId }) }),
  cancelDownload: () => fetchJson('/api/transcription/models/download', { method: 'DELETE' }),
  transcribe: (wav: Blob, signal?: AbortSignal) => fetchJson<{ text: string; modelId?: string; truncated?: boolean; noSpeech?: boolean }>('/api/speaking/transcribe', {
    method: 'POST', body: wav, headers: { 'Content-Type': 'audio/wav' }, signal,
  }),
  debate: (document: string, question: string, transcript: string, signal?: AbortSignal) => fetchJson<DebateResult>('/api/speaking/debate', {
    method: 'POST', body: JSON.stringify({ document, question, transcript }), signal,
  }),
}

async function changeWords<T>(url: string, method: string, payload?: unknown): Promise<T> {
  const result = await fetchJson<T>(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) })
  window.dispatchEvent(new Event('parcours:words-changed'))
  return result
}
export const wordsApi = {
  list: () => fetchJson<WordRecord[]>('/api/learn/words'),
  add: (word: WordInput) => changeWords<WordRecord>('/api/learn/words', 'POST', word),
  patch: (id: string, patch: Partial<WordInput>) => changeWords<WordRecord>(`/api/learn/words/${encodeURIComponent(id)}`, 'PATCH', patch),
  remove: (id: string) => changeWords<{ deleted: boolean }>(`/api/learn/words/${encodeURIComponent(id)}`, 'DELETE'),
  /** 查两次进复习: every word lookup is recorded; the second (another place or another day) files the word and queues it. */
  lookup: (lookup: Omit<LookupEvent, 'at'>) => changeWords<{ lookups: number; review?: WordReview }>('/api/learn/words/lookups', 'POST', lookup),
  importFrhelper,
}
export const frhelperApi = {
  status: () => fetchJson<{ available: boolean }>('/api/external/frhelper/status'),
  open: (word: string) => fetchJson<{ opened: boolean }>('/api/external/frhelper', { method: 'POST', body: JSON.stringify({ word }) }),
}
export const referenceApi = { tenses: () => fetchJson<TenseReference[]>('/api/reference/tenses') }

export interface TextOverride { key: string; sourceRef: SourceRef; original: string; text: string; accuracy: 'ocr-verified'; at: string }
export const overridesApi = {
  list: (key: string) => fetchJson<TextOverride[]>(`/api/content/overrides?key=${encodeURIComponent(key)}`),
  save: (input: { sourceRef: SourceRef; original: string; text: string; accuracy: string }) => fetchJson<TextOverride>('/api/content/overrides', { method: 'POST', body: JSON.stringify(input) }),
}
export const examplesApi = {
  list: () => fetchJson<ExampleState>('/api/learn/examples'),
  add: async (event: ExampleEvent) => {
    const saved = await fetchJson<ExampleEvent>('/api/learn/examples', { method: 'POST', body: JSON.stringify(event) })
    window.dispatchEvent(new Event('parcours:examples-changed'))
    return saved
  },
  daily: (date: string, sessionId: string, fallback?: LiteratureExample) => fetchJson<ExampleState>('/api/learn/examples/daily', {
    method: 'POST', body: JSON.stringify({ date, sessionId, at: new Date().toISOString(), fallback, mainline: true }),
  }),
}

export interface RadioEpisode { id: string; title: string; publishedAt?: string; duration?: string; practiced: boolean }
