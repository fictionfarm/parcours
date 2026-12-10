// Incremental Cahiers du cinéma index, ported from script/configure_private_library.py
// so the installed app can add new issues from Apple Books without Python.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { refuseLinks, temporaryBeside } from './safeFiles.mjs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { joinHyphenatedLines } from './lineHyphens.mjs'

const LIGATURE_FIXES = [
  [/\bilm/giu, 'film'], [/\bidèle/giu, 'fidèle'], [/\bOice\b/giu, 'Office'], [/\binalement/giu, 'finalement'],
  [/\bine\b/giu, 'fine'], [/\bines\b/giu, 'fines'], [/\bdéinition/giu, 'définition'], [/\bdéini/giu, 'défini'],
  [/\bdifér/giu, 'différ'], [/\bafaire/giu, 'affaire'], [/\bafect/giu, 'affect'], [/\bofr/giu, 'offr'],
  [/\befet/giu, 'effet'], [/\befect/giu, 'effect'], [/\binsufer/giu, 'insuffer'], [/\bproil/giu, 'profil'],
  [/\bconie/giu, 'confie'], [/\bconiser/giu, 'confiser'], [/\bille/giu, 'fille'], [/\bselie/giu, 'selfie'],
  [/\bmaléi/giu, 'maléfi'], [/\biltre/giu, 'filtre'], [/\binlu/giu, 'influ'], [/\blux\b/giu, 'flux'],
  [/\btraic/giu, 'trafic'], [/\balux/giu, 'afflux'], [/\beic/giu, 'effic'], [/\bigu/giu, 'figu'],
  [/\bsoule/giu, 'souffle'], [/\bgrefe/giu, 'greffe'], [/\bboufon/giu, 'bouffon'], [/\bindéchifr/giu, 'indéchiffr'],
  [/\bafolement/giu, 'affolement'], [/\befondr/giu, 'effondr'], [/\bidentii/giu, 'identifi'], [/\bcoif/giu, 'coiff'],
  [/\beigie/giu, 'effigie'], [/\bdifus/giu, 'diffus'], [/\binofens/giu, 'inoffens'], [/\bboufe\b/giu, 'bouffe'],
  [/\bsacriier/giu, 'sacrifier'], [/\bréairm/giu, 'réaffirm'], [/\beniler/giu, 'enfiler'], [/\bvériier/giu, 'vérifier'],
  [/\bqualii/giu, 'qualifi'], [/\bini\b/giu, 'fini'], [/\bain de\b/giu, 'afin de'], [/\beforce/giu, 'efforce'],
  [/\bpréixe/giu, 'préfixe'], [/\biction\b/giu, 'fiction'], [/\binit\b/giu, 'finit'], [/\bconian/giu, 'confian'],
  [/\bdific/giu, 'diffic'], [/\bafreux/giu, 'affreux'], [/\bleuron/giu, 'fleuron'], [/\blamme/giu, 'flamme'],
  [/\blamboy/giu, 'flamboy'], [/\blamenc/giu, 'flamenc'], [/\blagrant/giu, 'flagrant'], [/\bluid/giu, 'fluid'],
  [/\bleuve/giu, 'fleuve'], [/\bleuri/giu, 'fleuri'], [/\blash-back/giu, 'flash-back'], [/\blo-i\b/giu, 'lo-fi'],
  [/\blegme/giu, 'flegme'], [/\bafranchi/giu, 'affranchi'], [/\brelet/giu, 'reflet'], [/\befort/giu, 'effort'],
  [/\befac/giu, 'effac'], [/\bbufet/giu, 'buffet'], [/\bcamoul/giu, 'camoufl'], [/\brenilent/giu, 'reniflent'],
  [/\braréi/giu, 'raréfi'], [/\binanc/giu, 'financ'], [/\binirm/giu, 'infirm'], [/\binsule/giu, 'insuffle'],
  [/\bixes\b/giu, 'fixes'], [/\binals\b/giu, 'finals'], [/\bartiice/giu, 'artifice'], [/\binal(e|es)?\b/giu, 'final$1'],
  [/\binaux\b/giu, 'finaux'], [/\bixité\b/giu, 'fixité'], [/\bGrifith\b/giu, 'Griffith'], [/\bmèmes\b/giu, 'mêmes'],
  [/\b(sur le|au|du|par le) il\b/giu, '$1 fil'],
]

const LITERAL_FIXES = {
  'R écemment': 'Récemment', 'L e mot': 'Le mot', 'S i l’on': 'Si l’on', 'F in mai': 'Fin mai', 'U ne': 'Une',
  'P armi': 'Parmi', 'C’ est': 'C’est', 'T out': 'Tout', 'Y ouTube': 'YouTube', 'TikT ok': 'TikTok',
  Netlix: 'Netflix', 'Chat GPT': 'ChatGPT', 'il ne suit pas': 'il ne suffit pas', 'sans in': 'sans fin',
  'à la in': 'à la fin', 'ne suit jamais': 'ne suffit jamais', 'sur le il': 'sur le fil', 'science-iction': 'science-fiction',
  mèmes: 'mêmes', 'maléfiq ue': 'maléfique', 'D iicile': 'Difficile', 'diici lement': 'difficilement',
  'Sacr iice': 'Sacrifice', 'son ils': 'son fils', 'ses ils': 'ses fils',
}

