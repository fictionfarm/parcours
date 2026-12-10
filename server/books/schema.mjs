// Runtime-only contracts; no import/OCR scripts are shipped with the app.
export const BOOK_IDS = ['gp-intermediaire', 'vp-a2b1', 'vp-b2c1']
export const BOOK_ITEM_ID = /^book:(gp-intermediaire|vp-a2b1|vp-b2c1):p[1-9]\d*:e[1-9]\d*:[1-9]\d*(?::[1-9]\d*)?$/u
export const BOOK_UNIT = /^latelier-(?:a1|a2|b1|b2):(?:0|[1-9]\d*)$/u

export function validateToc(toc, book) {
  if (toc?.book !== book || toc.review !== 'approved' || toc.reviewedBy !== 'Claude' || !Array.isArray(toc.chapters) || !toc.chapters.length) throw new Error('章节表尚未经 Claude 审定或书号不符')
  const seen = new Set(), pages = new Set()
  for (const chapter of toc.chapters) {
    if (!/^[a-z0-9-]+$/u.test(String(chapter.number)) || seen.has(String(chapter.number)) || typeof chapter.title !== 'string'
      || !Number.isSafeInteger(chapter.startPage) || chapter.startPage < 1 || !Number.isSafeInteger(chapter.endPage) || chapter.endPage < chapter.startPage
      || !Array.isArray(chapter.units) || chapter.units.some((u) => !BOOK_UNIT.test(u))) throw new Error('章节表结构无效')
    // The approved table uses numeric chapters; all named entries are summaries/appendices.
    if (typeof chapter.number !== 'number' && chapter.units.length) throw new Error('小结或附录不能对应单元')
    seen.add(String(chapter.number))
    for (let p = chapter.startPage; p <= chapter.endPage; p++) {
      if (pages.has(p)) throw new Error('章节页码重叠')
      pages.add(p)
    }
  }
  return toc
}

export function chapterForPage(toc, page) {
  return toc.chapters.find((chapter) => page >= chapter.startPage && page <= chapter.endPage)
}

export function validateBank(items, book, toc) {
  const ids = new Set()
  if (!Array.isArray(items)) throw new Error('练习书题库结构无效')
  for (const item of items) {
    const chapter = chapterForPage(toc, item.page)
    if (!BOOK_ITEM_ID.test(item.id) || !item.id.startsWith(`book:${book}:p${item.page}:`)
      || ids.has(item.id) || !['cloze', 'sentence', 'choice'].includes(item.type)
      || typeof item.prompt !== 'string' || !item.prompt.trim()
      || !Array.isArray(item.answers) || !item.answers.length || item.answers.some((a) => typeof a !== 'string' || !a.trim())
      || typeof item.instruction !== 'string' || !['context', 'examples'].every((key) => Array.isArray(item[key]) && item[key].every((s) => typeof s === 'string'))
      || item.accuracy !== 'blind-agreed' || item.blindCheck?.status !== 'agree'
      || item.sourceRef?.kind !== 'book' || item.sourceRef.id !== book || item.sourceRef.page !== item.page
      || !chapter || String(chapter.number) !== String(item.chapter?.number)
      || item.type === 'cloze' && (item.prompt.match(/___/gu) ?? []).length !== 1
      || item.type === 'choice' && (!Array.isArray(item.options) || item.options.length < 2 || item.options.some((o) => typeof o !== 'string' || !o.trim()) || item.answers.some((a) => !item.options.includes(a)))) throw new Error('练习书题库结构无效')
    ids.add(item.id)
  }
  return items
}
