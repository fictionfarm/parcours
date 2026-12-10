import { readFile } from 'node:fs/promises'
import { readingOrder } from './layout.mjs'
import { digest } from './files.mjs'

const integer = (n) => Number.isSafeInteger(n) && n > 0
const headingKey = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const audioTitle = /^transcriptions(?:\s+des\s+(?:enregistrements|audios))?\s*$/iu
const endTitle = /^(?:transcriptions\s+des\s+vid[eé]os|r[eé]f[eé]rences\s+des\s+images|cr[eé]dits)\b/iu
const sectionWord = /^(?:activit[eé]|situation|atelier|phon[eé]tique|vid[eé]o|delf|exercice|exercez-vous|podcast|lexique|grammaire|bilan|j[’']apprends|la (?:fabrique|liaison)|le [«“"]?\s*e\s*[»”"]?\s*muet|les? (?:sons|voyelles|semi-voyelles|consonnes|groupes consonantiques|liaisons)|l[’'](?:intonation|accent|encha[iî]nement))(?=$|[\s,.:…])/iu
const pageMark = /(?:\bp\s*\.\s*|[.…]{2,}\s*)(\d{1,3})(?![\p{L}\p{N}])/iu
const purePageMark = /^[\s.…•·–—-]*p?\s*\.?\s*\d{1,3}\s*$/iu

export async function loadScanToc(path, book) {
  if (!path) return null
  const raw = await readFile(path, 'utf8'), toc = JSON.parse(raw)
  if (toc.book !== book || !Array.isArray(toc.units) || !toc.units.length) throw new Error('--toc 教材编号或 units 无效')
  const units = toc.units.map((u) => ({ ...u, unit: String(u.unit), sections: u.sections ?? [] }))
  const seen = new Set()
  for (const [i, u] of units.entries()) {
    if (!/^\d+$/u.test(u.unit) || seen.has(u.unit) || !u.title?.trim() || !integer(u.startPage) || !integer(u.endPage) || u.endPage < u.startPage || i && u.startPage <= units[i - 1].endPage || !Array.isArray(u.sections)) throw new Error('--toc 单元范围重叠或内容无效')
    seen.add(u.unit)
  }
  const offset = toc.printedPageOffset
  const parsed = offset?.rule?.match(/^printed\s*=\s*(pdfPage|order)\s*([+-])\s*(\d+)$/u)
  if (offset && (!parsed || !integer(offset.validFromPdfPage ?? offset.validFromOrder))) throw new Error('--toc printedPageOffset 无效')
  const pageRule = parsed ? { basis: parsed[1], offset: Number(parsed[3]) * (parsed[2] === '-' ? -1 : 1), validFrom: offset.validFromPdfPage ?? offset.validFromOrder, evidence: offset.evidence } : null
  for (const section of [toc.transcripts, toc.answers].filter(Boolean)) {
    for (const field of ['startPdfPage', 'startPrintedPage', 'endPrintedPage']) if (section[field] !== undefined && !integer(section[field])) throw new Error(`--toc ${field} 无效`)
  }
  return { ...toc, units, pageRule, fingerprint: digest(raw), review: toc.review === 'codex-image-reviewed' ? 'codex-image-reviewed' : 'claude-reviewed' }
}