const LOST_F_EXCEPTIONS = new Set(['ishii', 'miike', 'morii', 'oshii', 'sharii', 'viskovskii', 'yoshii'])
const LETTER = 'A-Za-zÀ-ÿ'

function restoreLostFLigatures(text) {
  return text.replace(new RegExp(`(?<![${LETTER}])[${LETTER}]+(?![${LETTER}])`, 'gu'), (word) => {
    const lower = word.toLowerCase()
    if (!lower.includes('ii') || LOST_F_EXCEPTIONS.has(lower) || (lower.length <= 6 && /^[ivxlcdm]+e?$/u.test(lower))) return word
    return word.replace(/ii/gu, 'ifi')
  })
}

export function cleanText(text) {
  let value = text.replaceAll('­', '').replaceAll(' ', ' ')
  value = joinHyphenatedLines(value)
  value = value.replace(/\s*\n\s*/gu, ' ')
  value = restoreLostFLigatures(value)
  for (const [source, target] of LIGATURE_FIXES) value = value.replace(source, target)
  for (const [source, target] of Object.entries(LITERAL_FIXES)) value = value.replaceAll(source, target)
  return value.replace(/\s+/gu, ' ').replace(/^[ \n]+|[ \n]+$/gu, '')
}

const READER_FIXES = [
  [/\bictions?\b/gu, (word) => `f${word}`], [/\bdéi(er|ait|aient|ent|é|ée|és|ées|ant)\b/gu, 'défi$1'],
  // A lost fi after a hyphen or before a short word: « petitils », « dans cette in », « Vers la in ».
  [/\bpetit(s?)[‑-]?ils\b/gu, 'petit$1-fils'], [/\bpetite(s?)[‑-]?ille(s?)\b/gu, 'petite$1-fille$2'],
  [/\b(la|cette|une|sa|ta|ma|leur|en|à la|de la) in\b(?![’'-])/gu, '$1 fin'],
  [/\biniltr/gu, 'infiltr'], [/\binluen/gu, 'influen'], [/\bréléch/gu, 'réfléch'], [/\bsuisa/gu, 'suffisa'],
  [/\bsuit\b(?= (?:de|à|pas))/gu, 'suffit'], [/\bconlit/gu, 'conflit'], [/\bdéil/gu, 'défil'],
]

/**
 * Display clean-up for a page of magazine text: drops the running head and
 * folio, rejoins a split drop cap, and repairs common lost fi/fl ligatures.
 */
export function readerText(text) {
  // Some issues export a ligature as its glyph name: « le /f_ilm », « en/f_in ».
  let value = String(text ?? '').replace(/\/(f(?:_[fil])+)/gu, (_, glyph) => glyph.replaceAll('_', ''))
  // Running head and folio, sometimes glued to the issue date: « CAHIER CRITIQUE MAI 202648 ».
  value = value.replace(/^(?:[A-ZÀ-ÖØ-Þ’'&-]+\s){1,4}(?:(?:JANVIER|FÉVRIER|MARS|AVRIL|MAI|JUIN|JUILLET|AOÛT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DÉCEMBRE)\s+20\d{2})?\d{1,3}\s+/u, '')
  // Folio glued to the magazine name or the date, « ÉVÉNEMENT 9CAHIERS DU CINÉMA », « JUILLET-AOÛT 202415 ÉVÉNEMENT »,
  // or a date cut short, « JUILLET- ».
  value = value.replace(/^(?:[A-ZÀ-ÖØ-Þ’'&-]{2,}\s+){0,3}(?:\d{1,3}CAHIERS DU CINÉMA|(?:JUILLET[\s/-]+AOÛT|JANVIER|FÉVRIER|MARS|AVRIL|MAI|JUIN|JUILLET|AOÛT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DÉCEMBRE)[\s-]+20\d{2}\d{1,3})\s+(?:[A-ZÀ-ÖØ-Þ’'&-]{2,}\s+){0,4}/u, '')
    .replace(/^JUILLET\s*[-/]\s+/u, '')
  // A drop cap set apart from its word: « A vant », « L e film », « C ’est » (but « À la », « Y a » are words).
  value = value.replace(/^([A-ZÉ])\s([a-zà-ÿ]{2,})/u, '$1$2').replace(/^([A-XZÉ])\s([a-zà-ÿ](?=[\s’'])|[’'])/u, '$1$2')
  for (const [pattern, replacement] of READER_FIXES) value = value.replace(pattern, replacement)
  // A line-end hyphen kept as a non-breaking hyphen: « por ‑ table », « d’ori‑ gine ».
  value = value.replace(/(\p{Ll})\s?\u2011\s+(\p{Ll})/gu, '$1$2')
  // No space after an elided article or pronoun: « s’ épuise ».
  value = value.replace(/(?<!\p{L})((?:[cdjlmnst]|qu|jusqu|lorsqu|puisqu|quoiqu)[’'])\s+(?=\p{L})/giu, '$1')
  // The euphonic t lost its second hyphen: « murmure-telle » → « murmure-t-elle ».
  value = value.replace(/((?<!\p{L})a|\p{Ll}[ae])-t(elles?|ils?|on)(?!\p{L})/gu, '$1-t-$2')
  // The editorial page also carries the masthead (staff, subscriptions, printer) in its side column.
  value = value.replace(/\s*(?:[\d-]{6,}\s+)?(?:www\.cahiersducinema\.com\s+)?RÉDACTION\s+Rédacteur en chef\b[\s\S]*$/u, (block) => (/Dépôt légal|Commission paritaire|ISBN/u.test(block) ? '' : block))
  // French guillemets and high punctuation never start or end a line on their own.
  return value.replace(/«\s+/gu, '«\u00a0').replace(/\s+([»;:!?])/gu, '\u00a0$1')
}

/**
 * The magazine's fonts map an fi/fl/ff ligature to its last letter only, so the
 * text layer reads « enin », « rélexion », « soufrance ». Each candidate puts an
 * f (or ff) back before one i, l or f; a dictionary decides which one is a word.
 * Self-contained: its source also runs inside the macOS spell-check script.
 */
export function lostLigatureCandidates(word) {
  const candidates = []
  for (let at = 0; at < word.length; at += 1) {
    const letter = word[at].toLowerCase()
    if (letter !== 'i' && letter !== 'l' && letter !== 'f') continue
    for (const insert of at === 0 || letter === 'f' ? ['f'] : ['f', 'ff']) {
      const head = at === 0 && word[0] !== letter ? `${insert.toUpperCase()}${letter}` : `${insert}${word[at]}`
      candidates.push([`${word.slice(0, at)}${head}${word.slice(at + 1)}`, at])
    }
  }
  return candidates
}

const SPELLCHECK_SCRIPT = `ObjC.import('AppKit')
const lostLigatureCandidates = ${lostLigatureCandidates.toString()}
const PREFIXES = ['re', 'ré', 'dé', 'pré', 'in', 'sur', 'co']
function run(argv) {
  const text = argv[0]
  const checker = $.NSSpellChecker.sharedSpellChecker
  const check = (value, start) => checker.checkSpellingOfStringStartingAtLanguageWrapInSpellDocumentWithTagWordCount($(value), start, 'fr', false, 0, null)
  const valid = (value) => Number(check(value, 0).length) === 0
  // A prefixed word the dictionary lacks still counts when its base is a word: re + floraison.
  const prefixed = ([candidate, at]) => PREFIXES.some((prefix) => at >= prefix.length
    && candidate.toLowerCase().startsWith(prefix) && candidate.length - prefix.length >= 5 && valid(candidate.slice(prefix.length)))
  const repairs = (word) => {
    const candidates = lostLigatureCandidates(word)
    const direct = candidates.filter(([candidate]) => valid(candidate))
    return [...new Set((direct.length ? direct : candidates.filter(prefixed)).map(([candidate]) => candidate))]
  }
  const fixes = {}
  const joins = {}
  let start = 0
  while (start < text.length) {
    const range = check(text, start)
    const location = Number(range.location)
    const length = Number(range.length)
    if (!length || location >= text.length) break
    const word = text.slice(location, location + length)
    start = location + length
    if (/^[^a-zà-ÿ]*$/u.test(word.slice(1))) continue
    if (!Object.hasOwn(fixes, word)) fixes[word] = repairs(word)
    // A word broken by stray spacing: « plusieur s ». Names stay as printed.
    const fragment = /^[a-zà-ÿ]/u.test(word) && /^ ([a-zà-ÿ]{1,3})(?![a-zà-ÿ])/u.exec(text.slice(start))
    if (fragment && valid(word + fragment[1])) joins[word + ' ' + fragment[1]] = word + fragment[1]
  }
  return JSON.stringify({ fixes, joins })
}`

/** Asks the macOS French spell checker (on this Mac, no network) which words lost a ligature. */
export function macFrenchSpellcheck(text, { run = execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') return Promise.resolve(undefined)
  return new Promise((resolvePromise) => {
    // `--` ends osascript's options: article text starting with « -e » or « - » (dialogue) is only ever an argument.
    run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SPELLCHECK_SCRIPT, '--', text], { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      if (error) { resolvePromise(undefined); return }
      try { resolvePromise(JSON.parse(stdout)) } catch { resolvePromise(undefined) }
    })
  })
}

const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/**
 * Applies a spell-check report to one text. A word is repaired only when the
 * dictionary accepts exactly one candidate. A capitalised word is often a name or
 * a foreign title (« Rain », « Silent »), so it changes only when the repaired
 * form is attested elsewhere in the magazine (« Truffaut », « enfin »).
 */
export function applyLigatureRepairs(text, report, attested = () => false) {
  let value = String(text ?? '')
  if (!report) return value
  for (const [broken, joined] of Object.entries(report.joins ?? {})) {
    value = value.replace(new RegExp(`(?<!\\p{L})${escapePattern(broken)}(?!\\p{L})`, 'gu'), joined)
  }
  for (const [word, candidates] of Object.entries(report.fixes ?? {})) {
    if (candidates.length !== 1) continue
    const [candidate] = candidates
    if (word[0] !== word[0].toLowerCase() && !attested(candidate) && !attested(candidate.toLowerCase())) continue
    value = value.replace(new RegExp(`(?<!\\p{L})${escapePattern(word)}(?!\\p{L})`, 'gu'), candidate)
  }
  return value
}

/** Repairs lost fi/fl/ff ligatures and split words across an article's pages in one dictionary pass. */
export async function repairLostLigatures(texts, { spellcheck = macFrenchSpellcheck, attested } = {}) {
  const report = texts.some(Boolean) ? await spellcheck(texts.join('\n\n')) : undefined
  return texts.map((text) => applyLigatureRepairs(text, report, attested))
}

const MONTHS = { janvier: 1, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, septembre: 9, octobre: 10, novembre: 11, décembre: 12 }
const MONTH_LABELS = { 1: 'Janvier', 2: 'Février', 3: 'Mars', 4: 'Avril', 5: 'Mai', 6: 'Juin', 7: 'Juillet–Août', 8: 'Août', 9: 'Septembre', 10: 'Octobre', 11: 'Novembre', 12: 'Décembre' }

export function issueSortKey(fileName) {
  const name = fileName.normalize('NFC').toLowerCase()
  const year = name.match(/20\d{2}/u)
  if (!year) return 0
  const numeric = name.match(/20\d{2}[_ -](0[1-9]|1[0-2])/u)
  const month = numeric ? Number(numeric[1]) : (Object.entries(MONTHS).find(([label]) => name.includes(label))?.[1] ?? 0)
  return Number(year[0]) * 100 + month
}

export function issueTitle(fileName) {
  const key = issueSortKey(fileName)
  return `Cahiers du cinéma · ${MONTH_LABELS[key % 100] ?? key % 100} ${Math.floor(key / 100)}`
}

const sha1 = (value) => createHash('sha1').update(value, 'utf8').digest('hex')
export const documentId = (fileName) => `cahiers-${sha1(fileName.normalize('NFC')).slice(0, 12)}`

function layoutSegments(line) {
  return [...line.matchAll(/\S(?:.*?\S)?(?=\s{8,}|$)/gu)].map((match) => [match.index, match[0].trim()])
}

function cleanTocTitle(value) {
  return cleanText(value.split(/\b(?:APPEL|Dans le cadre d’un recensement)\b/u)[0].replace(/\s+/gu, ' ')).replace(/^[ .–-]+|[ .–-]+$/gu, '')
}

const SECTION_HEADINGS = [
  ['Courrier des lecteurs', 'courrier des lecteurs'], ['Courrier des lectrices', 'courrier des lectrices'],
  ['Événements', '[eé]v[ée]nements'], ['Événement', '[eé]v[ée]nement'], ['Films du mois', 'films du mois'],
  ['Film du mois', 'film du mois'], ['Cahier critique', 'cahier critique'], ['Journal', 'journal'],
  ['Archives', 'archives'], ['Archive', 'archive'], ['Disparitions', 'disparitions'],
].map(([section, head]) => [section, new RegExp(`^${head}(?:(?:\\s*[·:–—-]\\s*)|\\s+)(\\S.*)$`, 'iu')])

function normalizeArticleHeading(title) {
  for (const [section, pattern] of SECTION_HEADINGS) {
    const match = title.match(pattern)
    if (match) return [match[1].trim(), section]
  }
  return [title, '']
}

export function parseToc(text, pageCount) {
  const lines = text.split('\n')
  const width = Math.max(160, ...lines.map((line) => line.length))
  const boundary = Math.max(62, Math.floor(width * 0.42))
  const columns = [[], []]
  const latest = [null, null]
  for (const line of lines) {
    for (const [offset, raw] of layoutSegments(line)) {
      const column = offset >= boundary ? 1 : 0
      const match = raw.match(/^(\d{1,3})\s+(.+)$/u)
      if (match && Number(match[1]) >= 5 && Number(match[1]) <= pageCount) {
        const item = { page: Number(match[1]), title: match[2].trim() }
        columns[column].push(item)
        latest[column] = item
      } else if (latest[column] && raw.length > 2 && !/^(?:APPEL|©|[A-ZÀ-Ÿ]+\s+20\d{2}|\d{1,3}\b)/u.test(raw)) {
        latest[column].title += ` ${raw}`
      }
    }
  }
  return [...columns[0], ...columns[1]]
    .map((item) => ({ page: item.page, title: cleanTocTitle(item.title) }))
    .filter((item) => item.title.length >= 3 && !/€|www\.|@cahiers/iu.test(item.title))
}

/** Rebuilds a fixed-width text layout (like pypdf's layout mode) from glyph positions. */
export async function layoutText(page) {
  const content = await page.getTextContent()
  const items = content.items.filter((item) => item.str && item.str.trim())
  if (!items.length) return ''
  const heights = items.map((item) => Math.abs(item.transform[3]) || 10).sort((a, b) => a - b)
  const charWidth = heights[Math.floor(heights.length / 2)] * 0.3
  const rows = []
  for (const item of [...items].sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])) {
    const y = item.transform[5]
    const row = rows.find((candidate) => Math.abs(candidate.y - y) <= 2)
    if (row) row.items.push(item)
    else rows.push({ y, items: [item] })
  }
  return rows.map((row) => {
    let line = ''
    for (const item of row.items.sort((a, b) => a.transform[4] - b.transform[4])) {
      const column = Math.round(item.transform[4] / charWidth)
      if (line.length < column) line = line.padEnd(column, ' ')
      else if (line && !line.endsWith(' ')) line += ' '
      line += item.str
    }
    return line.replace(/\s+$/u, '')
  }).join('\n')
}

async function plainText(page) {
  const content = await page.getTextContent()
  return content.items.map((item) => item.str + (item.hasEOL ? '\n' : '')).join('')
}

const FRONT_MATTER = [
  ['Courrier des lecteurs', /\bCOURRIER DES LECTEURS\b/iu], ['Courrier des lectrices', /\bCOURRIER DES LECTRICES\b/iu],
  ['Archives', /\bARCHIVES\b/iu], ['Top 10 des lecteurs et lectrices', /\bTOP 10\b/iu],
]

function editorialHeading(layout) {
  // Follow the « ÉDITORIAL » column only; the masthead sits in another column.
  const segments = layout.split('\n').flatMap((line) => layoutSegments(line).map(([offset, text]) => ({ offset, text: cleanText(text) })))
  const marker = segments.findIndex((segment) => segment.text.toUpperCase() === 'ÉDITORIAL')
  if (marker < 0) return 'Éditorial'
  const column = segments.slice(marker + 1).filter((segment) => segment.offset >= segments[marker].offset * 0.5).slice(0, 6)
  const byline = column.findIndex((segment) => /^par\s+\S/iu.test(segment.text))
  if (byline < 0) return 'Éditorial'
  const title = column.slice(0, byline).map((segment) => segment.text).join(' ').trim()
  return title ? `${title} ${column[byline].text}` : 'Éditorial'
}

function frontPageTitle(layout, section) {
  const candidates = []
  for (const line of layout.split('\n')) {
    for (const [, fragment] of layoutSegments(line)) {
      const value = cleanText(fragment).replace(/^[ .–—-]+|[ .–—-]+$/gu, '')
      const letters = value.match(/[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]/gu) ?? []
      if (/^©|COURTESY|PHOTO/iu.test(value) || letters.length < 5 || letters.some((letter) => letter !== letter.toUpperCase())) continue
      if (/CAHIERS DU CINÉMA|JUILLET|JANVIER|FÉVRIER|MARS|AVRIL|MAI|JUIN|AOÛT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DÉCEMBRE/iu.test(value)) continue
      if (FRONT_MATTER.some(([, pattern]) => pattern.test(value))) continue
      if (!candidates.includes(value)) candidates.push(value)
    }
  }
  return section.startsWith('Courrier') ? candidates.slice(0, 2).join(' · ') : ''
}

function pageReadingText(text) {
  return cleanText(text.replace(/\bCAHIERS DU CINÉMA\b/giu, '')
    .replace(/\b(?:JANVIER|FÉVRIER|MARS|AVRIL|MAI|JUIN|JUILLET|AOÛT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DÉCEMBRE)\s+20\d{2}\b/giu, ''))
}


const OCR_COLUMNS = 220

/** The Vision helper ships next to the packaged Node runtime; dev builds use SwiftPM's output. */
export function ocrHelperPath(env = process.env) {
  const candidates = [
    env.PARCOURS_OCR_HELPER,
    join(dirname(process.execPath), 'ParcoursOCR'),
    join(dirname(fileURLToPath(import.meta.url)), '..', 'macos', '.build', 'out', 'Products', 'Debug', 'ParcoursOCR'),
  ]
  return candidates.find((candidate) => candidate && existsSync(candidate))
}

export function runOcr(helper, files, { timeout = 30 * 60_000, env, signal } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(helper, files, { maxBuffer: 64 * 1024 * 1024, timeout, killSignal: 'SIGKILL', ...(signal ? { signal } : {}), ...(env ? { env: { ...process.env, ...env } } : {}) }, (error, stdout) => {
      if (error) { rejectPromise(new Error(`本机文字识别失败：${error.message}`)); return }
      resolvePromise(stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line)))
    })
  })
}

/**
 * Lines of printed text only. Vision also reads words inside photographs and
 * credits set vertically along an image; those come back with low confidence or
 * with a box far taller than its characters are wide.
 */
export function readableOcrLines(lines) {
  return lines.filter((line) => {
    if ((line.confidence ?? 1) < 0.5) return false
    const characters = Math.max(1, String(line.text ?? '').replace(/\s+/gu, '').length)
    return line.h / (line.w / characters) <= 3.5
  })
}

/** Rows of recognised lines placed on a fixed character grid, like a layout text dump. */
export function ocrLayoutText(lines) {
  const rows = []
  for (const line of [...lines].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const centre = line.y + line.h / 2
    const row = rows.find((candidate) => Math.abs(candidate.centre - centre) <= Math.max(0.004, line.h * 0.45))
    if (row) row.items.push(line)
    else rows.push({ centre, items: [line] })
  }
  return rows.map((row) => {
    let text = ''
    for (const item of row.items.sort((a, b) => a.x - b.x)) {
      const column = Math.round(item.x * OCR_COLUMNS)
      if (text.length < column) text = text.padEnd(column, ' ')
      else if (text) text += '        '
      text += item.text
    }
    return text.replace(/\s+$/u, '')
  }).join('\n')
}

/** Column by column, top to bottom; full-width lines stay in vertical order. */
function columnOrder(lines) {
  const body = lines.filter((line) => line.w < 0.6)
  const starts = [...new Set(body.map((line) => Math.round(line.x * 50) / 50))].sort((a, b) => a - b)
  const columns = []
  for (const start of starts) {
    if (!columns.length || start - columns.at(-1) > 0.12) columns.push(start)
  }
  const columnOf = (line) => {
    if (line.w >= 0.6) return -1
    let index = 0
    columns.forEach((start, position) => { if (line.x >= start - 0.02) index = position })
    return index
  }
  return [...lines].sort((a, b) => {
    const left = columnOf(a)
    const right = columnOf(b)
    if (left === -1 || right === -1) return a.y - b.y
    return left - right || a.y - b.y
  })
}

/**
 * Reading order of one scanned page. The running text is read column by column;
 * what sits above it (running head, kicker, title, byline) and below it (film
 * sheet, footer) keeps its top-to-bottom order. Bare folios are dropped.
 */
export function ocrPlainText(lines, { margins = true } = {}) {
  // Running heads, folios and the issue date sit in the top and bottom margins. `margins: false` (书库's
  // scanned books, uploadedBooks.mjs) keeps what is printed there: a book's title often sits that high.
  const kept = lines.filter((line) => !/^\s*\d{1,3}\s*$/u.test(line.text) && (!margins || (line.y > 0.045 && line.y + line.h < 0.958)))
  const heights = kept.filter((line) => line.w >= 0.15 && line.w < 0.6).map((line) => line.h).sort((a, b) => a - b)
  const bodyHeight = heights[heights.length >> 1]
  const isBody = (line) => bodyHeight !== undefined && line.w >= 0.15 && line.w < 0.6 && Math.abs(line.h - bodyHeight) <= bodyHeight * 0.35
  // Running text starts where lines first sit side by side in two columns; a centred title never does.
  const body = kept.filter((line) => isBody(line) && kept.some((other) => other !== line && isBody(other)
    && Math.abs(other.y - line.y) < bodyHeight * 0.6 && Math.abs(other.x - line.x) > 0.15))
  if (body.length < 6) return columnOrder(kept).map((line) => line.text).join('\n')
  const top = Math.min(...body.map((line) => line.y))
  const bottom = Math.max(...body.map((line) => line.y + line.h))
  const byPosition = (a, b) => a.y - b.y || a.x - b.x
  const above = kept.filter((line) => line.y + line.h <= top + 0.002).sort(byPosition)
  const below = kept.filter((line) => line.y >= bottom - 0.002).sort(byPosition)
  const middle = kept.filter((line) => !above.includes(line) && !below.includes(line))
  return [...above, ...columnOrder(middle), ...below].map((line) => line.text).join('\n')
}

async function ocrPageSource(pdf, fileName, helper) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const directory = mkdtempSync(join(tmpdir(), 'parcours-ocr-'))
  try {
    const files = []
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number)
      try {
        const base = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: 1800 / base.width })
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
        await page.render({ canvas, viewport }).promise
        const file = join(directory, `page-${String(number).padStart(3, '0')}.png`)
        writeFileSync(file, canvas.toBuffer('image/png'))
        files.push(file)
      } finally { page.cleanup() }
    }
    const results = []
    for (let offset = 0; offset < files.length; offset += 20) {
      const batch = files.slice(offset, offset + 20)
      // A batch normally takes seconds. If one stalls, read its pages one by one, and a
      // page that still stalls once more without the column re-reads, so one page cannot hold up the issue.
      const read = await runOcr(helper, batch, { timeout: 3 * 60_000 }).catch(() => undefined)
      if (read) { results.push(...read); continue }
      for (const file of batch) {
        const page = await runOcr(helper, [file], { timeout: 60_000 })
          .catch(() => runOcr(helper, [file], { timeout: 60_000, env: { PARCOURS_OCR_NO_SPLIT: '1' } }))
          .catch(() => [{ file, lines: [] }])
        results.push(...page)
      }
    }
    const pages = results.map((result) => readableOcrLines(result.lines ?? []))
    if (pages.every((lines) => !lines.length)) throw new Error(`《${fileName}》识别不到文字。`)
    return {
      layout: async (number) => ocrLayoutText(pages[number - 1] ?? []),
      plain: async (number) => ocrPlainText(pages[number - 1] ?? []),
      ocr: true,
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

async function hasTextLayer(pdf) {
  for (let number = 1; number <= Math.min(6, pdf.numPages); number += 1) {
    if ((await (await pdf.getPage(number)).getTextContent()).items.some((item) => item.str?.trim())) return true
  }
  return false
}

export async function extractIssue(path, fileName, options = {}) {
  const data = new Uint8Array(readFileSync(path))
  const task = getDocument({ data, verbosity: 0, isEvalSupported: false, useSystemFonts: false })
  const pdf = await task.promise
  try {
    const pageCount = pdf.numPages
    const page = (number) => pdf.getPage(number)
    let source = { layout: async (number) => layoutText(await page(number)), plain: async (number) => plainText(await page(number)), ocr: false }
    if (!await hasTextLayer(pdf)) {
      // Scanned issues have no text layer: render each page and read it with Vision on this Mac.
      const helper = options.ocrHelper ?? ocrHelperPath()
      if (!helper) throw new Error(`《${fileName}》是扫描版，需要本机文字识别组件。`)
      source = await ocrPageSource(pdf, fileName, helper)
    }
    let entries = []
    for (let index = 2; index <= Math.min(5, pageCount); index += 1) {
      const candidate = parseToc(await source.layout(index), pageCount)
      if (candidate.length > entries.length) entries = candidate
    }
    if (entries.length < 12) throw new Error(`无法识别《${fileName}》的目录页。`)
    const grouped = new Map()
    for (const entry of entries) grouped.set(entry.page, [...(grouped.get(entry.page) ?? []), entry.title])
    let starts = [...grouped.keys()].sort((a, b) => a - b)
    const editorialInjected = starts[0] > 5
    if (editorialInjected) {
      grouped.set(5, [editorialHeading(await source.layout(5))])
      let active = ''
      for (let number = 6; number < starts[0]; number += 1) {
        const layout = await source.layout(number)
        const section = FRONT_MATTER.find(([, pattern]) => pattern.test(layout))?.[0] ?? ''
        if (!section || section === active) continue
        active = section
        const title = frontPageTitle(layout, section)
        grouped.set(number, [title ? `${section} · ${title}` : section])
      }
      starts = [...grouped.keys()].sort((a, b) => a - b)
    }
    const pages = new Map()
    for (let number = 5; number <= pageCount; number += 1) pages.set(number, pageReadingText(await source.plain(number)))
    const textPages = [...pages].filter(([, text]) => (text.match(/[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]/gu) ?? []).length >= 40).map(([number]) => number)
    const lastTextPage = textPages.length ? Math.max(...textPages) : starts.at(-1)
    starts = starts.filter((start) => start <= lastTextPage)
    // The cover usually carries « N° 834 »; on scanned issues it can be set vertically, so look at the first pages too.
    let issueNumber = ''
    for (let number = 1; number <= Math.min(6, pageCount) && !issueNumber; number += 1) issueNumber = (await source.plain(number)).match(/N[º°]\s*(\d{3})/iu)?.[1] ?? ''
    const issueId = documentId(fileName)
    const articles = starts.map((start, index) => {
      const end = index + 1 < starts.length ? starts[index + 1] - 1 : lastTextPage
      const range = Array.from({ length: end - start + 1 }, (_, offset) => start + offset)
      let title = [...new Set(grouped.get(start))].join(' · ')
      const authorMatch = title.match(/\s+par\s+([^·]{2,90})$/iu)
      const author = authorMatch ? authorMatch[1].trim() : ''
      if (authorMatch) title = title.slice(0, authorMatch.index).trim()
      const identityTitle = title
      let section
      ;[title, section] = normalizeArticleHeading(title)
      if (editorialInjected && start === 5) section = 'Éditorial'
      const spreads = range.map((number) => ({ page: number, text: pages.get(number), wordCount: pages.get(number).split(/\s+/u).filter(Boolean).length }))
      const wordCount = spreads.reduce((sum, spread) => sum + spread.wordCount, 0)
      const digestTitle = editorialInjected && start === 5 ? 'Éditorial et courrier des lecteurs' : identityTitle
      return {
        id: `article-${sha1(`${fileName.normalize('NFC')}|${start}|${digestTitle}`).slice(0, 14)}`,
        issueId, title, ...(section ? { section } : {}), author,
        level: wordCount < 900 ? 'B1' : 'B2', pages: range,
        readMinutes: Math.max(3, Math.ceil(wordCount / 180)),
        cadenceDays: wordCount > 1800 || range.length > 4 ? 2 : 1, wordCount,
        focusZh: '先从原刊图像建立语境，再在可选中文字中辨认论点、连接词与作者语气。',
        questionZh: '作者在这篇文章中提出的核心判断是什么？请用法语摘录一句证据。',
        spreads,
      }
    })
    return {
      id: issueId, title: issueTitle(fileName), number: issueNumber, fileName: fileName.normalize('NFC'),
      bytes: statSync(path).size, articles, pageCount, indexedThroughPage: lastTextPage,
      ...(source.ocr ? { textSource: 'ocr' } : {}),
    }
  } finally {
    await task.destroy()
  }
}

const isIssueFile = (name) => name.normalize('NFC').toLowerCase().includes('cahiers') && name.toLowerCase().endsWith('.pdf')

/** Issue PDFs in a folder and, for a synced mirror such as Google Drive, its subfolders. */
function issueFilesIn(root, depth = 4) {
  let entries
  try { entries = readdirSync(root, { withFileTypes: true }) } catch { return [] }
  return entries.flatMap((entry) => {
    if (entry.isDirectory() && depth > 0 && !entry.name.startsWith('.')) return issueFilesIn(join(root, entry.name), depth - 1)
    return entry.isFile() && isIssueFile(entry.name) ? [{ fileName: entry.name.normalize('NFC'), path: join(root, entry.name) }] : []
  })
}

/**
 * Issue PDFs across library folders, newest first. The same issue can sit in
 * Apple Books and in Google Drive under different names
 * (« Cahiers_du_Cinéma_2026_04_fr.pdf », « …_fr..pdf »): the first folder wins.
 */
export function listIssueFiles(roots) {
  const seen = new Set()
  return [roots].flat().filter(Boolean).flatMap((root) => issueFilesIn(root))
    .filter(({ fileName }) => {
      const key = issueSortKey(fileName) || fileName
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((left, right) => issueSortKey(right.fileName) - issueSortKey(left.fileName))
}

/** Where an indexed issue's PDF is now, looking through each library folder. */
export function findIssueFile(roots, fileName) {
  const name = fileName.normalize('NFC')
  for (const root of [roots].flat().filter(Boolean)) {
    if (existsSync(join(root, name))) return join(root, name)
    const nested = issueFilesIn(root).find((file) => file.fileName === name)
    if (nested) return nested.path
  }
  return undefined
}

let refreshing

const FILE_ERROR_CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'ENOSPC', 'EROFS', 'EISDIR', 'ENOTDIR', 'EEXIST', 'EBUSY'])

/**
 * The message shown in Settings when a refresh fails. File-system errors carry
 * the absolute path of the learner's archive, so they become one plain sentence;
 * any other message keeps its text with absolute paths left out.
 */
export function cahiersRefreshErrorMessage(error) {
  const code = typeof error?.code === 'string' ? error.code : ''
  if (FILE_ERROR_CODES.has(code)) return code === 'ENOSPC'
    ? '电影手册索引没有保存：磁盘空间不足。'
    : '电影手册索引没有保存：无法写入本机档案的资料文件夹。'
  const message = error instanceof Error ? error.message : String(error ?? '')
  const redacted = message.replace(/(?:file:\/\/)?(?:~(?=\/)|\/(?:Users|private|var|tmp|Volumes|home|Library|Applications))(?:\/[^\s'"`，。；：）)》]*)?/gu, '…')
  return redacted.trim() || '电影手册索引更新失败。'
}

/**
 * Adds issues present in the library folder but missing from the index.
 * Existing issues are never re-extracted or changed; the previous index is
 * kept as a dated copy before the first write.
 *
 * `indexPath` is the local (writable) index. `knownIndexPaths` are read-only indexes, such as the
 * bundled content library's articles.json: their issues count as known and are not extracted again,
 * and nothing is ever written to them.
 */
export function refreshCahiersIndex({ root, roots = [root], indexPath, knownIndexPaths = [], now = new Date(), extract = extractIssue } = {}) {
  refreshing ??= (async () => {
    // A fresh archive starts at the schema the reader expects (private-library.mjs checks for 2).
    const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { schemaVersion: 2, issues: [], counts: {} }
    const readOnlyIssues = knownIndexPaths.filter((path) => path && path !== indexPath && existsSync(path)).flatMap((path) => {
      try { const parsed = JSON.parse(readFileSync(path, 'utf8')); return Array.isArray(parsed?.issues) ? parsed.issues : [] } catch { return [] }
    })
    const known = new Set([...index.issues, ...readOnlyIssues].filter((issue) => typeof issue?.fileName === 'string')
      .flatMap((issue) => [issue.fileName.normalize('NFC'), issueSortKey(issue.fileName)]))
    known.delete(0)
    const missing = listIssueFiles(roots).filter(({ fileName }) => !known.has(fileName) && !known.has(issueSortKey(fileName)))
    const added = []
    const failed = []
    for (const { fileName, path } of missing) {
      try {
        added.push(await extract(path, fileName))
      } catch (error) {
        failed.push({ fileName, message: error instanceof Error ? error.message : String(error) })
      }
    }
    if (added.length) {
      const issues = [...index.issues, ...added].sort((left, right) => issueSortKey(right.fileName) - issueSortKey(left.fileName))
      const articles = issues.reduce((sum, issue) => sum + issue.articles.length, 0)
      const readingDays = issues.reduce((sum, issue) => sum + issue.articles.reduce((days, article) => days + article.cadenceDays, 0), 0)
      const next = { ...index, generatedAt: now.toISOString(), issues, counts: { issues: issues.length, articles, readingDays } }
      // A new archive has no private-data folder yet. A link on the way (an old trial profile's private-data)
      // is refused, so the index is never written into another profile. The temporary name is unique, so a
      // second refresh (another worker) cannot write into the same one.
      await refuseLinks(indexPath)
      mkdirSync(dirname(indexPath), { recursive: true })
      await refuseLinks(indexPath)
      if (existsSync(indexPath)) copyFileSync(indexPath, `${indexPath}.before-${now.toISOString().replace(/[:.]/gu, '-')}`)
      const partial = temporaryBeside(indexPath)
      try {
        writeFileSync(partial, JSON.stringify(next, null, 2), { flag: 'wx' })
        renameSync(partial, indexPath)
      } catch (error) { rmSync(partial, { force: true }); throw error }
    }
    return {
      added: added.map((issue) => ({ title: issue.title, articles: issue.articles.length })),
      // Image-only PDFs have no text layer and need OCR before they can be read here.
      failed: failed.map((item) => ({ ...item, title: issueTitle(item.fileName) })),
      known: known.size,
    }
  })().finally(() => { refreshing = undefined })
  return refreshing
}
