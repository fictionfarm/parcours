import { appendFile, mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { materialWithdrawn } from '../src/learn/pruning.mjs'
import { taskWords } from '../src/learn/tasks.mjs'
import { readTaskTextbook, TEXTBOOK_MIN_WORDS, TEXTBOOK_READABLE_WORDS } from './taskTextbook.mjs'
import { cahiersIndex } from './private-library.mjs'
import { examCatalogue, canPractice } from './exams/content.mjs'
import { noSymlinks } from './textbooks/paths.mjs'
import { listImportedLiterature, listImportedMagazineArticles } from './libraryProcessing.mjs'
import { uploadedBooksDirectory } from './uploadedBooks.mjs'

const usageQueues = new Map()
export const C1_MIN_WORDS = 3000
const sectionName = (m) => (m.section ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const inC1Pool = (m) => m.kind === 'literature' ? ['B2', 'C1'].includes(m.level)
  : ['cahiers', 'magazine'].includes(m.kind) && m.textSource !== 'ocr' && (['B2', 'C1'].includes(m.level) && m.wordCount >= C1_MIN_WORDS || /archives/u.test(sectionName(m)))
/** An opened article is conservatively excluded from future unseen selections.
 * Existing 9c understands this stream; historical visits cannot be reconstructed.
 * Cahiers articles and imported magazine articles (`book-<hex>-a<n>`) both record here when opened. */
export function recordTaskMaterialOpen(directory, id, now = new Date()) {
  if (!/^[a-z0-9-]{1,100}$/u.test(id)) return Promise.resolve()
  const path = join(directory, 'material-usage.jsonl'), at = now.toISOString(), sessionId = `cahiers:${at.slice(0, 10)}:${id}`
  const operation = (usageQueues.get(path) ?? Promise.resolve()).catch(() => {}).then(async () => {
    await noSymlinks(path, { missing: true }); await mkdir(directory, { recursive: true })
    const raw = await readFile(path, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e })
    if (raw.split('\n').some((line) => { try { return JSON.parse(line)?.sessionId === sessionId } catch { return false } })) return
    await appendFile(path, `${raw && !raw.endsWith('\n') ? '\n' : ''}${JSON.stringify({ type: 'opened', kind: 'magazine', id, at, sessionId })}\n`, { mode: 0o600 })
  })
  usageQueues.set(path, operation)
  return operation.finally(() => { if (usageQueues.get(path) === operation) usageQueues.delete(path) })
}

export function sameTaskMaterial(a, b) {
  if (!a || !b || a.kind !== b.kind || a.id !== b.id) return false
  if (a.kind === 'listening-track') return a.media === b.media
  if (a.kind === 'textbook') return a.pages.some((p) => b.pages.includes(p))
  if (a.kind === 'literature') return a.range.from <= b.range.to && b.range.from <= a.range.to
  return true
}
export function taskMaterialInput(material) {
  if (!material || material.kind.startsWith('listening-')) throw new Error('听力任务请在盲听页面作答。')
  const { kind, id } = material
  return { kind, id, ...(kind === 'textbook' ? { pages: material.pages } : kind === 'literature' ? { range: material.range } : {}) }
}
export function taskMaterialLink(m) {
  if (!m) return undefined
  if (m.kind === 'listening-track') return `/listening?textbook=${encodeURIComponent(m.id)}&media=${encodeURIComponent(m.media)}`
  if (m.kind === 'listening-programme') return `/listening?mode=practice&source=${encodeURIComponent(m.id)}`
  if (m.kind === 'textbook') return `/library/textbooks/${m.id}/${m.pages[0]}`
  if (m.kind === 'literature') return `/library/literature/${m.id}?from=${m.range.from}&to=${m.range.to}`
  if (m.kind === 'exam') return `/exams/${m.id}/pe`
  if (m.kind === 'magazine') return `/library/magazines/${m.id}`
  return `/library/cahiers/${m.id}`
}
/** The learner's 书库; like the Cahiers index, development and tests read it only when it is named explicitly. */
const defaultBooksDirectory = () => process.env.PARCOURS_MAC_APP === '1' || process.env.PARCOURS_BOOKS_DIR ? uploadedBooksDirectory() : undefined
export async function taskReadingCatalogue({ content, stage, position, books, singlePages = false, literatureRoot = new URL('../content/literature/', import.meta.url), magazineIndex, booksDirectory = defaultBooksDirectory() }) {
  if (stage.level.startsWith('A')) {
    const book = books.find((b) => b.id === stage.bookId), candidates = []
    // A1/A2 tasks re-use the stage's own textbook pages: completed units plus the unit in progress.
    // Unit completion requires viewing every page, so "unread" cannot apply here; selectTaskReading only
    // skips pages already used by a task or practised with material questions (Claude's review of 10a).
    const studied = position.units.filter((u) => (u.complete || position.current?.bookId === u.bookId && position.current?.unit === u.unit)
      && u.bookId === stage.bookId && stage.units.includes(String(u.unit)))
    for (const unit of studied) {
      const section = book.units.find((u) => String(u.unit) === String(unit.unit))
      const pages = []
      for (const page of book.pages.filter((p) => Number.isInteger(p.page) && p.page >= section.startPage && p.page <= section.endPage)) {
        try {
          const source = await readTaskTextbook({ id: stage.bookId, pages: [page.page] }, content)
          pages.push(source.pages[0])
        } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e }
      }
      for (const [index, page] of pages.entries()) {
        const next = pages[index + 1]
        // Prefer one complete page; combine only a short page with its immediate neighbour.
        const chosen = singlePages || page.proseWords >= TEXTBOOK_READABLE_WORDS ? [page] : next?.page === page.page + 1 ? [page, next] : [page]
        const wordCount = chosen.reduce((n, p) => n + p.wordCount, 0), prose = chosen.reduce((n, p) => n + p.proseWords, 0)
        if (wordCount < TEXTBOOK_MIN_WORDS || prose < TEXTBOOK_READABLE_WORDS) continue
        candidates.push({ kind: 'textbook', id: stage.bookId, pages: chosen.map((p) => p.page), unit: String(unit.unit), level: stage.level,
          wordCount, lowConfidenceRatio: chosen.reduce((n, p) => n + p.lowConfidenceRatio, 0) / chosen.length, inProgress: !unit.complete })
      }
    }
    return candidates
  }
  let index = magazineIndex
  if (!index) {
    // Development/tests must explicitly inject an authored index; never inspect personal libraries.
    try { index = process.env.PARCOURS_MAC_APP === '1' ? cahiersIndex() : { issues: [] } } catch { index = { issues: [] } }
  }
  const articles = (index.issues ?? []).flatMap((issue) => (issue.articles ?? []).map((a) => ({ kind: 'cahiers', id: a.id, issueId: issue.id,
    level: a.level ?? issue.level, section: a.section, wordCount: a.wordCount, textSource: issue.textSource })))
  const literature = [], docs = []
  for (const name of await readdir(literatureRoot).catch((e) => { if (e.code === 'ENOENT') return []; throw e })) {
    if (!name.endsWith('.json')) continue
    const path = literatureRoot instanceof URL ? new URL(name, literatureRoot) : join(literatureRoot, name)
    docs.push(JSON.parse(await readFile(path, 'utf8')))
  }
  // Organised imports (书库 › AI 整理) join like the bundled books and Cahiers articles. Imported textbooks never
  // join the main line, so A1/A2 stages above keep to the stage's own textbook. A 书库 read failure leaves them out.
  if (booksDirectory) {
    docs.push(...await listImportedLiterature({ directory: booksDirectory }).catch(() => []))
    articles.push(...(await listImportedMagazineArticles({ directory: booksDirectory }).catch(() => [])).map((a) => ({ kind: 'magazine', id: a.id, issueId: a.issueId,
      level: a.level, ...(a.section ? { section: a.section } : {}), wordCount: a.wordCount, textSource: a.textSource })))
  }
  for (const doc of docs) {
    if (!(stage.level === 'C1' ? ['B2', 'C1'].includes(doc.level) : doc.level === stage.level) || !Array.isArray(doc.paragraphs)) continue
    // The 8a reader treats up to five paragraphs as a section; group short paragraphs locally.
    for (let from = 1; from <= doc.paragraphs.length;) {
      let to = from, text = doc.paragraphs[from - 1]
      while (text.length < 1200 && to < doc.paragraphs.length && to - from < 4) text += `\n\n${doc.paragraphs[to++]}`
      literature.push({ kind: 'literature', id: doc.id, level: doc.level, range: { from, to }, wordCount: taskWords(text.slice(0, 3000)).length, ...(doc.uploaded ? { textSource: doc.textSource } : {}) })
      from = to + 1
    }
  }
  return [...articles, ...literature]
}
export function eligibleTaskReadings(candidates, { stage, records, events, usage = [] }) {
  const used = events.filter((e) => ['assigned', 'material-replaced', 'line-switched'].includes(e.type)).flatMap((e) => e.materials ?? [e.material]).filter(Boolean)
  const seen = (m) => {
    if (m.kind === 'textbook') return false // studied pages by design; see taskReadingCatalogue
    if (m.kind === 'literature') return (records.reading ?? []).some((r) => r.docId === m.id && r.from <= m.range.to && m.range.from <= r.to)
    return usage.some((r) => r && [r.object?.id, r.sourceRef?.id, r.id].includes(m.id))
  }
  const attempted = (m) => (records.materialAttempts ?? []).some((r) => r.material.id === m.id && r.material.kind === m.kind
    && (m.kind === 'textbook' ? m.pages.some((p) => p >= r.material.range.from && p <= r.material.range.to)
      : m.kind !== 'literature' || m.range.from <= r.material.range.to && r.material.range.from <= m.range.to))
  const rank = (m) => {
    if (stage.level === 'C1') {
      if (stage.stage === 2) return m.kind === 'literature' ? 0 : /archives/u.test(sectionName(m)) ? 2 : 1
      if (m.kind === 'literature') return 3
      if (/archives/u.test(sectionName(m))) return 2
      return /editorial|critique|evenement/u.test(sectionName(m)) ? 0 : 1
    }
    // Completed units first (review), the unit in progress after; fewer low-confidence OCR lines first.
    if (m.kind === 'textbook') return (m.inProgress ? 2 : 0) + (m.lowConfidenceRatio > 0.1 ? 1 : 0)
    if (m.kind === 'literature') return 1
    const section = (m.section ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    return (stage.level === 'B1' ? /courrier des lect|journal/u : /cahier critique|editorial|evenement/u).test(section) ? 0 : section ? 1 : 2
  }
  return candidates.filter((m) => (stage.level === 'C1' ? inC1Pool(m) : m.level === stage.level) && m.textSource !== 'ocr' && m.wordCount > 0
    && !materialWithdrawn(records.pruning, m.kind === 'cahiers' ? 'magazine' : m.kind, m.id)
    && (!m.issueId || !materialWithdrawn(records.pruning, 'magazine', m.issueId))
    && !seen(m) && !attempted(m) && !used.some((u) => sameTaskMaterial(m, u)))
    .sort((a, b) => rank(a) - rank(b) || a.wordCount - b.wordCount || (a.lowConfidenceRatio ?? 0) - (b.lowConfidenceRatio ?? 0) || a.id.localeCompare(b.id))
}
const materialRef = ({ wordCount: _words, lowConfidenceRatio: _low, textSource: _source, level: _level, inProgress: _progress, ...material }) => material
export function selectTaskReading(candidates, context) {
  const eligible = eligibleTaskReadings(candidates, context)
  if (!eligible.length) return { reason: context.stage.level.startsWith('A') ? '本阶段已学单元中，没有未用于任务且有足够成段文字的课本页。第 0 单元多是练习页，学到第 1 单元后会有更多读版材料。' : '本级没有未读、未撤下、未用于任务的文字层文章或文学一节。' }
  const material = materialRef(eligible[0])
  return { material }
}
/** Same unit/issue takes precedence over section preference, then the existing short-first order. */
export function selectTaskPair(candidates, context, keep) {
  const eligible = eligibleTaskReadings(candidates, context).filter((m) => ['cahiers', 'magazine'].includes(m.kind) || m.kind === 'textbook' && m.pages.length === 1)
  const same = (a, b) => a.kind === 'textbook' ? a.id === b.id && a.unit === b.unit : Boolean(a.issueId && a.issueId === b.issueId)
  const preference = (a, b) => {
    const sections = [sectionName(a), sectionName(b)]
    if (context.stage.level === 'B1') return sections.some((s) => /courrier/u.test(s)) && sections.some((s) => /journal|critique/u.test(s)) ? 0 : 1
    if (context.stage.level === 'B2') return sections.some((s) => /critique/u.test(s)) && sections.some((s) => /editorial|evenement|courrier/u.test(s)) ? 0 : 1
    return 0
  }
  let best
  const consider = (a, b, i, j) => {
    if (sameTaskMaterial(a, b)) return
    const score = [same(a, b) ? 0 : 1, preference(a, b), [a, b].filter((m) => ['cahiers', 'magazine'].includes(m.kind) && !m.section).length, i + j, i, j]
    if (!best || score.some((v, k) => v < best.score[k] && score.slice(0, k).every((n, p) => n === best.score[p]))) best = { a, b, score }
  }
  if (keep) eligible.forEach((m, i) => consider(keep, m, 0, i))
  else eligible.forEach((a, i) => eligible.slice(i + 1).forEach((b, j) => consider(a, b, i, i + j + 1)))
  // B1/B2 pairs come only from magazine articles (the Cahiers index currently has none at B1): say so instead of
  // « 继续学习 », which would not help. Literature stays out of synthesis (see taskSynthesisRules.test.js).
  if (!best && ['B1', 'B2'].includes(context.stage.level)) return { reason: `${context.stage.level} 没有两篇还没用过的同级杂志文章，这一级暂时做不了；书库里整理出同级杂志后可以做。` }
  if (!best) return { reason: '本阶段找不到两份符合条件且未用于任务的材料。请继续学习，或稍后在本机材料补齐后重试。' }
  return { materials: [materialRef(best.a), materialRef(best.b)], pairing: `${best.score[0] ? 'cross' : 'same'}-${best.a.kind === 'textbook' ? 'unit' : 'issue'}` }
}
export async function selectTaskExam(content, stage, history, events, decisions = []) {
  const used = new Set([...history.filter((e) => e.type === 'section-started').map((e) => e.sourceRef?.id),
    ...events.filter((e) => e.material?.kind === 'exam').map((e) => e.material.id)])
  const exam = (await examCatalogue(content)).find((e) => e.level === stage.level && e.id.startsWith(`${stage.level === 'C1' ? 'dalf' : 'delf'}-${stage.level.toLowerCase()}-`)
    && !used.has(e.id) && !materialWithdrawn(decisions, 'exam', e.id) && canPractice(e, 'pe') && e.category !== 'prep-book')
  return exam ? { material: { kind: 'exam', id: exam.id, section: 'pe' } } : { reason: `本级没有尚未做过且能作答的 ${stage.level === 'C1' ? 'DALF C1' : 'DELF'} 写作样题。` }
}
