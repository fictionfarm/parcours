import { readFile } from 'node:fs/promises'
import { BOOK_ORDER } from '../../src/learn/unitSteps.mjs'
import { safePath } from './paths.mjs'
import { contentItemRoot } from '../contentLibrary.mjs'

/** Only published, grading-eligible source sentences from reached mainline units. */
export async function textbookExamples(content, books, current) {
  if (!['A1', 'A2'].includes(current?.level)) return []
  const candidates = [], seen = new Set()
  const lastBook = BOOK_ORDER.indexOf(current.bookId)
  for (const id of BOOK_ORDER.slice(0, lastBook + 1)) {
    const book = books.find((book) => book.id === id)
    if (!book) continue
    const ordered = [...book.units].sort((a, b) => a.startPage - b.startPage)
    const lastUnit = id === current.bookId ? ordered.findIndex((unit) => String(unit.unit) === current.unit) : ordered.length - 1
    const reached = ordered.slice(0, lastUnit + 1)
    let transcripts
    try { transcripts = JSON.parse(await readFile(await safePath(contentItemRoot(content, 'textbooks', id), `${id}/transcripts.json`), 'utf8')) }
    catch (error) { if (error.code === 'ENOENT') continue; throw error }
    for (const transcript of transcripts) {
      if (transcript.gradingEligible !== true || !['original', 'joined', 'ocr-verified'].includes(transcript.accuracy)) continue
      const page = transcript.sourceRef?.page ?? transcript.page
      const unit = reached.find((unit) => Number.isInteger(page) && page >= unit.startPage && page <= unit.endPage)
      if (!unit || typeof transcript.text !== 'string') continue
      const segmented = transcript.text.replace(/\b(M|Mme|Mlle|MM|Dr|Pr)\.(?=\s+\p{L})/gu, '$1\u00b7')
      for (const { segment, index } of new Intl.Segmenter('fr', { granularity: 'sentence' }).segment(segmented)) {
        const text = transcript.text.slice(index, index + segment.length).trim()
        const words = text.match(/\p{L}+(?:[’'-]\p{L}+)*/gu)?.length ?? 0
        // Unit 0 of an A1 book is short greetings, so three words is enough there.
        const [min, max] = current.level === 'A1' ? [3, 15] : [6, 20]
        if (words < min || words > max || text.length > 800) continue
        // A verified paragraph may still contain a few unverified OCR words.
        if (transcript.tokens?.some((token) => token.start < index + segment.length && token.end > index && !['original', 'joined', 'ocr-verified'].includes(token.accuracy))) continue
        const key = `${id}:${unit.unit}:${page}:${text}`
        if (seen.has(key)) continue
        seen.add(key)
        candidates.push({ text, anchor: text, sourceRef: { kind: 'textbook', id, label: book.sourceRef.label, unit: String(unit.unit), page } })
      }
    }
  }
  return candidates
}
