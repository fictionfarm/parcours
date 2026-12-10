/** What the guide can tell about one service: still looking, usable, or not (with the service's own reason). */
export type CheckState = 'checking' | 'ready' | 'unavailable'
export interface ServiceCheck {
  state: CheckState
  message?: string
}
/** The AI services, configured outside the app; the guide only reads their status. DeepSeek always does
    selection lookups and paragraph explanations; `generation` is the service chosen in 设置 › AI 服务 for
    drafting questions, corrections and redone explanations (Codex, DeepSeek or Claude), as the service says. */
export type ConnectionKind = 'deepseek' | 'generation'
export type GenerationServiceKind = 'codex' | 'deepseek' | 'claude' | 'openai' | 'gemini'
export interface GenerationCheck extends ServiceCheck {
  /** Which service the saved settings choose; unknown until the settings are read. */
  service?: GenerationServiceKind
}
export type CheckKind = ConnectionKind | 'speech' | 'transcription'
export interface TranscriptionModel {
  id: string
  label: string
  expectedBytes?: number
  recommended?: boolean
  installed: boolean
}
/** The service has no pause or resume: a download runs, fails, or is cancelled (which drops the partial file). */
export interface TranscriptionDownload {
  modelId: string
  state: 'downloading' | 'failed' | 'cancelled'
  progress: number
  message?: string
}
export interface TranscriptionCheck extends ServiceCheck {
  models: TranscriptionModel[]
  download: TranscriptionDownload | null
  /** A download or cancel request is on its way. */
  busy: boolean
  /** Why the last download or cancel request was refused. */
  actionError?: string
}
/** Where the main line begins (设置 › 学习记录 › 主线起点). */
export type StartLevel = 'A1' | 'A2' | 'B1' | 'B2'
export interface OnboardingSnapshot {
  connections: { deepseek: ServiceCheck; generation: GenerationCheck }
  speech: ServiceCheck
  transcription: TranscriptionCheck
  /** The saved start level, once the settings are read; absent means none saved (A1). */
  startLevel?: StartLevel
}
/** No method takes or returns a credential: the guide never collects keys. */
export interface OnboardingServices {
  /** Set by the preview stand-in, so the guide can say nothing is really connected or downloaded. */
  demo?: boolean
  getSnapshot: () => OnboardingSnapshot
  subscribe: (listener: () => void) => () => void
  /** Looks again at one service's status. */
  check: (kind: CheckKind) => void
  startDownload: (modelId: string) => void
  cancelDownload: () => void
  /** Saves the start level as a setting; no learning record is written or changed. */
  saveStartLevel: (level: StartLevel) => Promise<void>
  dispose: () => void
}
