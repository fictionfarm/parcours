import { BOOK_IDS } from '../../../server/books/schema.mjs'

/** Presentation only. Never feed cleaned display text back into blind scoring. */
export function cleanBookText(value) {
  const text = String(value).replace(/(\p{Ll})-\r?\n\s*(\p{Ll})/gu, '$1$2')
    .replace(/(^|\n)[ \t]*[-–]\s*→[ \t]*/gu, '$1').replace(/[-–]→/gu, '→')
  const lines = text.split(/\r?\n/u).map((line) => line.replace(/[\t \u00a0]+/gu, ' ').trim()).filter(Boolean)
  return lines.reduce((out, line) => out + (out ? /^(?:[-–—](?:\s|\p{L})|\d{1,2}[.)]\s)/u.test(line) ? '\n' : ' ' : '') + line, '')
    .replace(/ +([,.])/gu, '$1').trim()
}

export function cleanInstruction(value) {
  let text = cleanBookText(value).replace(/\s+/gu, ' ')
  const marks = text.match(/[«»]/gu) ?? []
  if (marks.length && marks.length % 2 === 0) {
    let index = 0
    text = text.replace(/[«»]/gu, () => index++ % 2 ? '»' : '«')
      .replace(/«\s*/gu, '« ').replace(/\s*»/gu, ' »')
  }
  return { text, needsReview: /[%#�¿]/u.test(text) || marks.length % 2 !== 0
    || (text.match(/["“”]/gu) ?? []).length % 2 !== 0 }
}

export function instructionReview(exercises, toc) {
  return exercises.filter((e) => cleanInstruction(e.itemAlignment?.instruction ?? e.instruction).needsReview).map((e) => ({
    book: toc.book, chapter: toc.chapters.find((c) => e.page >= c.startPage && e.page <= c.endPage)?.number ?? null,
    page: e.page, number: e.number, exerciseId: e.id, ocrInstruction: e.itemAlignment?.instruction ?? e.instruction, correctedInstruction: null,
  }))
}

export function instructionFor(exercise, chapter, corrections = []) {
  const raw = exercise.itemAlignment?.instruction ?? exercise.instruction
  const correction = corrections.find((entry) => entry.exerciseId === exercise.id && entry.book === exercise.sourceRef.id)
  if (correction && correction.ocrInstruction !== raw) throw new Error(`指令改正的原文已过期：${exercise.id}`)
  if (correction?.correctedInstruction?.trim()) {
    const result = cleanInstruction(correction.correctedInstruction)
    if (result.needsReview) throw new Error(`改正后的指令仍含乱码：${exercise.id}`)
    return result.text
  }
  const result = cleanInstruction(raw)
  return result.needsReview ? chapter.title : result.text
}

export function validateCorrections(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.entries)) throw new Error('指令改正文件格式无效')
  const ids = new Set()
  for (const entry of value.entries) {
    if (!BOOK_IDS.includes(entry.book) || typeof entry.exerciseId !== 'string'
      || typeof entry.ocrInstruction !== 'string' || entry.correctedInstruction != null && typeof entry.correctedInstruction !== 'string'
      || ids.has(entry.exerciseId)) throw new Error('指令改正条目无效或重复')
    ids.add(entry.exerciseId)
  }
  return value.entries
}
