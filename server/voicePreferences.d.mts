export type VoiceService = 'local' | 'google'
export const VOICE_SERVICES: readonly VoiceService[]
export function isVoiceService(value: unknown): value is VoiceService
export const LOCAL_TRANSCRIPTION_LABEL: string
export const LOCAL_SPEECH_LABEL: string
export const GOOGLE_TRANSCRIBE_MODEL: string
export const GOOGLE_SPEECH_MODEL: string
export const GOOGLE_SPEECH_VOICE: string
export function transcriptionServiceOf(settings?: { transcriptionService?: unknown }): VoiceService
export function speechServiceOf(settings?: { speechService?: unknown }): VoiceService
export const LIVE_EXAMINER_MODEL: string
export function oralExaminerServiceOf(settings?: { oralExaminerService?: unknown }): VoiceService