export async function loadScanReview(path, book) {
  if (!path) return null
  const raw = await readFile(path, 'utf8'), review = JSON.parse(raw)
  if (review.schemaVersion !== 1 || review.book !== book || !Array.isArray(review.pages) || !review.reviewer) throw new Error('--scan-review 版本、教材编号或核对者无效')
  const keys = new Set()
  for (const page of review.pages) {
    if (keys.has(page.key) || !/^(?:\d+|front-\d+)$/u.test(page.key) || !/^[a-f0-9]{64}$/u.test(page.pngHash) || !Array.isArray(page.lines)) throw new Error('--scan-review 页键或图片指纹无效')
    keys.add(page.key)
    const ids = new Set()
    for (const line of page.lines) {
      if (ids.has(line.id) || !/^line-\d+$/u.test(line.id) || typeof line.before !== 'string' || !line.after?.trim() || !line.evidence) throw new Error('--scan-review 行修正无效')
      if (line.bbox && !['x', 'y', 'width', 'height'].every((k) => Number.isFinite(line.bbox[k]))) throw new Error('--scan-review 行框无效')
      ids.add(line.id)
    }
    for (const line of page.insertions ?? []) {
      if (ids.has(line.id) || !/^line-\d+$/u.test(line.id) || !line.text?.trim() || !line.evidence || !line.bbox || !['x', 'y', 'width', 'height'].every((k) => Number.isFinite(line.bbox[k]))) throw new Error('--scan-review 插入行无效')
      ids.add(line.id)
    }
  }
  return { ...review, fingerprint: digest(raw) }
}

/** Apply only visually reviewed, image-bound OCR corrections. Raw OCR survives;
 * structural review never upgrades the words to dual-source verification. */
export function applyScanReview(lines, review, key, pngHash) {
  const page = review?.pages.find((p) => p.key === key)
  if (!page) return lines
  if (page.pngHash !== pngHash) throw new Error(`扫描核对图片指纹不符：${key}`)
  const result = structuredClone(lines)
  for (const correction of page.lines) {
    const line = result.find((l) => l.id === correction.id)
    if (!line || line.text !== correction.before) throw new Error(`扫描核对原行不符：${key}/${correction.id}`)
    line.rawText ??= line.text
    line.text = correction.after
    if (correction.bbox) { line.rawBbox = line.bbox; line.bbox = correction.bbox }
    line.corrections = [...(line.corrections ?? []), { source: 'image-reviewed', reviewer: review.reviewer, before: correction.before, after: correction.after, evidence: correction.evidence }]
  }
  for (const insertion of page.insertions ?? []) {
    if (result.some((l) => l.id === insertion.id)) throw new Error(`扫描核对插入行重复：${key}/${insertion.id}`)
    result.push({ ...insertion, rawText: '', accuracy: 'ocr', confidence: null, corrections: [{ source: 'image-reviewed', reviewer: review.reviewer, before: '', after: insertion.text, evidence: insertion.evidence }] })
  }
  return result
}

export function scanPageRule(book, toc) {
  if (toc?.pageRule) return toc.pageRule
  if (['latelier-a1', 'latelier-a2'].includes(book)) return { basis: 'pdfPage', offset: -2, validFrom: 3, evidence: 'Claude 核对 9 个单元首页；phase2-review-2.md' }
  return null
}

export function footerPages(lines, height, { split = false } = {}) {
  return [...new Set(lines.filter((l) => l.bbox.y >= height * (split ? 0.84 : 0.94)).flatMap((l) => {
    const text = l.text.trim()
    // Footer labels such as "160 cent soixante" / "cent dix-neuf 119".
    const match = text.match(/^(\d{1,3})(?:\s+[\p{L}\s-]+)?$/u) ?? text.match(/^[\p{L}\s-]+\s+(\d{1,3})$/u)
    const label = text.replace(/\d+/gu, '').trim()
    const numberWords = /^(?:(?:un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cent|cents|vingts|et)[\s-]*)+$/iu
    return match && (!label || numberWords.test(label)) ? [+match[1]] : []
  }))]
}

export function scanPageNumber({ order, pdfPage, lines, height }, rule, options) {
  const observed = footerPages(lines, height, options)
  const coordinate = rule?.basis === 'order' ? order : pdfPage
  const page = rule ? coordinate >= rule.validFrom ? coordinate + rule.offset : null : observed.length === 1 ? observed[0] : null
  return { page, observed, evidence: rule ? page === null ? 'unnumbered-before-rule' : 'reviewed-offset' : page === null ? 'unresolved' : 'printed-footer', conflict: page !== null && observed.some((n) => n !== page) }
}

