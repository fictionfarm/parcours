import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { safePath } from './textbooks/paths.mjs'
import { contentDirectory } from './contentStore.mjs'
import { contentItemRoot } from './contentLibrary.mjs'

export const TEXTBOOK_CONFIDENCE = 0.9
export const TEXTBOOK_MIN_WORDS = 40
export const TEXTBOOK_PARAGRAPH_WORDS = 12
export const TEXTBOOK_READABLE_WORDS = 60
export const TEXTBOOK_INSTRUCTIONS = ['écoutez', 'lisez', 'écrivez', 'associez', 'répondez', 'complétez', 'choisissez', 'cochez', 'observez', 'regardez', 'parlez', 'jouez', 'dessinez', 'comptez', 'répétez', 'reliez', 'soulignez', 'entourez', 'classez', 'trouvez', 'comparez', 'discutez', 'imaginez', 'présentez', 'identifiez', 'remettez']
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const instructions = new Set(TEXTBOOK_INSTRUCTIONS.map(plain))
/** Strip OCR marks and numbered/lettered/track prefixes, never words from the prose. */
export function readableParagraphWords(text) {
  let start = text.trim(), previous
  do {
    previous = start
    start = start.replace(/^[^\p{L}]+/u, '').replace(/^(?:(?:piste|track|audio|cd)\s*[-:]?\s*\d+(?:[./-]\d+)*|[a-z][).:–—-])\s*/iu, '')
  } while (start !== previous)
  return words(start) >= TEXTBOOK_PARAGRAPH_WORDS && !instructions.has(plain(start).match(/^\p{L}+/u)?.[0] ?? '')
    && (text.match(/\|/gu)?.length ?? 0) < 3 && /[.!?…»]/u.test(start) ? words(start) : 0
}
const words = (text) => text.match(/\p{L}[\p{L}\p{M}’'-]*/gu)?.length ?? 0
/** Use paragraph text; carry line confidence locally, never into model prompts. */
export async function readTaskTextbook(input, content = contentDirectory()) {
  const root = contentItemRoot(content, 'textbooks', input?.id), manifest = JSON.parse(await readFile(await safePath(root, `${input.id}/manifest.json`), 'utf8'))
  const unit = manifest.units.find((u) => input.pages.every((p) => p >= u.startPage && p <= u.endPage))
  if (!unit) throw new Error('课本页必须在同一个单元内。')
  const pages = []
  for (const page of input.pages) {
    const data = JSON.parse(await readFile(await safePath(root, `${input.id}/text/${page}.json`), 'utf8'))
    const lines = new Map((data.lines ?? []).map((l) => [l.id, l]))
    const paragraphs = (data.paragraphs ?? []).filter((p) => typeof p.text === 'string' && p.text.trim())
    let offset = 0
    const confidenceRanges = []
    for (const p of paragraphs) {
      // Unknown or unmatchable line mapping fails closed for the entire paragraph.
      const linked = (p.lineIds ?? []).map((id) => lines.get(id))
      const paragraphStart = offset
      let cursor = 0, matched = linked.length > 0
      const ranges = []
      for (const line of linked) {
        const start = line?.text ? p.text.indexOf(line.text, cursor) : -1
        if (start < 0) { matched = false; break }
        ranges.push({ start: paragraphStart + start, end: paragraphStart + start + line.text.length,
          confidence: Number.isFinite(line.confidence) && line.confidence >= 0 && line.confidence <= 1 ? line.confidence : 0 })
        cursor = start + line.text.length
      }
      confidenceRanges.push(...(matched ? ranges : [{ start: paragraphStart, end: paragraphStart + p.text.length, confidence: 0 }]))
      offset += p.text.length + 2
    }
    const text = paragraphs.map((p) => p.text).join('\n\n')
    pages.push({ page, text, confidenceRanges, wordCount: words(text), proseWords: paragraphs.reduce((n, p) => n + readableParagraphWords(p.text), 0),
      lowConfidenceRatio: confidenceRanges.length ? confidenceRanges.filter((r) => r.confidence < TEXTBOOK_CONFIDENCE).length / confidenceRanges.length : 1 })
  }
  return { title: `${input.id} · 第 ${input.pages.join('、')} 页`, accuracy: 'ocr', pages, unit: String(unit.unit) }
}
export function textbookEvidenceTrusted(material, match) {
  const ranges = material.locations.flatMap((p) => (p.confidenceRanges ?? []).map((r) => ({ ...r, start: p.start + r.start, end: p.start + r.end })))
  const covered = ranges.filter((r) => r.end > match.start && r.start < match.end)
  // Every non-whitespace character of evidence must be covered by a trusted OCR line.
  return covered.length > 0 && covered.every((r) => r.confidence >= TEXTBOOK_CONFIDENCE)
    && [...material.text.slice(match.start, match.end).matchAll(/\S/gu)].every((m) => covered.some((r) => r.start <= match.start + m.index && r.end > match.start + m.index))
}
