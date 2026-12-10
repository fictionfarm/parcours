import { gradeAcfleExercise } from './acfle.mjs'
import { floorLevel } from './bookChapters.mjs'

export function bookItemId(id) {
  let hash = 14695981039346656037n
  for (const char of id) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0))) * 1099511628211n)
  return `bk-${hash.toString(36)}`
}
export function adaptBooks(items) {
  return items.map((item) => {
    if (!['cloze', 'sentence', 'choice'].includes(item.type) || !item.answers?.length || item.accuracy !== 'blind-agreed' || item.blindCheck?.status !== 'agree') throw new Error('练习书题目尚不能判分')
    return { id: bookItemId(item.id), origin: { id: item.id, blankIndex: Number(item.id.split(':')[5] ?? 0) },
      point: `books-${item.sourceRef.id}`, grammarTopic: item.grammarTopic,
      // The chapter, for the practice page's grammar points (content/grammar/library-map.json).
      ...(item.chapter?.number !== undefined ? { family: `books-${item.sourceRef.id}:${item.chapter.number}` } : {}),
      // The item's own level (set where its chapter is placed), never the unit's: a B1 row stays out of A1.
      level: item.level ?? floorLevel(item.bookLevel), bookLevel: item.bookLevel,
      type: item.type === 'sentence' ? 'form' : item.type, prompt: item.prompt,
      instruction: item.instruction, context: bookContext(item), examples: item.examples,
      answer: item.answers[0], accept: item.answers.slice(1), ...(item.options ? { options: [...item.options] } : {}),
      source: 'books', sourceRef: item.sourceRef, explanationZh: '', status: 'online' }
  })
}
/** Older banks contain the current item in their context array. Match its
 * stable item number AND full masked text; never remove a merely similar row. */
export function bookContext(item) {
  const number = Number(item.id.split(':')[4])
  const masked = (text) => text.replace(/___/gu, '…').replace(/\s+/gu, ' ').trim()
  return item.context.map((text) => {
    const match = /^(\d+)[.)]\s+([\s\S]*)$/u.exec(text)
    return match && Number(match[1]) === number && masked(match[2]) === masked(item.prompt)
      ? '→ 本题' : text.replace(/___/gu, '…')
  })
}
export function createBooksCache() {
  const cache = new Map()
  return {
    has: (book, unit) => cache.has(`${book}:${unit}`),
    set: (book, unit, items) => { cache.set(`${book}:${unit}`, { items, levels: new Map() }) },
    clear: () => cache.clear(),
    provider: (context) => {
      const entry = cache.get(`${context.book}:${context.unit}`)
      if (!entry) return []
      if (!entry.levels.has(context.level)) entry.levels.set(context.level, adaptBooks(entry.items, context))
      return entry.levels.get(context.level)
    },
  }
}
export const gradeBookExercise = gradeAcfleExercise