/** Keep the existing bbox column detection, then merge same-row fragments.
 * Works for two columns and the three-column transcription pages in these PDFs.
 * Do not treat a low wide footer as a new reading band. */
export function scanReadingOrder(lines, width, height, { split = false } = {}) {
  const content = lines.filter((l) => !footerPages([l], height, { split }).length)
  const firstPass = readingOrder(content, width)
  const anchors = [...new Set(firstPass.map((l) => l.column).filter((n) => n >= 0))].sort((a, b) => a - b).map((column) => {
    const local = firstPass.filter((l) => l.column === column && l.bbox.width > width * 0.1)
    return { column, x: Math.min(...local.map((l) => l.bbox.x)) }
  })
  // Vision occasionally returns the previous column's dotted page marker and
  // the next column's Piste heading in ONE bbox. Split only that explicit form;
  // the new bbox is an estimate, while rawText and the original id stay intact.
  const separated = firstPass.flatMap((line) => {
    const match = line.text.match(/^([.…]+\s*(?:p\.\s*)?\d{1,3})\s+((?:[•●▪■►▶▸DOLIC]\s+)?Piste\s*\d+.*)$/iu)
    const next = anchors.find((a) => a.x > line.bbox.x && a.x < line.bbox.x + line.bbox.width)
    if (!match || !next) return [line]
    return [
      { ...line, text: match[1], bbox: { ...line.bbox, width: next.x - line.bbox.x }, layoutCorrection: 'split-cross-column-header' },
      { ...line, text: match[2], bbox: { ...line.bbox, x: next.x, width: line.bbox.x + line.bbox.width - next.x }, layoutCorrection: 'split-cross-column-header' },
    ]
  })
  const ordered = readingOrder(separated, width), rows = []
  for (const line of ordered) {
    const prior = rows.at(-1)
    if (prior && prior.column === line.column && Math.abs(prior.bbox.y - line.bbox.y) <= Math.max(prior.bbox.height, line.bbox.height) * 0.55) {
      prior.parts.push(line)
      const parts = [...prior.parts].sort((a, b) => a.bbox.x - b.bbox.x)
      prior.text = parts.map((p) => p.text).join(' ')
      prior.sourceLineIds = parts.map((p) => p.id)
      const left = Math.min(...parts.map((p) => p.bbox.x)), top = Math.min(...parts.map((p) => p.bbox.y))
      prior.bbox = { x: left, y: top, width: Math.max(...parts.map((p) => p.bbox.x + p.bbox.width)) - left, height: Math.max(...parts.map((p) => p.bbox.y + p.bbox.height)) - top }
    } else rows.push({ ...line, parts: [line], sourceLineIds: [line.id] })
  }
  return rows
}

export function scanTranscriptHeader(text) {
  const cleaned = text.trim().replace(/^(?:[•●▪■►▶▸®©□◦·–—_*>|-]\s*)+/u, '')
  const explicit = cleaned.match(/^(?:[A-Z0-9]\s+)?Piste\s*(\d{1,3})\b\s*[:.–-]?\s*(.*)$/iu)
  const compact = cleaned.match(/^(?:[DOLIC][\])]?\s*|1\s+)?(\d{1,3})\s+(.*)$/u)
  const match = explicit ?? compact
  if (!match || +match[1] < 1 || +match[1] > 200 || !explicit && !sectionWord.test(match[2])) return null
  return { piste: +match[1], page: Number(match[2].match(pageMark)?.[1]) || null, label: match[2] }
}

