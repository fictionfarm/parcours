import { requestCahiersPdf } from './cahiers-pdf-process.mjs'
import { joinPrintedLines } from './lineHyphens.mjs'

const ligatureFixes = [
  [/\bilm/giu, 'film'], [/\bidèle/giu, 'fidèle'], [/\bOice\b/giu, 'Office'],
  [/\binalement/giu, 'finalement'], [/\bine\b/giu, 'fine'], [/\bines\b/giu, 'fines'],
  [/\bdéinition/giu, 'définition'], [/\bdéini/giu, 'défini'], [/\bdifér/giu, 'différ'],
  [/\bafaire/giu, 'affaire'], [/\bafect/giu, 'affect'], [/\bofr/giu, 'offr'],
  [/\befet/giu, 'effet'], [/\befect/giu, 'effect'], [/\binsufer/giu, 'insuffer'],
  [/\bproil/giu, 'profil'], [/\bconie/giu, 'confie'], [/\bconiser/giu, 'confiser'],
  [/\bille/giu, 'fille'], [/\bselie/giu, 'selfie'], [/\bmaléi/giu, 'maléfi'],
  [/\biltre/giu, 'filtre'], [/\binlu/giu, 'influ'], [/\blux\b/giu, 'flux'],
  [/\bibre/giu, 'fibre'], [/\bicelle/giu, 'ficelle'], [/\bafab/giu, 'affab'],
  [/\btraic/giu, 'trafic'], [/\balux/giu, 'afflux'], [/\beic/giu, 'effic'],
  [/\bigu/giu, 'figu'], [/\bsoule/giu, 'souffle'], [/\bgrefe/giu, 'greffe'],
  [/\bboufon/giu, 'bouffon'], [/\bindéchifr/giu, 'indéchiffr'],
  [/\bafolement/giu, 'affolement'], [/\befondr/giu, 'effondr'],
  [/\bidentii/giu, 'identifi'], [/\bcoif/giu, 'coiff'], [/\beigie/giu, 'effigie'],
  [/\bdifus/giu, 'diffus'], [/\binofens/giu, 'inoffens'], [/\bboufe\b/giu, 'bouffe'],
  [/\bsacriier/giu, 'sacrifier'], [/\bréairm/giu, 'réaffirm'],
  [/\beniler/giu, 'enfiler'], [/\bvériier/giu, 'vérifier'], [/\bqualii/giu, 'qualifi'],
  [/\bini\b/giu, 'fini'], [/\bain de\b/giu, 'afin de'], [/\beforce/giu, 'efforce'],
  [/\bpréixe/giu, 'préfixe'], [/\biction/giu, 'fiction'], [/\binit\b/giu, 'finit'],
  [/\bconian/giu, 'confian'], [/\bdific/giu, 'diffic'], [/\bafreux/giu, 'affreux'],
  [/\bleuron/giu, 'fleuron'], [/\blamme/giu, 'flamme'], [/\blamboy/giu, 'flamboy'],
  [/\blamenc/giu, 'flamenc'], [/\blagrant/giu, 'flagrant'], [/\bluid/giu, 'fluid'],
  [/\bleuve/giu, 'fleuve'], [/\bleuri/giu, 'fleuri'], [/\blash-back/giu, 'flash-back'],
  [/\blo-i\b/giu, 'lo-fi'], [/\blegme/giu, 'flegme'], [/\bafranchi/giu, 'affranchi'],
  [/\brelet/giu, 'reflet'], [/\befort/giu, 'effort'], [/\befac/giu, 'effac'],
  [/\bbufet/giu, 'buffet'], [/\bcamoul/giu, 'camoufl'], [/\brenilent/giu, 'reniflent'],
  [/\braréi/giu, 'raréfi'], [/\binanc/giu, 'financ'], [/\binirm/giu, 'infirm'],
  [/\binsule/giu, 'insuffle'], [/\bixes\b/giu, 'fixes'], [/\binals\b/giu, 'finals'],
  [/\bartiice/giu, 'artifice'], [/\binal(e|es)?\b/giu, 'final$1'], [/\binaux\b/giu, 'finaux'],
  [/\bixité\b/giu, 'fixité'], [/\bGrifith\b/giu, 'Griffith'], [/\bmèmes\b/giu, 'mêmes'],
  [/\blics\b/giu, 'flics'], [/\b(sur le|sur ce|au|du|par le) il\b/giu, '$1 fil'],
]

