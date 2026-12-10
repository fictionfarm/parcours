import { materialWithdrawn } from '../src/learn/pruning.mjs'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { authorName, indexAuthor, looksLikeName } from './bylines.mjs'
import { extractCahiersArticleLayout, renderCahiersPage } from './cahiers-layout.mjs'
import { findIssueFile, issueSortKey, readerText, repairLostLigatures } from './cahiersIndex.mjs'
import { existingBundledPath } from './contentLibrary.mjs'
import { GOOGLE_DRIVE_MIRROR } from './googleDrive.mjs'
import { streamFile } from './edito.mjs'

const appSupport = join(homedir(), 'Library', 'Application Support', 'Parcours')
export const PERSONAL_LIBRARY_ROOT = join(appSupport, 'library', 'Personal')
export const CAHIERS_LIBRARY_ROOT = join(homedir(), 'Library', 'Mobile Documents', 'iCloud~com~apple~iBooks', 'Documents')
// Issues arrive through Apple Books (iCloud) and through the Google Drive mirror; Apple Books wins for the same issue.
export const CAHIERS_ROOTS = [CAHIERS_LIBRARY_ROOT, GOOGLE_DRIVE_MIRROR]
// The local (writable) reading index: refreshes write here, never into the bundled content library.
export const CAHIERS_ARTICLES_PATH = join(appSupport, 'private-data', 'cahiers-articles.json')
let archiveCache
let archiveMtime = ''

/**
 * Issue folders in reading order: the bundled content library's issues (self-use build), then
 * Apple Books and the Google Drive mirror. The first folder wins for the same issue.
 */
export function cahiersRoots(env = process.env) {
  const bundled = existingBundledPath('cahiersIssues', env)
  return bundled ? [bundled, ...CAHIERS_ROOTS] : [...CAHIERS_ROOTS]
}

/** Reading indexes in order: the bundled one (read-only), then the local one refreshes write. */
export function cahiersArticlePaths(env = process.env) {
  const bundled = existingBundledPath('cahiersArticles', env)
  return bundled ? [bundled, CAHIERS_ARTICLES_PATH] : [CAHIERS_ARTICLES_PATH]
}

/** Personal-notes folders in order: bundled `personal/笔记`, then the local library/Personal. */
export function personalLibraryRoots(env = process.env) {
  const bundled = existingBundledPath('personalNotes', env)
  return bundled ? [bundled, PERSONAL_LIBRARY_ROOT] : [PERSONAL_LIBRARY_ROOT]
}

function personalDocumentPath(file) {
  for (const root of personalLibraryRoots()) {
    const path = join(root, file)
    if (existsSync(path)) return path
  }
  return undefined
}

const personalDocuments = [
  {
    id: 'drive-a1-notes', file: 'Notes sur le français A1.pdf', title: '我的 A1 法语笔记', type: 'course',
    levels: ['diagnostic', 'A1', 'A2'], topics: ['发音', '基础语法', '课堂笔记'],
    note: '已接入个人 A1 原始 PDF，可直接馆内阅读。',
  },
  {
    id: 'drive-a2-notes', file: 'Notes sur le français A2.html', title: '我的 A2 法语笔记', type: 'course',
    levels: ['A2', 'B1'], topics: ['词族', '代词', '时态', '课堂笔记'],
    note: '已将个人 A2 笔记转换为本机可读版本，原 DOCX 仍完整保留。',
  },
  {
    id: 'drive-reussir-delf-b2', file: 'Réussir le DELF B2.pdf', title: 'Réussir le DELF B2', type: 'exam',
    levels: ['B2'], topics: ['DELF B2', '审题', '写作', '模拟'],
    note: '已接入个人 DELF B2 备考原书，可直接馆内阅读。',
  },
]

const monthNames = new Map([
  [1, 'Janvier'], [2, 'Février'], [3, 'Mars'], [4, 'Avril'], [5, 'Mai'], [6, 'Juin'],
  [7, 'Juillet–Août'], [8, 'Août'], [9, 'Septembre'], [10, 'Octobre'], [11, 'Novembre'], [12, 'Décembre'],
])
const monthNumbers = new Map([
  ['janvier', 1], ['février', 2], ['mars', 3], ['avril', 4], ['mai', 5], ['juin', 6],
  ['juillet', 7], ['septembre', 9], ['octobre', 10], ['novembre', 11], ['décembre', 12],
])

function normalized(value) { return value.normalize('NFC') }