/** A transcription section is bounded; never absorb the following videos or credits. */
export function scanTranscriptPages(pages, toc) {
  const ordered = [...pages].sort((a, b) => a.order - b.order)
  let active = false
  return ordered.filter((p) => {
    const headings = p.lines.filter((l) => l.bbox.y < p.height * 0.2)
    if (headings.some((l) => endTitle.test(l.text.trim()))) active = false
    else if (toc?.transcripts?.startPdfPage ? p.pdfPage === toc.transcripts.startPdfPage : toc?.transcripts?.startPrintedPage ? p.page === toc.transcripts.startPrintedPage : headings.some((l) => audioTitle.test(l.text.trim()))) active = true
    // Partial imports may start inside the reviewed range.
    if (toc?.transcripts && !headings.some((l) => endTitle.test(l.text.trim())) && !active && p === ordered[0]) {
      const start = toc.transcripts.startPdfPage ?? toc.transcripts.startPrintedPage
      const at = toc.transcripts.startPdfPage ? p.pdfPage : p.page
      active = at >= start && (toc.transcripts.endPrintedPage ? p.page <= toc.transcripts.endPrintedPage : headings.some((l) => scanTranscriptHeader(l.text)))
    }
    if (toc?.transcripts?.endPrintedPage && p.page > toc.transcripts.endPrintedPage) active = false
    return active
  })
}

