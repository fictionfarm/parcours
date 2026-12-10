export interface ListeningSegment {
  index: number
  text: string
  wordCount: number
  startRatio: number
  endRatio: number
  alignment: 'estimated' | 'timed'
  startSeconds?: number
  endSeconds?: number
}

function words(value: string): string[] {
  return value.trim().split(/\s+/).filter(Boolean)
}

function sentences(value: string): string[] {
  const content = value.normalize('NFC').replace(/\s+/g, ' ').trim()
  return content
    ? [...new Intl.Segmenter('fr', { granularity: 'sentence' }).segment(content)]
        .map(({ segment }) => segment.trim())
        .filter(Boolean)
    : []
}

export function paginateListeningTranscript(text: string, size = 850): string[] {
  if (size < 1) return []

  const units = sentences(text).flatMap((sentence) => {
    if (sentence.length <= size) return [sentence]
    return sentence.split(/\s+/).reduce<string[]>((chunks, word) => {
      const last = chunks.at(-1)
      if (!last || last.length + word.length + 1 > size) chunks.push(word)
      else chunks[chunks.length - 1] = `${last} ${word}`
      return chunks
    }, [])
  })

  return units.reduce<string[]>((pages, unit) => {
    const last = pages.at(-1)
    if (!last || last.length + unit.length + 1 > size) pages.push(unit)
    else pages[pages.length - 1] = `${last} ${unit}`
    return pages
  }, [])
}

export function buildListeningSegments(transcript: string, maxWords = 24): ListeningSegment[] {
  const chunks: string[] = []
  for (const sentence of sentences(transcript)) {
    const sentenceWords = words(sentence)
    if (sentenceWords.length <= maxWords) {
      chunks.push(sentence)
      continue
    }
    const chunkCount = Math.ceil(sentenceWords.length / maxWords)
    const balancedSize = Math.ceil(sentenceWords.length / chunkCount)
    for (let index = 0; index < sentenceWords.length; index += balancedSize) {
      chunks.push(sentenceWords.slice(index, index + balancedSize).join(' '))
    }
  }
  const totalWords = Math.max(1, chunks.reduce((sum, chunk) => sum + words(chunk).length, 0))
  let consumed = 0
  return chunks.map((text, index) => {
    const wordCount = words(text).length
    const startRatio = consumed / totalWords
    consumed += wordCount
    return { index, text, wordCount, startRatio, endRatio: consumed / totalWords, alignment: 'estimated' }
  })
}

interface TimedTranscriptSegment {
  text: string
  t0Ms: number
  t1Ms: number
}

function parseTimedSegments(value: string): TimedTranscriptSegment[] {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const candidate = item as Record<string, unknown>
      const text = typeof candidate.text === 'string' ? candidate.text.normalize('NFC').replace(/\s+/g, ' ').trim() : ''
      const t0Ms = Number(candidate.t0Ms)
      const t1Ms = Number(candidate.t1Ms)
      return text && Number.isFinite(t0Ms) && Number.isFinite(t1Ms) && t0Ms >= 0 && t1Ms > t0Ms
        ? [{ text, t0Ms, t1Ms }]
        : []
    })
  } catch {
    return []
  }
}

function comparableTranscript(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('fr').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function buildTimedListeningSegments(
  segmentsJson: string,
  expectedTranscript: string,
  ..._options: [maxWords?: number]
): ListeningSegment[] {
  void _options
  const source = parseTimedSegments(segmentsJson)
  if (!source.length) return []
  const sourceTranscript = source.map((segment) => segment.text).join(' ')
  // A user may substantially edit a machine transcript during verification.
  // In that case its original timestamps no longer prove alignment.
  if (comparableTranscript(sourceTranscript) !== comparableTranscript(expectedTranscript)) return []
  const durationSeconds = source.at(-1)!.t1Ms / 1_000
  // Only source timestamps are evidence of alignment. Word-count interpolation
  // cannot establish where a spoken word actually begins or ends.
  const result: ListeningSegment[] = source.map((segment, index) => ({
    index, text: segment.text, wordCount: words(segment.text).length,
    startRatio: durationSeconds > 0 ? segment.t0Ms / 1000 / durationSeconds : 0,
    endRatio: durationSeconds > 0 ? segment.t1Ms / 1000 / durationSeconds : 1,
    alignment: 'timed', startSeconds: segment.t0Ms / 1000, endSeconds: segment.t1Ms / 1000,
  }))
  return result
}

export function segmentHint(segment: ListeningSegment): string {
  const contentWords = words(segment.text).filter((word) => word.length >= 5)
  const initials = contentWords.slice(0, 5).map((word) => `${word[0]}…`).join(' · ')
  return `${segment.wordCount} 词${initials ? ` · 关键词首字母 ${initials}` : ''}`
}
