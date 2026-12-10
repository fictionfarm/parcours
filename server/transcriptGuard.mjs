// Drops Whisper output that is not speech. On silence, noise or music Whisper writes plausible text
// ("Sous-titres réalisés par la communauté d'Amara.org", "Merci d'avoir regardé"…).
//
// transcribe-cpp 0.1.3 does not report Whisper's no_speech_prob, avg_logprob or compression_ratio, so the
// same signals are rebuilt from what it does return:
//   - avg log-probability: mean ln(p) of the segment's text tokens (result.tokens[firstToken … +nTokens]);
//   - compression ratio: UTF-8 bytes / zlib-deflated bytes of the segment text (as Whisper computes it);
//   - no-speech: the RMS energy of the segment's own audio window stands in for no_speech_prob.
// Decoding settings and the model are unchanged; this only screens the result.
import { deflateSync } from 'node:zlib'

export const SAMPLE_RATE = 16_000
/** Below this RMS the window is silence (room noise on a quiet Mac microphone; a real voice sits well above 0.01). */
export const SILENCE_RMS = 0.002
/** "Quiet" for the purpose of the no-speech rule; matches CONTINUATION_RMS in transcription.mjs. */
export const QUIET_RMS = 0.01
/** Whisper's own logprob_threshold: below it on a quiet window, the segment is treated as no speech. */
export const LOW_LOGPROB = -1
/** So unsure that it is dropped whatever the energy (mean token probability under ~0.14): music, noise. */
export const VERY_LOW_LOGPROB = -2
/** Whisper's compression_ratio_threshold: higher means a repetition loop. Short texts never compress well. */
export const MAX_COMPRESSION_RATIO = 2.4
export const MIN_COMPRESSION_CHARS = 30

const words = (text) => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''

/** Whole-segment phrases Whisper writes over non-speech (training data subtitles), compared without accents or punctuation. */
export const KNOWN_HALLUCINATIONS = [
  /^sous titr(?:age|es?)(?: .{0,80})?$/u,
  /^(?:[a-z ]{0,48} )?amara org$/u,
  /^merci d avoir (?:regarde|visionne|ecoute)(?: (?:cette|la) video)?(?: et a bientot)?$/u,
  /^(?:n oubliez pas de )?(?:vous )?abonne[rz]? vous(?: a (?:ma|notre|la) chaine)?$/u,
  /^n oubliez pas de vous abonner(?: a (?:ma|notre|la) chaine)?$/u,
  /^(?:musique|applaudissements|rires|silence|bruit)$/u,
  /^transcription (?:par|realisee par) .{1,60}$/u,
]

export function knownHallucination(text, referenceText) {
  const phrase = words(text)
  if (!phrase || !KNOWN_HALLUCINATIONS.some((pattern) => pattern.test(phrase))) return false
  // Printed text that really contains the phrase keeps it (e.g. a lesson about subtitles).
  return !(typeof referenceText === 'string' && ` ${words(referenceText)} `.includes(` ${phrase} `))
}

export function compressionRatio(text) {
  const bytes = Buffer.from(String(text), 'utf8')
  return bytes.length ? bytes.length / deflateSync(bytes).length : 0
}

const special = (token) => typeof token?.text !== 'string' || /^\s*(?:\[_|<\|)/u.test(token.text)
export function averageLogprob(tokens) {
  const values = (tokens ?? []).filter((token) => !special(token) && Number.isFinite(token.p) && token.p > 0 && token.p <= 1).map((token) => Math.log(token.p))
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined
}

export function windowRms(pcm, t0Ms, t1Ms) {
  if (!pcm?.length) return undefined
  let start = Math.max(0, Math.floor(Number(t0Ms) * SAMPLE_RATE / 1000)), end = Math.min(pcm.length, Math.ceil(Number(t1Ms) * SAMPLE_RATE / 1000))
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < SAMPLE_RATE / 10) { start = 0; end = pcm.length }
  let sum = 0
  for (let i = start; i < end; i++) sum += pcm[i] ** 2
  return Math.sqrt(sum / Math.max(1, end - start))
}

/** Why a segment is not trusted as speech, or null. `signals` are the measured values. */
export function untrustedReason(segment, signals, referenceText) {
  if (!words(segment.text)) return 'no-words'
  if (knownHallucination(segment.text, referenceText)) return 'known-hallucination'
  const { rms, logprob, ratio } = signals
  if (rms !== undefined && rms < SILENCE_RMS) return 'no-speech-silence'
  if (logprob !== undefined && logprob < LOW_LOGPROB && rms !== undefined && rms < QUIET_RMS) return 'no-speech-low-confidence'
  if (logprob !== undefined && logprob < VERY_LOW_LOGPROB) return 'low-confidence'
  if (String(segment.text).length >= MIN_COMPRESSION_CHARS && ratio > MAX_COMPRESSION_RATIO) return 'repetitive'
  return null
}

/**
 * Screens one raw transcribe-cpp result over `pcm` (the audio it decoded). Returns the result with only
 * trusted segments, `text` rebuilt from them, and `screened` listing what was dropped and why.
 * Segments for which `defer(segment)` is true are kept untouched for the caller to judge.
 */
export function screenTranscription(result, pcm, { referenceText, defer } = {}) {
  const durationMs = pcm?.length ? pcm.length / SAMPLE_RATE * 1000 : 0
  const tokens = Array.isArray(result?.tokens) ? result.tokens : []
  const raw = Array.isArray(result?.segments) && result.segments.length ? result.segments
    : typeof result?.text === 'string' && result.text.trim() ? [{ text: result.text, t0Ms: 0, t1Ms: durationMs, firstToken: 0, nTokens: tokens.length }] : []
  const kept = [], screened = []
  for (const segment of raw) {
    if (!String(segment.text ?? '').trim()) continue
    // Left to the caller's own, more specific check (continuation passes in transcription.mjs).
    if (defer?.(segment)) { kept.push(segment); continue }
    const own = Number.isInteger(segment.firstToken) && Number.isInteger(segment.nTokens) && segment.nTokens > 0
      ? tokens.slice(segment.firstToken, segment.firstToken + segment.nTokens) : []
    const signals = { rms: windowRms(pcm, segment.t0Ms, segment.t1Ms), logprob: averageLogprob(own), ratio: compressionRatio(segment.text) }
    const reason = untrustedReason(segment, signals, referenceText)
    if (reason) screened.push({ text: String(segment.text).trim(), t0Ms: Number(segment.t0Ms) || 0, t1Ms: Number(segment.t1Ms) || 0, reason,
      ...Object.fromEntries(Object.entries(signals).filter(([, value]) => value !== undefined).map(([key, value]) => [key, Math.round(value * 1000) / 1000])) })
    else kept.push(segment)
  }
  if (!screened.length) return { ...result, screened }
  return { ...result, text: kept.map((segment) => String(segment.text).trim()).join(' '), segments: kept, screened }
}