const lostFExceptions = new Set(['ishii', 'miike', 'morii', 'oshii', 'sharii', 'viskovskii', 'yoshii'])

function restoreLostFLigatures(text) {
  return text.replace(/\b[A-Za-zÀ-ÿ]+\b/gu, (word) => {
    const lower = word.toLocaleLowerCase('fr')
    if (!lower.includes('ii') || lostFExceptions.has(lower) || (lower.length <= 6 && /^[ivxlcdm]+e?$/u.test(lower))) return word
    return word.replace(/ii/giu, (match) => match === 'II' ? 'IFI' : 'ifi')
  })
}

export function normalizeCahiersText(value) {
  let text = restoreLostFLigatures(String(value ?? '').replaceAll('\u00ad', '').replaceAll('\u00a0', ' '))
  for (const [source, replacement] of ligatureFixes) text = text.replace(source, replacement)
  for (const [source, replacement] of [
    ['R écemment', 'Récemment'], ['L e mot', 'Le mot'], ['S i l’on', 'Si l’on'],
    ['F in mai', 'Fin mai'], ['U ne', 'Une'], ['P armi', 'Parmi'], ['C’ est', 'C’est'],
    ['T out', 'Tout'], ['Y ouTube', 'YouTube'], ['TikT ok', 'TikTok'], ['Netlix', 'Netflix'],
    ['Chat GPT', 'ChatGPT'], ['il ne suit pas', 'il ne suffit pas'], ['sans in', 'sans fin'],
    ['à la in', 'à la fin'], ['ne suit jamais', 'ne suffit jamais'],
    ['science-iction', 'science-fiction'], ['mèmes', 'mêmes'],
    ['maléfiq ue', 'maléfique'], ['D iicile', 'Difficile'], ['diici lement', 'difficilement'],
    ['Sacr iice', 'Sacrifice'], ['son ils', 'son fils'], ['ses ils', 'ses fils'],
  ]) text = text.replaceAll(source, replacement)
  return text.replace(/\s+/gu, ' ').trim()
}

function normalizedKey(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLocaleLowerCase('fr')
}

function itemGeometry(item) {
  const transform = item.transform ?? [0, 0, 0, 0, 0, 0]
  const height = Math.abs(Number(item.height)) || Math.hypot(transform[2], transform[3])
  return {
    str: String(item.str ?? '').replace(/\s+/gu, ' ').trim(),
    x: Number(transform[4]) || 0,
    y: Number(transform[5]) || 0,
    width: Math.abs(Number(item.width)) || 0,
    height,
    horizontal: Math.abs(transform[1]) <= Math.max(0.4, Math.abs(transform[0]) * 0.2)
      && Math.abs(transform[2]) <= Math.max(0.4, Math.abs(transform[3]) * 0.2),
  }
}

function bodyFontSize(items, height) {
  const counts = new Map()
  for (const item of items) {
    if (!item.horizontal || item.y < 28 || item.y > height - 28 || item.height < 8 || item.height > 13.5) continue
    const size = Math.round(item.height * 2) / 2
    counts.set(size, (counts.get(size) ?? 0) + 1)
  }
  return [...counts].sort((left, right) => right[1] - left[1] || Math.abs(left[0] - 10) - Math.abs(right[0] - 10))[0]?.[0] ?? 10
}

