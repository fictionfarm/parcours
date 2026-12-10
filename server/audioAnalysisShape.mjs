// Shape-only validation shared by Gemini audio analysis replies and append-only learning records.
export const AUDIO_ANALYSIS_MODES = ['shadow', 'reread', 'retell', 'speaking']
export const REFERENCE_DIFF_KINDS = ['omitted', 'added', 'misread']
export const MAX_PRONUNCIATION_ISSUES = 12
export const MAX_REFERENCE_DIFFS = 40
export const MAX_SUGGESTIONS = 3
export const MAX_FILLERS = 20

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const boundedString = (value, max) => typeof value === 'string' && value.length <= max
const optionalNumber = (value, min, max, integer = false) => value === null
  || (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value)))

export function validAudioAnalysis(value) {
  if (!isPlainObject(value)) return false
  if (value.transcript !== null && !boundedString(value.transcript, 12_000)) return false
  if (!optionalNumber(value.wordsPerMinute, 0, 600)) return false
  if (value.pauses !== null) {
    if (!isPlainObject(value.pauses)) return false
    if (!optionalNumber(value.pauses.count, 0, 1000, true)) return false
    if (!optionalNumber(value.pauses.longestSeconds, 0, 600)) return false
    if (!Array.isArray(value.pauses.fillers) || value.pauses.fillers.length > MAX_FILLERS
      || !value.pauses.fillers.every((item) => boundedString(item, 40) && item.trim().length > 0)) return false
  }
  if (!Array.isArray(value.pronunciation) || value.pronunciation.length > MAX_PRONUNCIATION_ISSUES
    || !value.pronunciation.every((item) => isPlainObject(item)
      && boundedString(item.word, 120) && item.word.trim().length > 0
      && boundedString(item.heard, 160) && item.heard.trim().length > 0
      && boundedString(item.expected, 160) && item.expected.trim().length > 0
      && (item.noteZh === undefined || boundedString(item.noteZh, 300)))) return false
  if (value.referenceDiffs !== null) {
    if (!Array.isArray(value.referenceDiffs) || value.referenceDiffs.length > MAX_REFERENCE_DIFFS
      || !value.referenceDiffs.every((item) => isPlainObject(item)
        && REFERENCE_DIFF_KINDS.includes(item.kind)
        && boundedString(item.expected, 240)
        && boundedString(item.actual, 240)
        && (item.expected.trim().length > 0 || item.actual.trim().length > 0))) return false
  }
  if (!Array.isArray(value.suggestionsZh) || value.suggestionsZh.length > MAX_SUGGESTIONS
    || !value.suggestionsZh.every((item) => boundedString(item, 300) && item.trim().length > 0)) return false
  if (!boundedString(value.model, 200) || !value.model.trim()) return false
  if (!boundedString(value.analyzedAt, 64) || !Number.isFinite(Date.parse(value.analyzedAt))) return false
  return true
}

export function copyAudioAnalysis(value) {
  return {
    transcript: value.transcript,
    wordsPerMinute: value.wordsPerMinute,
    pauses: value.pauses === null ? null : {
      count: value.pauses.count,
      longestSeconds: value.pauses.longestSeconds,
      fillers: [...value.pauses.fillers],
    },
    pronunciation: value.pronunciation.map((item) => ({
      word: item.word,
      heard: item.heard,
      expected: item.expected,
      ...(item.noteZh ? { noteZh: item.noteZh } : {}),
    })),
    referenceDiffs: value.referenceDiffs === null ? null
      : value.referenceDiffs.map(({ kind, expected, actual }) => ({ kind, expected, actual })),
    suggestionsZh: [...value.suggestionsZh],
    model: value.model,
    analyzedAt: value.analyzedAt,
  }
}
