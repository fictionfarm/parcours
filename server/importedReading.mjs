// 书库 imports in the learning flow: the reading rotation (今天的阅读), the daily imported-magazine article
// and opening an imported article (which counts as read for 阶梯任务, like a Cahiers article).
// Only organised books (processing.status === 'processed') are read; see docs/library.md.
import { materialWithdrawn } from '../src/learn/pruning.mjs'
import { LibraryUnavailableError, listImportedLiterature, listImportedMagazineArticles, readImportedMagazineArticle } from './libraryProcessing.mjs'
import { recordTaskMaterialOpen } from './taskMaterials.mjs'
import { uploadedBooksDirectory } from './uploadedBooks.mjs'

/** The organised imported literature without its text: enough for the rotation to pick a book and a section. */
export async function importedLiteratureSummaries({ directory = uploadedBooksDirectory() } = {}) {
  return (await listImportedLiterature({ directory })).map(({ id, title, author, format, level, textSource, processedAt, paragraphs, chapters }) =>
    ({ id, title, author, format, level, textSource, processedAt, paragraphCount: paragraphs.length, chapters }))
}

/**
 * One imported magazine article a day, next to the Cahiers line (dailyCahiersArticle) rather than inside it: the
 * Cahiers choice keys on its own sections and end mark, and a page titled 电影手册 must not show another magazine.
 * Like Cahiers: withdrawn issues and articles are skipped; 3–8 minute pieces from text-layer issues come first.
 */
export async function dailyImportedMagazineArticle(date, decisions = [], { directory = uploadedBooksDirectory() } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(String(date))) throw Object.assign(new Error('每日阅读日期无效。'), { statusCode: 400 })
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000)
  const all = (await listImportedMagazineArticles({ directory }))
    .filter((article) => !materialWithdrawn(decisions, 'magazine', article.issueId) && !materialWithdrawn(decisions, 'magazine', article.id))
  if (!all.length) throw new LibraryUnavailableError('书库里还没有整理好的杂志文章。', 'not-found')
  const text = all.filter((article) => article.textSource !== 'ocr')
  const fitting = text.filter((article) => article.wordCount >= 400 && article.wordCount <= 1500)
  const articles = fitting.length ? fitting : text.length ? text : all
  const chosen = articles[((day % articles.length) + articles.length) % articles.length]
  return { date, ...await readImportedMagazineArticle(chosen.id, { directory }), link: `/library/magazines/${chosen.id}` }
}

/**
 * GET /api/library/imported/literature            → { books: [{ id, title, author, format, level, textSource, processedAt, paragraphCount, chapters }] }
 * GET /api/library/imported/magazines/daily?date=  → the day's article (shape of readImportedMagazineArticle, plus date and link);
 *                                                     `preview=1` (a cover on 今天) does not count as opening it
 * GET /api/library/imported/magazines/article?id=  → one article; opening it counts for 阶梯任务 « 读过才算 »
 * Missing or unorganised books answer 404 with a Chinese message.
 */
export function createImportedReadingRoutes({ learnDirectory, decisions, booksDirectory = uploadedBooksDirectory }) {
  const books = () => ({ directory: typeof booksDirectory === 'function' ? booksDirectory() : booksDirectory })
  return async (request, url) => {
    if (!url.pathname.startsWith('/api/library/imported/')) return undefined
    if (request.method !== 'GET') return { status: 405, payload: { error: '这个操作不支持。' } }
    try {
      if (url.pathname === '/api/library/imported/literature') return { status: 200, payload: { books: await importedLiteratureSummaries(books()) } }
      if (url.pathname === '/api/library/imported/magazines/daily') {
        const date = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10)
        const reading = await dailyImportedMagazineArticle(date, await decisions(), books())
        if (url.searchParams.get('preview') !== '1') await recordTaskMaterialOpen(learnDirectory(), reading.article.id).catch(() => {})
        return { status: 200, payload: reading }
      }
      if (url.pathname === '/api/library/imported/magazines/article') {
        const reading = await readImportedMagazineArticle(url.searchParams.get('id') ?? '', books())
        // A record-write failure must not close the reading page.
        await recordTaskMaterialOpen(learnDirectory(), reading.article.id).catch(() => {})
        return { status: 200, payload: reading }
      }
      return { status: 404, payload: { error: '这个接口不存在。' } }
    } catch (error) {
      if (error instanceof LibraryUnavailableError) {
        const daily = url.pathname.endsWith('/daily')
        return { status: 404, payload: { error: error.code === 'not-processed' ? '这本书还没有 AI 整理。' : daily ? error.message : '这本书已不在书库里。' } }
      }
      if (error?.statusCode === 400) return { status: 400, payload: { error: error.message } }
      throw error
    }
  }
}