export function splitScanTranscripts(pages, { unitTitles = [], endOrder, maxPiste = 200 } = {}) {
  const transcripts = [], issues = [], titles = new Set(['Bienvenue !', 'Nouveau départ', 'Suivez le guide !', 'OUTILS DE LA CLASSE', 'Épreuve du DELF', ...unitTitles].map(headingKey))
  let current, lastOrder, lastPiste = 0
  for (const page of [...pages].sort((a, b) => a.order - b.order)) {
    if (lastOrder !== undefined && page.order !== lastOrder + 1) { if (current) current.incomplete = true; current = undefined }
    lastOrder = page.order
    const lines = scanReadingOrder(page.lines, page.width, page.height, { split: ['left', 'right'].includes(page.half) })
    const heights = lines.map((l) => l.bbox.height).sort((a, b) => a - b), bodyHeight = heights[Math.floor(heights.length / 2)] ?? 0
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], text = line.text.trim()
      const runningTitle = /^(?:OUTILS DE LA CLASSE|[ÉE]preuve du DELF)\s*$/iu.test(text)
      const unitTitle = titles.has(headingKey(text)) && !/^[-–—]/u.test(text) && (!current || line.bbox.height > bodyHeight * 1.2)
      if (!text || audioTitle.test(text) || /^unit[eé]\s*\d+\s*$/iu.test(text) || runningTitle || unitTitle) continue
      const header = scanTranscriptHeader(text)
      if (header && header.piste > maxPiste) {
        issues.push({ type: 'transcript-number-out-of-range', piste: header.piste, maximum: maxPiste, order: page.order, text })
        if (current) { current.incomplete = true; current.reviewReason = 'unresolved-transcript-boundary' }
      }
      const damagedNumber = !header && text.match(/^[•●▪■►▶▸®©□◦·*>|]\s*(?:Piste\s*)?([\d][\d\p{L}]{0,3})\s+(.+)$/iu)
      if (damagedNumber && sectionWord.test(damagedNumber[2]) && /\p{L}/u.test(damagedNumber[1])) {
        issues.push({ type: 'transcript-header-unresolved', order: page.order, text })
        if (current) { current.incomplete = true; current.reviewReason = 'unresolved-transcript-boundary' }
      }
      if (header && header.piste <= maxPiste && header.piste > lastPiste) {
        let consumed = 0
        // Only heading continuations are consumed. A page marker can be on the
        // next two rows, but dialogue preceding it must stay in the body.
        if (!header.page) for (let distance = 1; distance <= 2; distance++) {
          const next = lines[i + distance]
          if (!next || next.column !== line.column || scanTranscriptHeader(next.text) || next.bbox.y - line.bbox.y > line.bbox.height * 4) break
          const joined = header.label + ' ' + lines.slice(i + 1, i + distance + 1).map((l) => l.text).join(' ')
          const pageMatch = joined.match(pageMark)
          if (pageMatch) { header.page = +pageMatch[1]; header.label = joined; consumed = distance; break }
          if (!/^(?:Activit[eé]|[\p{L}’' -]+[.…]{2,})/iu.test(next.text)) break
        }
        if (lastPiste && header.piste !== lastPiste + 1) issues.push({ type: 'transcript-number-gap', after: lastPiste, next: header.piste, order: page.order })
        lastPiste = header.piste
        current = { kind: 'audio', ...header, text: '', accuracy: 'ocr', sourcePages: [page.page ?? page.order], sourceOrders: [page.order], sourceLineIds: [], body: [] }
        transcripts.push(current); i += consumed
        continue
      }
      if (header && header.piste <= lastPiste) issues.push({ type: 'transcript-number-not-increasing', piste: header.piste, after: lastPiste, order: page.order, text })
      if (purePageMark.test(text) && /[p.…]/iu.test(text)) {
        issues.push({ type: 'orphan-transcript-page-reference', order: page.order, text }); continue
      }
      if (current) {
        current.body.push(text); current.sourceLineIds.push(...line.sourceLineIds.map((id) => ({ order: page.order, id })))
        if (!current.sourceOrders.includes(page.order)) { current.sourceOrders.push(page.order); current.sourcePages.push(page.page ?? page.order) }
      } else if (text.length > 15) issues.push({ type: 'orphan-transcript-line', order: page.order, text })
    }
  }
  if (current && endOrder !== undefined && lastOrder < endOrder) current.incomplete = true
  for (const t of transcripts) {
    const ordered = orderLetteredItems(t.body)
    t.text = ordered.lines.join('\n').trim(); delete t.body
    if (ordered.changed) t.layoutCorrections = ['lettered-items-column-order']
    if (!t.text || !t.page) t.incomplete = true
    if (!t.page) { t.reviewReason ??= 'missing-page-reference'; issues.push({ type: 'transcript-page-unresolved', piste: t.piste, sourceOrders: t.sourceOrders }) }
    else if (!t.text) t.reviewReason ??= 'empty-transcript'
  }
  return { transcripts, issues }
}

/** a/d, b/e, c/f is a two-column exercise inside one transcription column.
 * Reorder only a complete, unambiguous alphabetic list; retain all wording. */
export function orderLetteredItems(lines) {
  const output = []
  let changed = false
  for (let i = 0; i < lines.length; i++) {
    if (!/^a\.\s/u.test(lines[i])) { output.push(lines[i]); continue }
    let end = i + 1
    while (end < lines.length && /^[a-z]\.\s/u.test(lines[end])) end++
    const block = lines.slice(i, end), parts = block.flatMap((l) => l.split(/\s+(?=[a-z]\.\s)/u)), sorted = [...parts].sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0))
    if (parts.length > block.length && sorted.every((p, j) => p.charCodeAt(0) === 97 + j)) { output.push(...sorted); changed = true }
    else output.push(...block)
    i = end - 1
  }
  return { lines: output, changed }
}

export function answerSectionPages(pages, toc) {
  const ordered = [...pages].sort((a, b) => a.order - b.order)
  const startPage = toc?.answers?.startPrintedPage, endPage = toc?.answers?.endPrintedPage ?? (toc?.transcripts?.startPrintedPage ? toc.transcripts.startPrintedPage - 1 : null)
  let active = false
  return ordered.filter((page) => {
    // An entry "Corrigés p.100" in the contents is never an opening heading.
    const top = page.lines.filter((l) => l.bbox.y < page.height * 0.2)
    if (top.some((l) => audioTitle.test(l.text.trim()) || endTitle.test(l.text.trim()))) active = false
    else if (top.some((l) => /^corrig[eé]s\s*$/iu.test(l.text.trim()))) active = true
    if (startPage !== undefined) return page.page >= startPage && (endPage === null || page.page <= endPage)
    return active
  })
}
