// 设置 › 语音与朗读: whether the learner's own recordings are transcribed, and clicked French read aloud,
// on this Mac or by Google (Gemini API, the learner's own key). 用户 2026-12-11 定：默认本机；
// Google 只在用户自己改选后才用，失败时报错，不回退到本机。Shared by the server and the interface.

export const VOICE_SERVICES = ['local', 'google']
export const isVoiceService = (value) => VOICE_SERVICES.includes(value)

/** The one local transcription model offered (server/transcription.mjs). */
export const LOCAL_TRANSCRIPTION_LABEL = 'Whisper large-v3-turbo'
/** The bundled local voice (models/tts/qwen3-tts-1.7b-fr). */
export const LOCAL_SPEECH_LABEL = 'Qwen3-TTS'
/** Gemini API transcription model; docs read 2026-12-11 (aistudio.google.com/docs/transcribe, changelog 2026-12-10). */
export const GOOGLE_TRANSCRIBE_MODEL = 'gemini-transcribe-1'
/** Gemini API speech generation model; docs read 2026-12-11 (aistudio.google.com/docs/speech-generation). */
export const GOOGLE_SPEECH_MODEL = 'gemini-3.8-flash-tts'
/** A prebuilt voice from the same page (« Breezy »); the language is detected from the French text. */
export const GOOGLE_SPEECH_VOICE = 'Aoede'

/** Nothing saved, or anything unknown, is this Mac: no saved file starts sending to Google because of this change. */
export const transcriptionServiceOf = (settings) => settings?.transcriptionService === 'google' ? 'google' : 'local'
export const speechServiceOf = (settings) => settings?.speechService === 'google' ? 'google' : 'local'

/** Live API model that plays the examiner in an exam's oral section; docs read 2026-12-11 (aistudio.google.com/docs/live-api). */
export const LIVE_EXAMINER_MODEL = 'gemini-4-live'
/** 口语考官: 'local' is what the oral section did before (a recording on this Mac, nobody answering); 'google' is the
    live examiner (server/liveExaminer.mjs). Nothing saved, or anything unknown, is 'local'. */
export const oralExaminerServiceOf = (settings) => settings?.oralExaminerService === 'google' ? 'google' : 'local'