const cahiersSectionHeadings = [
  ['Courrier des lecteurs', /^courrier des lecteurs(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Courrier des lectrices', /^courrier des lectrices(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Événements', /^[eé]v[ée]nements(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Événement', /^[eé]v[ée]nement(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Films du mois', /^films du mois(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Film du mois', /^film du mois(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Cahier critique', /^cahier critique(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Journal', /^journal(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Archives', /^archives(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Archive', /^archive(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
  ['Disparitions', /^disparitions(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$/iu],
]

/**
 * The index cut « Titre par Auteur » at the FIRST « par » (cahiersIndex.mjs), so « Lumière par la bande par
 * Claire Inventée » was stored as title « Lumière », author « la bande par Claire Inventée » (12-05, seen in the
 * App). Repaired here when read: the author is what follows the last « par », the rest goes back into the
 * title. The stored index (and the article ids made from it) stays as it is.
 */
function rejoinTitlePar(title, author) {
  const parts = String(author ?? '').split(/\s+par\s+/iu)
  if (parts.length < 2) return undefined
  const name = parts.at(-1).trim(), rest = parts.slice(0, -1).join(' par ').trim()
  if (!rest || !name || !looksLikeName(name)) return undefined
  return { title: `${title} par ${rest}`, author: name }
}

/** The index author of an article before indexAuthor's strict check (a title that ran into it is rejoined first). */
export function cahiersIndexAuthor(article) {
  const tidy = normalized(String(article?.title ?? '')).replace(/\s+/g, ' ').trim()
  return rejoinTitlePar(tidy, article?.author)?.author ?? article?.author
}

/**
 * The index author as shown (书库 and the reader): repaired (rejoinTitlePar), then checked by indexAuthor, so a
 * credit or loose text around a name becomes '' (no author: the local rules and 补全作者 can then name one) and a
 * second name run on after the first is cut. The stored index and the article id stay as they are.
 */
export function normalizeCahiersArticle(article) {
  const tidy = normalized(String(article?.title ?? '')).replace(/\s+/g, ' ').trim()
  const rejoined = rejoinTitlePar(tidy, article?.author)
  const title = rejoined?.title ?? tidy
  const indexed = rejoined?.author ?? article?.author
  const checked = typeof indexed === 'string' ? indexAuthor(indexed) : indexed
  const author = checked !== article?.author ? { author: checked } : {}
  const heading = cahiersSectionHeadings.find(([, pattern]) => pattern.test(title))
  if (!heading) return title === article?.title && !('author' in author) ? article : { ...article, title, ...author }
  const [section, pattern] = heading
  return {
    ...article,
    title: title.match(pattern)[1].trim(),
    section,
    ...author,
  }
}

function issueKey(fileName) {
  const name = normalized(fileName).toLocaleLowerCase('fr')
  const year = Number(name.match(/20\d{2}/)?.[0] ?? 0)
  const numericMonth = Number(name.match(/20\d{2}[_ -](0[1-9]|1[0-2])/)?.[1] ?? 0)
  const month = numericMonth || [...monthNumbers].find(([label]) => name.includes(label))?.[1] || 0
  return year * 100 + month
}

function issueTitle(fileName) {
  const key = issueKey(fileName)
  const year = Math.floor(key / 100)
  const month = key % 100
  return `Cahiers du cinéma · ${monthNames.get(month) ?? String(month).padStart(2, '0')} ${year}`
}

function cahiersId(fileName) {
  return `cahiers-${createHash('sha1').update(normalized(fileName)).digest('hex').slice(0, 12)}`
}

function discoverCahiers() {
  if (!existsSync(CAHIERS_LIBRARY_ROOT)) return []
  return readdirSync(CAHIERS_LIBRARY_ROOT, { withFileTypes: true }).flatMap((entry) => {
    const name = normalized(entry.name)
    if (!entry.isFile() || !name.toLocaleLowerCase('fr').includes('cahiers') || extname(name).toLocaleLowerCase('fr') !== '.pdf') return []
    const path = join(CAHIERS_LIBRARY_ROOT, entry.name)
    return [{
      id: cahiersId(entry.name),
      title: issueTitle(entry.name),
      period: issueTitle(entry.name).replace('Cahiers du cinéma · ', ''),
      localPath: `/api/library/private/document?id=${encodeURIComponent(cahiersId(entry.name))}`,
      bytes: statSync(path).size,
      path,
      sortKey: issueKey(entry.name),
    }]
  }).sort((left, right) => right.sortKey - left.sortKey)
}

export function indexedIssuePath(issue, roots = cahiersRoots()) {
  const fileName = normalized(issue?.fileName ?? '')
  if (!fileName || basename(fileName) !== fileName || extname(fileName).toLocaleLowerCase('fr') !== '.pdf') return undefined
  if (cahiersId(fileName) !== issue?.id) return undefined
  return findIssueFile(roots, fileName) ?? join([roots].flat()[0], fileName)
}

function indexedCahiers() {
  try {
    return articleArchive().issues.flatMap((issue) => {
      const path = indexedIssuePath(issue)
      if (!path) return []
      return [{
        id: issue.id,
        title: issue.title,
        period: issue.title.replace('Cahiers du cinéma · ', ''),
        localPath: `/api/library/private/document?id=${encodeURIComponent(issue.id)}`,
        bytes: Number(issue.bytes) || 0,
        path,
        sortKey: issueKey(issue.fileName),
      }]
    })
  } catch {
    return discoverCahiers()
  }
}

function personalResources() {
  return personalDocuments.flatMap((document) => {
    if (!personalDocumentPath(document.file)) return []
    return [{
      ...document,
      source: 'Local', status: 'available',
      license: '个人合法副本，只供本人使用；自用版 App 内置只读副本，不进可对外分发的安装包。',
      tags: ['private-configured', 'user-provided', 'not-bundled'],
      weekIds: document.id === 'drive-reussir-delf-b2' ? [61, 62, 63, 64] : Array.from({ length: 64 }, (_, index) => index + 1),
      localPath: `/api/library/private/document?id=${encodeURIComponent(document.id)}`,
      documentFormat: extname(document.file).toLocaleLowerCase('fr') === '.html' ? 'html' : 'pdf',
    }]
  })
}

export function buildPrivateLibraryCatalog() {
  const magazines = indexedCahiers()
  let readingCount = 0
  try { readingCount = articleArchive().counts.articles } catch { /* Raw PDFs remain usable without the OCR index. */ }
  const items = personalResources()
  if (magazines.length) items.push({
    id: 'drive-cahiers', title: '《Cahiers du cinéma》私人原刊', type: 'magazine',
    levels: ['B1', 'B2'], topics: ['电影', '评论', '文化长读', '艺术写作'], source: 'Local', status: 'available',
    license: '个人合法副本，只供本人使用；自用版 App 内置只读副本，不进可对外分发的安装包。',
    tags: ['private-configured', 'user-provided', 'not-bundled'],
    weekIds: [28, 35, 36, 49, 50, 55, 56, 59, 60, 62],
    note: `已索引 ${magazines.length} 期原刊${readingCount ? `、${readingCount} 个连续精读单元` : ''}；最新为 ${magazines[0].period}。`,
    localPath: 'parcours:cahiers-catalog',
  })
  return {
    configured: items.length > 0,
    items,
    magazines: magazines.map(({ path: _path, sortKey: _sortKey, ...magazine }) => magazine),
    counts: { personalDocuments: items.length - (magazines.length ? 1 : 0), magazines: magazines.length },
  }
}

function resolvePrivateDocument(id) {
  const personal = personalDocuments.find((document) => document.id === id)
  if (personal) {
    return personalDocumentPath(personal.file)
  }
  return indexedCahiers().find((issue) => issue.id === id)?.path
}

export function streamPrivateDocument(request, response, id) {
  const path = resolvePrivateDocument(id)
  if (!path) throw new Error('本机没有找到这份私人资料。')
  const contentType = extname(path).toLocaleLowerCase('fr') === '.html' ? 'text/html; charset=utf-8' : 'application/pdf'
  streamFile(request, response, path, contentType)
}

function validArchive(parsed) {
  return parsed?.schemaVersion === 2 && Array.isArray(parsed.issues) && parsed.issues.length > 0 && Boolean(parsed.counts?.articles)
}

/**
 * Bundled and local indexes merged by issue id (the bundled one wins for the same issue). With one
 * index the result is that index unchanged. Counts are recomputed when two are merged.
 */
export function mergeCahiersArchives(archives) {
  const valid = archives.filter(validArchive)
  if (valid.length <= 1) return valid[0]
  const seen = new Set(), issues = []
  for (const archive of valid) for (const issue of archive.issues) {
    const key = issue.id ?? issue.fileName
    if (seen.has(key)) continue
    seen.add(key); issues.push(issue)
  }
  issues.sort((left, right) => issueSortKey(right.fileName ?? '') - issueSortKey(left.fileName ?? ''))
  const articles = issues.reduce((sum, issue) => sum + (issue.articles?.length ?? 0), 0)
  const readingDays = issues.reduce((sum, issue) => sum + (issue.articles ?? []).reduce((days, article) => days + (Number(article.cadenceDays) || 0), 0), 0)
  const generatedAt = valid.map((archive) => archive.generatedAt).filter(Boolean).sort().at(-1)
  return { ...valid[0], generatedAt, issues, counts: { issues: issues.length, articles, readingDays } }
}

function articleArchive() {
  const paths = cahiersArticlePaths().filter((path) => existsSync(path))
  if (!paths.length) throw new Error('每日电影手册精读尚未配置。')
  const mtime = paths.map((path) => `${path}:${statSync(path).mtimeMs}`).join('|')
  if (archiveCache && archiveMtime === mtime) return archiveCache
  const parsed = mergeCahiersArchives(paths.map((path) => {
    try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return undefined }
  }))
  if (!parsed) throw new Error('每日电影手册精读索引无效。')
  archiveCache = parsed
  archiveMtime = mtime
  return parsed
}

/** Reading level from the article itself, not word count alone: B2 by default, C1 for long pieces, B1 only for a
 * short letters/news column. Derived on load; the stored index keeps whatever its extraction wrote. */
const SHORT_COLUMN = /^(?:courrier des lecteurs|courrier|lettres? de lecteurs?|br[èe]ves?|en bref|[ée]chos|flash|journal)\b/iu
export function cahiersArticleLevel(article) {
  const words = Number(article?.wordCount) || 0
  if (words >= 1500) return 'C1'
  if (words < 400 && SHORT_COLUMN.test(String(article?.section ?? '').trim())) return 'B1'
  return 'B2'
}

function articleSummary({ spreads: _spreads, ...article }) {
  const summary = normalizeCahiersArticle(article)
  return { ...summary, level: cahiersArticleLevel(summary) }
}

/**
 * One issue of the reading index as stored (articles with their page texts) and the path of its PDF when
 * it is on this Mac: for 书库's catalog (libraryCatalog.mjs), which needs the article texts for bylines and
 * the PDF for the cover. Undefined when the index has no such issue; throws like cahiersIndex() when there
 * is no index at all.
 */
export function cahiersArchiveIssue(id) {
  const issue = articleArchive().issues.find((candidate) => candidate.id === id)
  if (!issue) return undefined
  const path = indexedIssuePath(issue)
  return { ...issue, path: path && existsSync(path) ? path : undefined }
}


export function cahiersIndex() {
  const archive = articleArchive()
  return {
    generatedAt: archive.generatedAt,
    counts: archive.counts,
    issues: archive.issues.map(({ articles, fileName: _fileName, ...issue }) => ({
      ...issue,
      documentId: issue.id,
      articles: articles.map(articleSummary),
    })),
  }
}

// The name checks (looksLikeName, isCreditLine, authorName, indexAuthor) live in bylines.mjs with the local
// byline rules; they are still exported from here for the callers that import them from this module.
export { authorName, CREDIT_WORDS, indexAuthor, isCreditLine, looksLikeName, RUN_ON_NAME_WORDS } from './bylines.mjs'

function genericIndexTitle(article) {
  const title = String(article.title ?? '').trim()
  return !title || title === article.section || /^(?:éditorial|courrier des lect|archives?|top 10)/iu.test(title)
}

const foldKey = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
// A byline name: capitalised words of two letters or more (Jean-Marie, Cooper-Hadjian) and lower-case particles.
const HEADING_NAME_WORD = /^(?:\p{Lu}\p{Ll}[\p{Ll}’']*(?:-\p{Lu}[\p{Ll}’'.]*)*|de|du|des|d’|von|van|da|di)$/u
const NOT_A_NAME = new Set(['Le', 'La', 'Les', 'Un', 'Une', 'Des', 'Du', 'Au', 'Aux', 'Et'])
const PHOTO_CREDIT = /^(?:(?:©|PHOTO\b|DR\b)[\s\S]*|[^\p{Ll}]*)$/u

function withinOneEdit(left, right) {
  if (left === right) return true
  if (Math.abs(left.length - right.length) > 1 || right.length < 12) return false
  let start = 0
  while (left[start] === right[start]) start += 1
  return [[1, 1], [1, 0], [0, 1]].some(([skipLeft, skipRight]) => left.slice(start + skipLeft) === right.slice(start + skipRight))
}

/** Index of the first of the tokens ending at `end` whose letters spell one of the title keys. */
function titleStart(tokens, end, keys) {
  let folded = ''
  for (let index = end - 1; index >= 0; index -= 1) {
    folded = `${foldKey(tokens[index][0])}${folded}`
    if (keys.some((key) => withinOneEdit(folded, key))) return index
    if (folded.length > Math.max(...keys.map((key) => key.length)) + 1) return -1
  }
  return -1
}

function findCahiersHeading(text, keys, author) {
  const tokens = [...text.matchAll(/\S+/gu)].map((match) => [match[0], match.index])
  for (let at = tokens.length - 1; at > 0; at -= 1) {
    if (tokens[at][0] !== 'par') continue
    let nameEnd = at + 1
    while (nameEnd < tokens.length && nameEnd - at <= 3 && HEADING_NAME_WORD.test(tokens[nameEnd][0]) && !NOT_A_NAME.has(tokens[nameEnd][0])) nameEnd += 1
    // A third name (Marc Songe Lopez) is kept only when prose does not run on from it.
    if (nameEnd - at > 3 && /^\p{Ll}/u.test(tokens[nameEnd]?.[0] ?? '')) nameEnd -= 1
    const name = tokens.slice(at + 1, nameEnd).map(([word]) => word)
    if (name.length < 2 || !/^\p{Lu}/u.test(name[0])) continue
    for (let words = 0; words <= 12 && words < at; words += 1) {
      const headline = tokens.slice(at - words, at).map(([word]) => word)
      if (words && (!/^[\p{Lu}\p{N}«"“]/u.test(headline[0]) || headline.some((word) => /[.;]$/u.test(word)))) continue
      // A heading that repeats the title is a signature, as at the foot of an editorial.
      if (!words && foldKey(name.join(' ')) !== foldKey(author)) continue
      const start = titleStart(tokens, at - words, keys)
      if (start < 0) continue
      const film = tokens.slice(start, at - words).map(([word]) => word)
      // A match across a full stop is prose, and a capitalised rubric after a capitalised title is not a headline.
      if (film.some((word) => /\p{L}{3}[.!?]$/u.test(word))) continue
      if (words && !/\p{Ll}/u.test(`${film.join(' ')}${headline.join(' ')}`)) continue
      const after = nameEnd < tokens.length ? text.slice(tokens[nameEnd][1]) : ''
      const credit = PHOTO_CREDIT.test(after.trim())
      return {
        film: film.join(' '),
        headline: headline.join(' '),
        author: name.join(' '),
        text: `${text.slice(0, tokens[start][1]).trimEnd()} ${credit ? '' : after}`.trim(),
      }
    }
  }
  return undefined
}

/**
 * A review's headline and byline (« Terre promise par Léo Marchand ») sit beside
 * the film title on the printed page but land after the credits in the text
 * layer. Moves them back to the heading and keeps the film title alongside.
 */
export function relocateCahiersHeading(article) {
  const title = String(article?.title ?? '').trim()
  // Interviews close on « Entretien réalisé par … » and photo captions; their heading is already right.
  if (!title || title.includes(' · ') || /\bEntretien avec\b/iu.test(title) || !Array.isArray(article.spreads)) return article
  const words = title.split(/\s+/u)
  // The credits sometimes give the director's name in the other order: « Liu Yaonan » / « Yaonan Liu ».
  const keys = [...new Set([title, [...words.slice(0, -2), words.at(-1), words.at(-2)].join(' ')].map(foldKey))].filter((key) => key.length >= 6)
  if (!keys.length) return article
  for (const [index, spread] of article.spreads.entries()) {
    const found = findCahiersHeading(String(spread.text ?? ''), keys, article.author)
    if (!found) continue
    return {
      ...article,
      // The page's spelling wins over a typo in the index, unless it only differs by stray spacing (« T odd Haynes »).
      ...(found.headline ? { title: found.headline, film: foldKey(found.film) === foldKey(title) ? title : found.film } : {}),
      author: article.author || authorName(found.author),
      spreads: article.spreads.map((candidate, position) => (position === index ? { ...candidate, text: found.text } : candidate)),
    }
  }
  return article
}

/** The end of an article: ■, which OCR reads as •. */
const END_MARK = /[■•]/u
const FR_MONTHS = '(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)'
/** A review's film sheet: « TITRE (ORIGINAL) Pays, 2023 Réalisation … Durée 1h27 Sortie 8 mai ». */
const FILM_CREDITS = new RegExp(`^\\s*\\p{Lu}[^■]{0,1500}?\\bDurée\\s+\\d+\\s*h\\s*\\d*(?:\\s*min)?(?:\\s+Sortie\\s+(?:le\\s+)?(?:(?:\\d{1,2}(?:er)?\\s+)?${FR_MONTHS}(?:\\s+20\\d{2})?|prochainement|en\\s+salles(?:\\s+le\\s+\\d{1,2}(?:er)?\\s+${FR_MONTHS})?))?`, 'u')

/**
 * Text that opens an article but belongs to the one before: it starts mid-sentence
 * (lower case or punctuation) and runs to that article's end mark ■, followed by
 * its film sheet. The index cuts articles at the page where the next one begins.
 */
export function leadingContinuation(text) {
  const value = String(text ?? '')
  const start = value.search(/\S/u)
  if (start < 0 || !/[\p{Ll},;:.)»]/u.test(value[start])) return undefined
  const end = value.slice(start).search(END_MARK) + start
  if (end < start || end - start > 8000) return undefined
  const credits = value.slice(end + 1).match(FILM_CREDITS)
  const rest = value.slice(end + 1 + (credits?.[0].length ?? 0)).trimStart()
  return { continuation: value.slice(start, end + 1).trim(), credits: credits?.[0].trim(), rest }
}

/** The film sheet after an article's final ■, when nothing but the sheet follows. */
export function splitFilmCredits(text) {
  const value = String(text ?? '')
  const end = Math.max(value.lastIndexOf('■'), value.lastIndexOf('•'))
  if (end < 0) return { text: value }
  // OCR reads the end mark as « • » and sometimes adds a scrap after it (« • cana »).
  const scrap = value.slice(end + 1).match(/^\s*(?:\p{Ll}{1,6}\s+)?/u)?.[0].length ?? 0
  const credits = value.slice(end + 1 + scrap).match(FILM_CREDITS)
  if (!credits || value.slice(end + 1 + scrap + credits[0].length).trim().length > 60) return { text: value }
  return { text: `${value.slice(0, end).trimEnd()} ■`, credits: credits[0].trim() }
}

/** Names glued in the film sheet, « Montage SalomeCherrier ». */
export function spaceGluedNames(credits) {
  return String(credits ?? '').replace(/(\p{Lu}\p{Ll}{4,})(\p{Lu}\p{Ll}{2,})/gu, '$1 $2')
}

/** A capital set apart from the rest of its word, « T orikhu », « New-Y orkaise », unless the rest is a word itself (« A mon »). */
export function rejoinSplitCapitals(text, attested = () => false) {
  return String(text ?? '').replace(/(^|[\s(«\u00a0-])(\p{Lu}) (\p{Ll}{2,})/gu, (whole, before, capital, rest) => {
    const joined = `${capital}${rest}`
    // Two letters are joined only into a known word, and never after a one-letter word (« A la », « Y en »).
    if (rest.length === 2) return !'AÀYO'.includes(capital) && attested(joined.toLowerCase()) ? `${before}${joined}` : whole
    return attested(rest) && !attested(joined) && !attested(joined.toLowerCase()) ? whole : `${before}${joined}`
  })
}

/** A word split before its last one or two letters, « cor ps », when only the joined form is a word. */
export function rejoinShortSplits(text, attested = () => false, commoner = (joined, tail) => attested(joined) && !attested(tail)) {
  return String(text ?? '')
    .replace(/(?<!\p{L})(\p{Ll}{2,}) (\p{Ll}{1,2})(?!\p{L})/gu, (whole, head, tail) => (commoner(`${head}${tail}`, tail) ? `${head}${tail}` : whole))
    // A lone consonant is never a French word: « une r éticence ».
    .replace(/(?<!\p{L})([bcdfghjklmnpqrstvwxz]) (\p{Ll}{3,})(?!\p{L})/gu, (whole, head, tail) => (attested(`${head}${tail}`) ? `${head}${tail}` : whole))
}

/** A photo credit run into the folio of this page, « DULAC DISTRIBUTION 38 ». */
export function dropPhotoCreditFolio(text, page) {
  if (!Number.isInteger(page)) return String(text ?? '')
  return String(text ?? '').replace(new RegExp(`(?<!\\p{L})(?:\\p{Lu}{2,}[\\s’'&-]+){1,5}${page}(?!\\d)\\s*`, 'u'), '')
}

const lastPage = (article) => Math.max(...article.pages)
const firstPage = (article) => Math.min(...article.pages)
// Cut short: no end mark, and the last words (before a stray folio) do not close a sentence.
const openEnded = (text) => !END_MARK.test(String(text ?? '')) && !/[.!?…»”]$/u.test(String(text ?? '').replace(/[\s\d]+$/u, ''))

/** Moves the tail an article lost to the next one back, and takes it out of the next one. */
function stitchContinuations(issue, article) {
  const sorted = [...issue.articles].sort((left, right) => firstPage(left) - firstPage(right))
  const position = sorted.findIndex((candidate) => candidate.id === article.id)
  const next = sorted[position + 1]
  const previous = sorted[position - 1]
  let spreads = article.spreads
  let credits
  if (next && firstPage(next) - lastPage(article) <= 1 && openEnded(spreads.at(-1)?.text)) {
    const found = leadingContinuation(readerText(next.spreads[0]?.text))
    if (found && found.rest.length >= 200) {
      spreads = [...spreads, { page: firstPage(next), text: found.continuation, wordCount: found.continuation.split(/\s+/u).length }]
      credits = found.credits
    }
  }
  if (previous && firstPage(article) - lastPage(previous) <= 1 && openEnded(readerText(previous.spreads.at(-1)?.text))) {
    const found = leadingContinuation(spreads[0]?.text)
    if (found && found.rest.length >= 200) spreads = [{ ...spreads[0], text: found.rest }, ...spreads.slice(1)]
  }
  return { spreads, credits }
}

let archiveWords
let archiveWordsMtime = 0
const repairedTexts = new Map()

/** Words seen at least twice across the archive, so a repaired name or word also appears intact. */
function attestedWord(word) {
  return archiveWordCount(word) >= 2
}

function archiveWordCount(word) {
  if (!archiveWords || archiveWordsMtime !== archiveMtime) {
    archiveWords = new Map()
    archiveWordsMtime = archiveMtime
    for (const issue of articleArchive().issues) for (const article of issue.articles) for (const spread of article.spreads) {
      for (const [match] of String(spread.text ?? '').matchAll(/\p{L}+/gu)) archiveWords.set(match, (archiveWords.get(match) ?? 0) + 1)
    }
  }
  return archiveWords.get(word) ?? 0
}

/** Attested, and far more common than the fragment it would replace (broken words also leave fragments behind). */
function commonerThan(joined, fragment) {
  return attestedWord(joined) && archiveWordCount(joined) >= 5 * archiveWordCount(fragment)
}

async function repairedArticleTexts(id, texts) {
  const key = `${archiveMtime}|${id}|${texts.join('\n').length}`
  if (!repairedTexts.has(key)) {
    if (repairedTexts.size >= 64) repairedTexts.delete(repairedTexts.keys().next().value)
    repairedTexts.set(key, await repairLostLigatures(texts, { attested: attestedWord }))
  }
  return repairedTexts.get(key)
}

/**
 * The article exactly as the PDF's text layer gives it, without the reader's
 * repairs. Verified classroom materials hash this text against the original issue.
 */
export async function cahiersArticleSource(id) {
  if (!/^article-[a-f0-9]{14}$/.test(id)) throw new Error('电影手册文章编号无效。')
  const archive = articleArchive()
  let offset = 0
  for (const issue of archive.issues) {
    const localIndex = issue.articles.findIndex((article) => article.id === id)
    if (localIndex < 0) {
      offset += issue.articles.length
      continue
    }
    const indexedArticle = normalizeCahiersArticle(issue.articles[localIndex])
    let article = indexedArticle
    try {
      const path = indexedIssuePath(issue)
      if (path) {
        const extracted = await extractCahiersArticleLayout(path, indexedArticle)
        const detectedSection = extracted.spreads.find((spread) => spread.section)?.section
        article = {
          ...indexedArticle,
          ...(extracted.detectedTitle ? { title: extracted.detectedTitle } : {}),
          ...(extracted.detectedAuthor ? { author: extracted.detectedAuthor } : {}),
          ...(!indexedArticle.section && detectedSection ? { section: detectedSection } : {}),
          spreads: extracted.spreads,
        }
      }
    } catch { /* Fall back to the prebuilt text index when a private PDF is offline or unreadable. */ }
    return {
      issue: { id: issue.id, title: issue.title, number: issue.number, documentId: issue.id },
      article,
      originalUrl: `/api/library/private/document?id=${encodeURIComponent(issue.id)}`,
      sequence: { index: offset + localIndex + 1, total: archive.counts.articles },
    }
  }
  throw new Error('没有找到这篇电影手册文章。')
}

/** The article for reading: indexed reading order with the text-layer repairs applied. */
export async function cahiersArticle(id) {
  if (!/^article-[a-f0-9]{14}$/.test(id)) throw new Error('电影手册文章编号无效。')
  const archive = articleArchive()
  let offset = 0
  for (const issue of archive.issues) {
    const localIndex = issue.articles.findIndex((article) => article.id === id)
    if (localIndex < 0) {
      offset += issue.articles.length
      continue
    }
    const indexedArticle = normalizeCahiersArticle(issue.articles[localIndex])
    let article = indexedArticle
    try {
      const path = indexedIssuePath(issue)
      if (path) {
        const extracted = await extractCahiersArticleLayout(path, indexedArticle)
        const detectedSection = extracted.spreads.find((spread) => spread.section)?.section
        article = {
          ...indexedArticle,
          // Layout titles help only where the index holds a section label (an
          // editorial); elsewhere they can pick up a pull quote as the title.
          ...(extracted.detectedTitle && genericIndexTitle(indexedArticle) ? { title: extracted.detectedTitle } : {}),
          ...(authorName(extracted.detectedAuthor) && !indexedArticle.author && looksLikeName(authorName(extracted.detectedAuthor)) ? { author: authorName(extracted.detectedAuthor) } : {}),
          ...(!indexedArticle.section && detectedSection ? { section: detectedSection } : {}),
          // Layout extraction can interleave neighbouring columns; keep the indexed
          // reading order for the body and take only page furniture from layout.
          spreads: indexedArticle.spreads.map((spread) => {
            const layout = extracted.spreads.find((candidate) => candidate.page === spread.page)
            const text = readerText(spread.text)
            return layout ? { ...layout, text, wordCount: spread.wordCount } : { ...spread, text }
          }),
        }
      }
    } catch { /* Fall back to the prebuilt text index when a private PDF is offline or unreadable. */ }
    if (article === indexedArticle) article = { ...article, spreads: article.spreads.map((spread) => ({ ...spread, text: readerText(spread.text) })) }
    const stitched = stitchContinuations(issue, article)
    article = { ...article, spreads: stitched.spreads }
    const texts = await repairedArticleTexts(id, article.spreads.map((spread) => spread.text))
    article = relocateCahiersHeading({ ...article, spreads: article.spreads.map((spread, index) => ({ ...spread, text: rejoinShortSplits(rejoinSplitCapitals(dropPhotoCreditFolio(texts[index], spread.page), attestedWord), attestedWord, commonerThan) })) })
    // The headline's opening « stays behind when the headline moves to the heading: « en roue « libre ».
    article = { ...article, spreads: article.spreads.map((spread) => ({ ...spread, text: String(spread.text ?? '').replace(/\s*«[\s\u00a0]*$/u, '') })) }
    // The film sheet reads as reference, not prose: keep it apart from the body.
    const tailIndex = article.spreads.findLastIndex((spread) => String(spread.text ?? '').trim())
    const tail = splitFilmCredits(article.spreads[tailIndex]?.text)
    const credits = stitched.credits ?? tail.credits
    if (tail.credits) article = { ...article, spreads: article.spreads.map((spread, index) => (index === tailIndex ? { ...spread, text: tail.text } : spread)) }
    if (credits) article = { ...article, credits: spaceGluedNames(credits) }
    // A drop cap lost entirely leaves a fragment, « uittant Calcutta »: restore it when exactly one capital makes a word.
    const fragment = String(article.spreads[0]?.text ?? '').match(/^\s*(\p{Ll}[\p{Ll}]*)(?=[\s,’'])/u)?.[1]
    if (fragment && fragment.length >= 3 && !attestedWord(fragment)) {
      const letters = [...'ABCDEFGHIJLMNOPQRSTUVÀÉ'].filter((letter) => attestedWord(`${letter}${fragment}`.toLocaleLowerCase('fr')))
      if (letters.length === 1) article = { ...article, spreads: article.spreads.map((spread, index) => (index === 0 ? { ...spread, text: `${letters[0]}${spread.text.trimStart()}` } : spread)) }
    }
    // A drop cap lost from the text layer leaves the first word in lower case: « difficile de ne pas… ».
    const firstWord = String(article.spreads[0]?.text ?? '').match(/^\s*(\p{Ll}[\p{Ll}’']+)/u)?.[1]
    if (firstWord && attestedWord(firstWord.replace(/[’'].*$/u, ''))) article = { ...article, spreads: article.spreads.map((spread, index) => (index === 0 ? { ...spread, text: spread.text.trimStart().replace(/^\p{Ll}/u, (letter) => letter.toLocaleUpperCase('fr')) } : spread)) }
    // An opening quotation set as a display initial loses its « in the text layer.
    const opening = String(article.spreads[0]?.text ?? '')
    const close = opening.indexOf('»')
    if (close >= 0 && close < 400 && !opening.slice(0, close).includes('«')) article = { ...article, spreads: article.spreads.map((spread, index) => (index === 0 ? { ...spread, text: `«\u00a0${opening.trimStart()}` } : spread)) }
    return {
      issue: { id: issue.id, title: issue.title, number: issue.number, documentId: issue.id, ...(issue.textSource === 'ocr' ? { textSource: 'ocr' } : {}) },
      article,
      originalUrl: `/api/library/private/document?id=${encodeURIComponent(issue.id)}`,
      sequence: { index: offset + localIndex + 1, total: archive.counts.articles },
    }
  }
  throw new Error('没有找到这篇电影手册文章。')
}

export async function cahiersPageImage(id, pageNumber, width = 1000) {
  if (!/^cahiers-[a-f0-9]{12}$/.test(id)) throw new Error('电影手册刊号无效。')
  if (!Number.isInteger(pageNumber) || pageNumber < 1) throw new Error('原刊页码无效。')
  if (!Number.isInteger(width) || width < 320 || width > 1600) throw new Error('原刊图像尺寸无效。')
  const issue = articleArchive().issues.find((candidate) => candidate.id === id)
  if (!issue || pageNumber > issue.pageCount) throw new Error('没有找到这张原刊页。')
  const path = indexedIssuePath(issue)
  if (!path) throw new Error('本机没有找到这期电影手册。')
  return renderCahiersPage(path, pageNumber, width)
}

export async function dailyCahiersArticle(date, decisions = []) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('每日阅读日期无效。')
  const archive = articleArchive()
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000)
  const all = archive.issues.filter((issue) => !materialWithdrawn(decisions, 'magazine', issue.id)).flatMap((issue) => issue.articles).filter((article) => !materialWithdrawn(decisions, 'magazine', article.id))
  if (!all.length) throw new Error('暂时没有推荐文章，可从书架手动打开。')
  // A daily read fits a 15–35 minute day: prefer pieces of roughly 3–8 minutes.
  // Editorials and reviews are continuous prose; news briefs mix captions and listings into the text.
  const prose = (article) => ['Éditorial', 'Cahier critique', 'Film du mois', 'Films du mois'].includes(article.section)
    || (!article.section && / de [A-ZÀ-Ý]/u.test(article.title))
  // Scanned issues are read by OCR and carry more errors; the daily read comes from issues with a text layer.
  const scanned = new Set(archive.issues.filter((issue) => issue.textSource === 'ocr').flatMap((issue) => issue.articles.map((article) => article.id)))
  const fitting = all.filter((article) => article.wordCount >= 400 && article.wordCount <= 1500 && prose(article) && !scanned.has(article.id))
  // The first thing seen should read cleanly: it opens on a sentence (no running head or another
  // article's tail) and closes on the end mark ■, so its page range in the index is right.
  const complete = fitting.filter((article) => {
    const opening = readerText(article.spreads[0]?.text ?? '').trimStart()
    return /^[«"\p{Lu}]/u.test(opening) && !/^(?:[\p{Lu}\d/’'–-]+\s+){2,}/u.test(opening) && article.spreads.some((spread) => /[■•]/u.test(spread.text ?? ''))
  })
  const articles = complete.length ? complete : fitting.length ? fitting : all
  const article = articles[((day % articles.length) + articles.length) % articles.length]
  return { date, ...await cahiersArticle(article.id) }
}