function lineFromItems(items, bodyFont) {
  const ordered = [...items].sort((left, right) => left.x - right.x)
  let text = ''
  let end = ordered[0]?.x ?? 0
  for (const item of ordered) {
    const gap = item.x - end
    const lexicalSpace = /[.,;:!?)]$/u.test(text) && /^\p{L}/u.test(item.str)
    const frenchClosingSpace = item.str.startsWith('»') && gap > bodyFont * 0.05
    const frenchOpeningSpace = text.endsWith('«') && gap > bodyFont * 0.05
    const needsSpace = text && (frenchClosingSpace || frenchOpeningSpace || ((gap > Math.max(1, bodyFont * 0.13) || lexicalSpace)
      && !/[([{«“‘’'-]$/u.test(text) && !/^[,.;:!?)}\]»”’]/u.test(item.str)))
    text += `${needsSpace ? ' ' : ''}${item.str}`
    end = Math.max(end, item.x + item.width)
  }
  return {
    x: ordered[0]?.x ?? 0,
    end,
    y: Math.max(...ordered.map((item) => item.y)),
    width: end - (ordered[0]?.x ?? 0),
    text,
  }
}

function buildLines(items, bodyFont) {
  const rows = []
  for (const item of [...items].sort((left, right) => right.y - left.y || left.x - right.x)) {
    const row = rows.find((candidate) => Math.abs(candidate.anchorY - item.y) <= bodyFont * 0.42)
    if (row) row.items.push(item)
    else rows.push({ anchorY: item.y, items: [item] })
  }
  return rows.flatMap(({ items: rowItems }) => {
    const ordered = rowItems.sort((left, right) => left.x - right.x)
    const fragments = []
    for (const item of ordered) {
      const fragment = fragments.at(-1)
      const previous = fragment?.at(-1)
      if (previous && item.x - previous.x - previous.width <= bodyFont * 0.8) fragment.push(item)
      else fragments.push([item])
    }
    return fragments.map((fragment) => lineFromItems(fragment, bodyFont))
  })
}

function joinLines(lines) {
  let text = ''
  for (const line of lines) {
    const current = line.text.trim()
    if (!current) continue
    text = joinPrintedLines(text, current)
  }
  return normalizeCahiersText(text)
}

function titleGroup(items, bodyFont, article) {
  const byline = items.find((item) => item.horizontal && item.height >= bodyFont * 0.8 && item.height <= bodyFont * 1.5 && /^par\s+\S/iu.test(item.str))
  const candidates = items.filter((item) => item.horizontal
    && item.height >= bodyFont * 1.6 && item.height <= bodyFont * 4.5
    && item.str.length >= 4 && item.str.length <= 120)
  const titleItems = candidates.filter((item) => titleSimilarity(item.str, article.title) >= 0.55
    || (byline && item.y > byline.y && item.y - byline.y < bodyFont * 12))
  return { byline, titleItems }
}

function runningSection(items, pageHeight, bodyFont) {
  const label = items.find((item) => item.horizontal && item.y > pageHeight - 35 && item.height <= bodyFont * 1.2
    && /^\p{Lu}[\p{Lu}\p{M} ’'-]{3,30}$/u.test(item.str))?.str
  if (!label) return ''
  return `${label.slice(0, 1)}${label.slice(1).toLocaleLowerCase('fr')}`
}

function titleSimilarity(left, right) {
  const leftWords = new Set(normalizedKey(left).split(' ').filter((word) => word.length > 1))
  const rightWords = new Set(normalizedKey(right).split(' ').filter((word) => word.length > 1))
  if (!leftWords.size || !rightWords.size) return 0
  return [...leftWords].filter((word) => rightWords.has(word)).length / Math.max(leftWords.size, rightWords.size)
}

export function layoutCahiersPage({ items: rawItems, width, height, pageNumber, article = {} }) {
  const items = rawItems.map(itemGeometry).filter((item) => item.str)
  const bodyFont = bodyFontSize(items, height)
  const section = runningSection(items, height, bodyFont) || article.section || ''
  const { byline, titleItems } = titleGroup(items, bodyFont, article)
  const titleY = titleItems.length ? Math.min(...titleItems.map((item) => item.y)) : undefined
  const knownTitle = normalizedKey(article.title)
  const knownAuthor = normalizedKey(article.author)
  const knownAuthorInitials = normalizedKey(String(article.author ?? '').split(/\s+/u).filter(Boolean).map((part) => part[0]).join(' '))
  const contentLeft = titleItems.length && Math.min(...titleItems.map((item) => item.x)) > width * 0.25
    ? Math.min(...titleItems.map((item) => item.x)) - bodyFont * 3
    : undefined
  const signatureAuthor = knownAuthor && items.find((item) => {
    const key = normalizedKey(item.str)
    return (key === knownAuthor || key === knownAuthorInitials) && items.some((marker) => marker.str.includes('■')
      && marker.y >= item.y && marker.y - item.y <= bodyFont * 2 && Math.abs(marker.x - item.x) < width * 0.2)
  })
  const technicalSheetTitle = items.find((item) => {
    const letters = item.str.match(/\p{L}/gu) ?? []
    const uppercaseRatio = letters.length ? letters.filter((letter) => /\p{Lu}/u.test(letter)).length / letters.length : 0
    return letters.length >= 5 && uppercaseRatio >= 0.85 && titleSimilarity(item.str, article.title) >= 0.35
      && items.some((marker) => marker.str.includes('■') && marker.y >= item.y
        && marker.y - item.y <= bodyFont * 3 && Math.abs(marker.x - item.x) < width * 0.2)
  })
  const dropCaps = items.filter((item) => item.horizontal && /^\p{L}[’']?$/u.test(item.str)
    && item.height > bodyFont * 1.5 && item.height < bodyFont * 3)

  const normalItems = items.filter((item) => {
    if (!item.horizontal || item.y < 28 || item.y > height - 28) return false
    if (contentLeft !== undefined && item.x + item.width <= contentLeft) return false
    if (signatureAuthor && item.y < signatureAuthor.y
      && (item.x >= width / 2) === (signatureAuthor.x >= width / 2)) return false
    if (technicalSheetTitle && item.y <= technicalSheetTitle.y + bodyFont * 0.2
      && item.x >= technicalSheetTitle.x - bodyFont * 2) return false
    if (dropCaps.includes(item)) return false
    if (item.str.includes('■')) return false
    if (item.height > bodyFont * 1.45) return false
    const key = normalizedKey(item.str)
    if (!key) return item.height >= bodyFont * 0.72
    if (key === String(pageNumber) || key === 'cahiers du cinema') return false
    const displayTokens = item.str.split(/\s+/u)
    if (displayTokens.length >= 2 && displayTokens.every((token) => /^[\p{Lu}\d]$/u.test(token))) return false
    if (/^(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b/u.test(key)) return false
    if (/^par\s+\S/iu.test(item.str) && (!knownAuthor || key.includes(knownAuthor))) return false
    if (knownAuthor && (key === knownAuthor || key === knownAuthorInitials)) return false
    if (knownTitle && (key === knownTitle || titleSimilarity(key, knownTitle) > 0.86)) return false
    if (item.height >= bodyFont * 0.72) return true
    return items.some((peer) => peer !== item && peer.horizontal && peer.height >= bodyFont * 0.8
      && Math.abs(peer.y - item.y) <= bodyFont * 0.45
      && Math.min(Math.abs(item.x - (peer.x + peer.width)), Math.abs(peer.x - (item.x + item.width))) <= bodyFont * 0.6)
  })

  const lines = buildLines(normalItems, bodyFont).filter((line) => line.text.length > 120
    || titleSimilarity(line.text, article.title) < 0.65)
  for (const cap of dropCaps) {
    const target = lines.filter((line) => line.x >= cap.x + cap.width - bodyFont * 0.3
      && line.x - cap.x - cap.width < bodyFont * 1.5
      && line.y >= cap.y && line.y <= cap.y + cap.height)
      .sort((left, right) => right.y - left.y)[0]
    if (target) target.text = `${cap.str}${target.text}`
  }

  let standfirstLines = []
  if (titleY !== undefined) {
    const aboveTitle = lines.filter((line) => line.y > titleY + bodyFont * 1.2).sort((left, right) => right.y - left.y)
    const groups = []
    for (const line of aboveTitle) {
      const group = groups.at(-1)
      if (group && group.at(-1).y - line.y <= bodyFont * 1.6) group.push(line)
      else groups.push([line])
    }
    standfirstLines = groups.find((group) => group.some((line) => line.width >= width * 0.58)
      && group.reduce((length, line) => length + line.text.length, 0) >= 80) ?? []
  }

  const standfirstSet = new Set(standfirstLines)
  const bodyLines = lines.filter((line) => !standfirstSet.has(line))
  const byReadingOrder = (entries) => entries.sort((a, b) => b.y - a.y || a.x - b.x)
  const wide = bodyLines.filter((line) => line.width >= width * 0.55)
  const columns = []
  for (const line of bodyLines.filter((entry) => !wide.includes(entry)).sort((left, right) => left.x - right.x)) {
    const column = columns.find((candidate) => Math.abs(candidate.x - line.x) <= Math.max(bodyFont * 4.5, width * 0.08))
    if (column) {
      column.lines.push(line)
      column.x = Math.min(column.x, line.x)
    } else columns.push({ x: line.x, lines: [line] })
  }
  let ordered
  if (columns.length >= 2) {
    const top = Math.max(...columns.flatMap((column) => column.lines.map((line) => line.y)))
    ordered = [
      ...byReadingOrder(wide.filter((line) => line.y > top)),
      ...columns.sort((left, right) => left.x - right.x).flatMap((column) => byReadingOrder(column.lines)),
      ...byReadingOrder(wide.filter((line) => line.y <= top)),
    ]
  } else ordered = byReadingOrder(bodyLines)

  const extractedText = joinLines(ordered)
  const extractedStandfirst = joinLines(byReadingOrder(standfirstLines))
  const sourceText = items.map((item) => item.str).join(' ')
  const starCount = sourceText.match(/★/gu)?.length ?? 0
  const letters = extractedText.match(/\p{L}/gu) ?? []
  const uppercaseRatio = letters.length ? letters.filter((letter) => /\p{Lu}/u.test(letter)).length / letters.length : 0
  const visualOnly = starCount >= 8
    || (extractedText.split(/\s+/u).filter(Boolean).length <= 80 && letters.length >= 20 && uppercaseRatio >= 0.72)
  const text = visualOnly ? '' : extractedText
  const standfirst = visualOnly ? '' : extractedStandfirst
  const detectedAuthor = byline?.str.replace(/^par\s+/iu, '').trim() || undefined
  const rawDetectedTitle = joinLines(buildLines(titleItems, bodyFont))
  const detectedTitle = rawDetectedTitle && detectedAuthor
    ? titleSimilarity(rawDetectedTitle, article.title) >= 0.65 ? article.title : rawDetectedTitle
    : undefined

  return {
    page: pageNumber,
    text,
    wordCount: text.split(/\s+/u).filter(Boolean).length,
    illustratedOpener: !text,
    standfirst: standfirst || undefined,
    section: section || undefined,
    detectedTitle,
    detectedAuthor: detectedTitle ? detectedAuthor : undefined,
  }
}

const isolatedPdf = () => process.env.NODE_ENV === 'production' || process.env.PARCOURS_MAC_APP === '1'

export async function extractCahiersArticleLayout(path, article) {
  if (!Array.isArray(article?.pages) || !article.pages.length) throw new Error('电影手册文章缺少页码。')
  if (isolatedPdf()) return requestCahiersPdf('extract', { path, article: { pages: article.pages, title: article.title, author: article.author, section: article.section } })
  return (await import('./cahiers-pdf-core.mjs')).extractCahiersArticleLayout(path, article)
}

export async function renderCahiersPage(path, pageNumber, targetWidth = 1000) {
  if (isolatedPdf()) return Buffer.from(await requestCahiersPdf('render', { path, pageNumber, targetWidth }))
  return (await import('./cahiers-pdf-core.mjs')).renderCahiersPage(path, pageNumber, targetWidth)
}

export async function readCahiersPdfIdentity(path) {
  if (isolatedPdf()) return requestCahiersPdf('identity', { path })
  return (await import('./cahiers-pdf-core.mjs')).readCahiersPdfIdentity(path)
}
