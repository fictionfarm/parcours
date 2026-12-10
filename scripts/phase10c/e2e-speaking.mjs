export * from '../../server/speaking.mjs'
// If the browser's transcription double is missing, never invoke a real Whisper model.
export async function transcribeSpeech() { throw new Error('阶段 10c 只能使用自编转写替身') }
