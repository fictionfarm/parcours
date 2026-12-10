import { circleOrder } from './circles.mjs'
import { answerTarget } from './sample.mjs'

export const normalized = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/gu, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const directive = /^(?:compl[eé]tez|choisissez|transformez|mettez|r[eé]pondez|associez|reliez|faites|continuez|situez|remplacez|retrouvez|conjuguez|r[eé][eé]crivez|[eé]crivez|imaginez|d[eé]crivez|donnez|utilisez|posez|attribuez|pr[eé]sentez|interrogez|nommez|vrai\s+ou\s+faux|[eé]liminez|soulignez|cochez|classez|quels?|quelles?|que\s|à\s+vous)/iu
const hasDirective = (text) => text.split(/[.!?»]/u).some((part) => directive.test(part.trim()))
const circles = ['①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳', '❶❷❸❹❺❻❼❽❾❿', '➊➋➌➍➎➏➐➑➒➓']
export function exerciseMarker(text, { answers = false } = {}) {
  const value = text.trim()
  for (const set of circles) { const n = [...set].indexOf(value[0]); if (n >= 0) return { number: n + 1, rest: value.slice(1).trim(), evidence: 'circled-number' } }
  let match = /^(?:\((\d{1,2})\)|\[(\d{1,2})\])\s*(.*)$/u.exec(value)
  if (match) return { number: Number(match[1] ?? match[2]), rest: match[3], evidence: 'enclosed-number' }
  match = /^(\d{1,2})([.)]?)[ \t]+(.*)$/u.exec(value)
  // A dot belongs to a numbered subquestion, even when it starts with a verb.
  if (match && !match[2] && (hasDirective(match[3]) || answers)) return { number: Number(match[1]), rest: match[3], evidence: 'ocr-number-and-layout' }
  return null
}
export function normalizeBlanks(text) {
  const normalizedText = text.replace(/[_＿﹏]+(?:[ \t]*[_＿﹏]+)*/gu, '___')
  return { text: normalizedText, blanks: (normalizedText.match(/___/gu) ?? []).length }
}
export function exerciseKind(instruction) {
  const s = normalized(instruction)
  if (/\b(librement|expression libre|reponse personnelle|reponses personnelles)\b/u.test(s) || /^a vous\b/u.test(s)) return 'free'
  if (/\b(associez|reliez|faites correspondre)\b/u.test(s)) return 'match'
  if (/\b(choisissez|cochez|vrai ou faux|eliminez l intrus|soulignez)\b/u.test(s)) return 'choose'
  if (/\b(transformez|reecrivez|selon le modele|sur le modele|comme dans le modele)\b/u.test(s) || /mettez .*(pluriel|singulier|passe|present|futur)/u.test(s)) return 'transform'
  if (/\b(completez|remplissez)\b/u.test(s)) return 'fill-blank'
  return 'other'
}
const centerY = (line) => line.bbox.y + line.bbox.height / 2
const rowOrder = (a, b) => Math.abs(a.bbox.x - b.bbox.x) > Math.min(a.bbox.height, b.bbox.height) * 0.5 && Math.abs(centerY(a) - centerY(b)) <= Math.max(a.bbox.height, b.bbox.height) * 0.55 ? a.bbox.x - b.bbox.x : centerY(a) - centerY(b)

// Vision often recognizes a disk as a bare digit in a separate observation.
// Merge only same-row right neighbours; numbered subitems retain their dot.
export function structuralLines(page, { answers = false } = {}) {
  const lines = structuredClone(page.lines).sort(rowOrder).map((l) => ({ ...l, lineIds: l.lineIds ?? [l.id] }))
  const removed = new Set()
  const markers = (page.circleMarkers ?? []).toSorted(circleOrder)
  for (const [i, c] of markers.entries()) {
    const b = c.bbox, cy = b.y + b.height / 2
    for (const l of lines) {
      if (/^[\d.•·]+$/u.test(l.text.trim()) && l.bbox.x >= b.x - b.width * 0.15 && l.bbox.x + l.bbox.width <= b.x + b.width * 1.15 && Math.abs(l.bbox.y + l.bbox.height / 2 - cy) < b.height) removed.add(l)
    }
    const right = lines.filter((l) => !removed.has(l) && !l.circleId && l.bbox.x >= b.x + b.width * 0.75 && l.bbox.x - b.x - b.width < page.width * 0.15 && Math.abs(centerY(l) - cy) < Math.max(l.bbox.height, b.height) * 0.95).sort((a, b) => Math.abs(centerY(a) - cy) - Math.abs(centerY(b) - cy) || a.bbox.x - b.bbox.x)[0]
    if (right) removed.add(right)
    const rest = right?.text ?? ''
    lines.push({ id: c.id, text: rest, lineIds: right?.lineIds ?? [], circleId: c.id, circle: c,
      markerNumber: c.recognizedNumber ?? (answers ? null : i + 1), markerRest: rest, markerEvidence: 'image-circle', numberSource: c.numberSource ?? 'order',
      // OCR's first text row is the anchor on skewed photographs.
      bbox: { x: b.x, y: right?.bbox.y ?? b.y, width: b.width, height: right?.bbox.height ?? b.height } })
  }
  // Vision can return the chapter number and title as two observations.
  for (const l of lines) if (/^chapitre\s+\d{1,2}$/iu.test(l.text.trim())) {
    const next = lines.find((r) => r !== l && !removed.has(r) && r.bbox.x > l.bbox.x + l.bbox.width && Math.abs(r.bbox.y - l.bbox.y) < l.bbox.height * 0.6)
    if (next) { l.text += ` ${next.text}`; l.lineIds.push(...next.lineIds); removed.add(next) }
  }
  const banner = lines.find((l) => /^E\s*X\s*E\s*R\s*C\s*I\s*C\s*E\s*S$/iu.test(l.text.trim()))
  for (const line of lines) {
    if (removed.has(line) || line.circleId || answers && page.circleMarkers || !/^\d{1,2}$/u.test(line.text.trim()) || line.bbox.x > page.width * 0.8 || line.bbox.y > page.height * 0.94) continue
    const right = lines.filter((l) => l !== line && !removed.has(l) && l.bbox.x >= line.bbox.x + line.bbox.width && l.bbox.x - line.bbox.x - line.bbox.width < page.width * 0.13 && Math.abs((l.bbox.y + l.bbox.height / 2) - (line.bbox.y + line.bbox.height / 2)) < Math.max(l.bbox.height, line.bbox.height) * 0.8).sort((a, b) => a.bbox.x - b.bbox.x)[0]
    if (!right || !answers && !hasDirective(right.text) && !(banner && line.bbox.y > banner.bbox.y)) continue
    line.markerNumber = Number(line.text.trim()); line.markerRest = right.text
    line.text += ` ${right.text}`; line.lineIds.push(...right.lineIds); removed.add(right)
  }
  return lines.filter((l) => !removed.has(l)).sort(rowOrder)
}
function contentLines(page) {
  return structuralLines(page).filter((l) => l.bbox.y < page.height * 0.96 && !/^(?:E\s*X\s*E\s*R\s*C\s*I\s*C\s*E\s*S|Tests?\s+\d)/iu.test(l.text.trim()) && !(l.bbox.y > page.height * 0.86 && /^(?:\d{1,3}|.*[•·]\s*\d{1,3}|\d{1,3}\s*[•·].*)$/u.test(l.text.trim())) && l.bbox.width >= l.bbox.height * 0.5)
}
export function chapterHeading(text) {
  const match = /^(?:chapitre\s+)?(\d{1,2})[.\s–-]+(.+)$/iu.exec(text.trim())
  if (!match || directive.test(match[2]) || /\d+[.)]/u.test(match[2])) return null
  const title = match[2].replace(/\s*Exercices?\s+p\s*\..*$/iu, '').replace(/[.\s]+$/u, '')
  if (!title || (title.match(/\p{L}/gu) ?? []).length < 4 || !/^chapitre\b/iu.test(text) && title !== title.toLocaleUpperCase('fr') && !/Exercices?\s+p\s*\./iu.test(text)) return null
  return { number: Number(match[1]), title }
}

export function collectChapters(questionPages, answerPages) {
  const found = new Map(), issues = []
  const add = (chapter, page, evidence) => {
    if (!chapter || !Number.isSafeInteger(page) || page < 1) return
    const existing = found.get(chapter.number)
    if (existing && normalized(existing.title) !== normalized(chapter.title)) issues.push({ type: 'chapter-title-conflict', number: chapter.number, titles: [existing.title, chapter.title] })
    const entry = existing ?? { ...chapter, startPage: page, endPage: page, accuracy: 'ocr', review: 'pending-claude', evidence: [] }
    entry.startPage = Math.min(entry.startPage, page); entry.endPage = Math.max(entry.endPage, page); entry.evidence.push(evidence)
    found.set(chapter.number, entry)
  }
  for (const p of questionPages) {
    const lines = structuralLines(p)
    const toc = lines.some((l) => /sommaire|table des mati[eè]res/iu.test(l.text))
    for (const [i, l] of lines.entries()) {
      if (toc) {
        const m = /^(\d{1,2})\s+(.+?)\s*[.…]{2,}\s*(\d{1,3})\s*$/u.exec(l.text.trim())
        if (m) add({ number: +m[1], title: m[2] }, +m[3], { role: 'questions', pdfPage: p.pdfPage, lineIds: l.lineIds, kind: 'contents' })
      } else if (l.bbox.y < p.height * 0.23) {
        let heading = chapterHeading(l.text), ids = l.lineIds
        if (!heading && /^\d{1,2}$/u.test(l.text.trim())) {
          const next = lines[i + 1]
          if (next) { heading = chapterHeading(`${l.text} ${next.text}`); ids = [...ids, ...next.lineIds] }
        }
        add(heading, p.page, { role: 'questions', pdfPage: p.pdfPage, lineIds: ids, kind: 'heading' })
      }
    }
  }
  let current = null
  for (const p of answerPages) for (const l of structuralLines(p, { answers: true })) {
    const heading = chapterHeading(l.text)
    if (heading) current = heading
    const target = /Exercices?\s+p\s*\.\s*(\d{1,3})/iu.exec(l.text)
    if (target && current) add(current, Number(target[1]), { role: 'answers', pdfPage: p.pdfPage, lineIds: l.lineIds, kind: 'answer-heading' })
  }
  const chapters = [...found.values()].sort((a, b) => a.startPage - b.startPage)
  // Extend observed ranges only to question pages with the same running header.
  for (const p of questionPages.filter((p) => p.page !== null)) {
    const headers = p.lines.filter((l) => l.bbox.y < p.height * 0.12).map((l) => normalized(l.text))
    const matches = chapters.filter((c) => headers.includes(normalized(c.title)))
    if (matches.length === 1) matches[0].endPage = Math.max(matches[0].endPage, p.page)
  }
  for (const c of chapters) c.rangeBasis = 'observed-pages-only'
  return { chapters, issues }
}

function chapterFor(page, chapters) {
  const headers = page.lines.filter((l) => l.bbox.y < page.height * 0.15).map((l) => normalized(l.text))
  const exact = chapters.filter((c) => headers.includes(normalized(c.title)))
  const ranges = chapters.filter((c) => page.page >= c.startPage && page.page <= c.endPage)
  const c = exact.length === 1 ? exact[0] : ranges.length === 1 ? ranges[0] : null
  return c ? { number: c.number, title: c.title } : { number: null, title: headers.find((t) => !/exercices/u.test(t)) ?? null }
}

/** Assign continuations to the nearest numbered column, then sort by item number. */
export function splitItems(lines) {
  // A single Vision observation can span two explicitly numbered columns.
  lines = lines.flatMap((line) => {
    const marks = [...line.text.matchAll(/(?:^|\s)(\d{1,2})[.)](?=\s|\p{L})/gu)]
    if (marks.length < 2 || marks[0].index !== 0 || marks.some((m, i) => i && +m[1] <= +marks[i - 1][1])) return [line]
    return marks.map((m, i) => {
      const end = marks[i + 1]?.index ?? line.text.length
      return { ...line, text: line.text.slice(m.index, end).trim(), bbox: { ...line.bbox,
        x: line.bbox.x + line.bbox.width * m.index / line.text.length, width: line.bbox.width * (end - m.index) / line.text.length } }
    })
  })
  const anchors = lines.filter((l) => /^\d{1,2}[.)]\s*/u.test(l.text.trim()))
  const groups = anchors.map((l) => ({ n: Number(l.text.match(/^\s*(\d+)/u)[1]), anchor: l, lines: [l], text: l.text.replace(/^\s*\d{1,2}[.)]\s*/u, '') }))
  const unassigned = []
  for (const l of lines.filter((l) => !anchors.includes(l))) {
    const sameRow = groups.filter((g) => g.anchor.bbox.x <= l.bbox.x && Math.abs(centerY(g.anchor) - centerY(l)) <= Math.max(g.anchor.bbox.height, l.bbox.height) * 0.55).sort((a, b) => b.anchor.bbox.x - a.anchor.bbox.x)[0]
    if (sameRow) { sameRow.lines.push(l); continue }
    const candidates = groups.filter((g) => l.bbox.y >= g.anchor.bbox.y - g.anchor.bbox.height * 0.35)
    const column = candidates.sort((a, b) => Math.abs(a.anchor.bbox.x - l.bbox.x) - Math.abs(b.anchor.bbox.x - l.bbox.x) || b.anchor.bbox.y - a.anchor.bbox.y)[0]
    if (!column || Math.abs(column.anchor.bbox.x - l.bbox.x) > Math.max(column.anchor.bbox.width, 100) * 0.7) { unassigned.push(l); continue }
    const same = candidates.filter((g) => Math.abs(g.anchor.bbox.x - column.anchor.bbox.x) < 25).sort((a, b) => b.anchor.bbox.y - a.anchor.bbox.y)[0]
    same.lines.push(l)
  }
  const items = groups.sort((a, b) => a.n - b.n).map((g) => ({ n: g.n, ...normalizeBlanks([g.text, ...g.lines.slice(1).sort(rowOrder).map((l) => l.text)].join('\n')), layout: { lineIds: g.lines.flatMap((l) => l.lineIds ?? [l.id]) } }))
  if (!items.length && lines.length) items.push({ n: 1, ...normalizeBlanks(lines.map((l) => l.text).join('\n')), numbering: 'unnumbered', layout: { lineIds: lines.flatMap((l) => l.lineIds ?? [l.id]) } })
  return { items, unassigned: items.length && anchors.length ? unassigned : [] }
}

export function splitExercises(pages, { book, title, chapters = [], itemSplitter = splitItems }) {
  const exercises = [], issues = []
  for (const page of pages) {
    const lines = contentLines(page), blocks = []
    const headers = new Set()
    for (const line of lines) {
      const marker = line.circleId ? { number: line.markerNumber, rest: line.markerRest, evidence: 'image-circle', numberSource: line.numberSource }
        : line.role === 'exercise-marker' ? { number: line.number, rest: line.text, evidence: 'image-bound-structure' }
        : line.markerNumber ? { number: line.markerNumber, rest: line.markerRest, evidence: 'ocr-number-and-layout' } : exerciseMarker(line.text)
      if (marker && line.bbox.x < page.width * 0.8) { blocks.push({ ...marker, header: line, lines: [] }); headers.add(line) }
    }
    if (!blocks.length) {
      if (page.selectedForExercises || page.lines.some((l) => /E\s*X\s*E\s*R\s*C\s*I\s*C\s*E\s*S/iu.test(l.text))) issues.push({ type: 'exercise-page-unparsed', pdfPage: page.pdfPage })
      continue
    }
    // Rows of exercise headings form horizontal bands. A band may contain two
    // independent exercises; the next full-width heading ends both columns.
    const bands = []
    for (const block of blocks) {
      const last = bands.at(-1)
      if (last && Math.abs(last.y - block.header.bbox.y) < block.header.bbox.height * 1.2) last.blocks.push(block)
      else bands.push({ y: block.header.bbox.y, blocks: [block] })
    }
    for (const line of lines.filter((l) => !headers.has(l))) {
      const band = bands.findLast((b) => b.y <= line.bbox.y + line.bbox.height * 0.25)
      if (!band) continue
      const sorted = band.blocks.toSorted((a, b) => a.header.bbox.x - b.header.bbox.x)
      const block = sorted.findLast((b) => b.header.bbox.x <= line.bbox.x + page.width * 0.05) ?? sorted[0]
      block.lines.push(line)
      const next = sorted[sorted.indexOf(block) + 1]
      if (next && line.bbox.x + line.bbox.width > next.header.bbox.x + page.width * 0.03) block.crossColumn = true
    }
    if (page.page === null) { issues.push({ type: 'exercise-page-number-unresolved', pdfPage: page.pdfPage, blocks: blocks.length }); continue }
    const numbers = blocks.map((b) => b.number).sort((a, b) => a - b)
    if (numbers.some((n, i) => n !== i + 1)) issues.push({ type: 'exercise-number-sequence-review', pdfPage: page.pdfPage, numbers })
    for (const block of blocks) {
      let instruction = block.rest
      // Same-column lines before the first numbered item can continue an instruction.
      while (block.lines[0]?.role === 'instruction') instruction += ` ${block.lines.shift().text}`
      const kind = exerciseKind(instruction), examples = [], body = [], context = [], choices = []
      for (const l of block.lines) {
        if (l.role === 'printed-example' || /^(?:exemple|ex\.)\s*[:：]/iu.test(l.text)) examples.push({ text: l.text.replace(/^(?:exemple|ex\.)\s*[:：]\s*/iu, ''), source: 'printed-example', layout: { lineIds: l.lineIds } })
        else if (kind === 'match' && /^[a-z][.)]\s+/iu.test(l.text) || /^(?:VRAI|FAUX)$/u.test(l.text.trim())) choices.push(l)
        else body.push(l)
      }
      const warnings = []
      if (block.numberSource === 'order') warnings.push('exercise-number-from-order')
      if (block.header.circleId && !instruction.trim()) warnings.push('circle-instruction-unresolved')
      if (!examples.length && kind === 'transform' && body[0] && !/^\d+[.)]/u.test(body[0].text) && /[,→]/u.test(body[0].text) && !normalizeBlanks(body[0].text).blanks && body.slice(1).some((l) => /^\d+[.)]/u.test(l.text))) {
        const l = body.shift(); examples.push({ text: l.text, source: 'printed-example', layout: { lineIds: l.lineIds }, evidence: 'leading-model', review: 'pending-image-check' }); warnings.push('example-inferred')
      }
      // Introductory text is context for the whole exercise, not an orphan item.
      const firstItem = body.find((l) => /^\d{1,2}[.)]/u.test(l.text.trim()))
      if (firstItem) while (body[0] && centerY(body[0]) < centerY(firstItem) - Math.max(body[0].bbox.height, firstItem.bbox.height) * 0.55) context.push(body.shift())
      const split = itemSplitter(body)
      // Vision supplies no font information. A completed first item is a candidate,
      // never an accuracy upgrade; a hash-bound review can explicitly tag it.
      if (!examples.length && !['choose', 'match', 'free'].includes(kind) && split.items[0]?.n === 1 && /[.!?]\s*$/u.test(split.items[0].text) && !split.items[0].blanks && split.items.slice(1).some((i) => i.blanks > 0)) {
        const example = split.items.shift()
        examples.push({ ...example, source: 'printed-example', evidence: 'completed-first-item', review: 'pending-image-check' }); warnings.push('example-inferred')
      }
      if (split.unassigned.length) warnings.push('unassigned-body-lines')
      if (block.crossColumn) warnings.push('cross-column-line')
      if (new Set(split.items.map((i) => i.n)).size !== split.items.length) warnings.push('duplicate-item-number')
      if (!split.items.length) warnings.push('items-unresolved')
      if (kind === 'fill-blank' && !split.items.some((i) => i.blanks > 0)) warnings.push('blanks-not-recognized')
      const id = `${book}:p${page.page}:e${block.number}`
      const duplicate = exercises.find((e) => e.id === id)
      if (duplicate) { duplicate.warnings.push('duplicate-exercise-key'); issues.push({ type: 'duplicate-exercise', id, pdfPage: page.pdfPage, lineIds: block.header.lineIds, raw: [block.header.text, ...block.lines.map((l) => l.text)].join('\n') }); continue }
      const entry = { id, book, chapter: chapterFor(page, chapters), page: page.page, pdfPage: page.pdfPage, number: block.number, instruction,
        items: split.items, ...(examples.length ? { example: examples[0], examples } : {}), kind,
        ...(context.length ? { context: context.map((l) => ({ text: l.text, lineIds: l.lineIds })) } : {}),
        ...(choices.length ? { choices: choices.map((l) => ({ text: l.text, lineIds: l.lineIds })) } : {}),
        sourceRef: { kind: 'book', id: book, page: page.page, label: title }, accuracy: page.accuracy, gradingEligible: false,
        layout: { lineIds: [...block.header.lineIds, ...block.lines.flatMap((l) => l.lineIds)], image: `pages/${page.pdfPage}.png` },
        markerEvidence: block.evidence, numberSource: block.numberSource ?? 'text',
        ...(block.header.circleId ? { circleId: block.header.circleId } : {}),
        raw: [block.header.text, ...block.lines.map((l) => l.text)].join('\n'), warnings }
      if (split.unassigned.length) entry.unassigned = split.unassigned.map((l) => ({ text: l.text, lineIds: l.lineIds }))
      exercises.push(entry)
      for (const warning of warnings) issues.push({ type: warning, id, pdfPage: page.pdfPage })
    }
  }
  return { exercises, issues }
}

export function splitAnswerItems(raw) {
  const matches = [...raw.matchAll(/(?:^|[\s–—…-])(?<n>\d{1,2})[.)]\s*/gu)]
    .filter((m) => !/\b\d{2}(?:[ \t]+\d{2})+[ \t]*$/u.test(raw.slice(0, m.index)))
  if (matches.length) {
    const prefix = raw.slice(0, matches[0].index).trim()
    if (prefix && !/^(?:r[eé]ponses?|questions?|exemples?)(?:\s+possibles)?\s*[:：]?$/iu.test(prefix)) return { items: [], raw, split: 'raw' }
    const items = matches.map((m, i) => ({ n: Number(m.groups.n), text: raw.slice(m.index + m[0].length, matches[i + 1]?.index ?? raw.length).replace(/\s*[–—-]\s*$/u, '').trim() }))
    if (items.some((i) => !i.text) || items.some((item, i) => i && item.n <= items[i - 1].n)) return { items: [], raw, split: 'raw-ambiguous-numbering' }
    return { items, raw, split: 'numbered' }
  }
  // Repeated ellipses delimit short answer lists. Keep a sentence-level omission
  // ambiguous; raw always retains every original character and alternative.
  for (const [pattern, split] of [[/\s*(?:\.{3,}|…)\s*/u, 'ellipsis'], [/\s+[–—-]\s*/u, 'dash']]) {
    const pieces = raw.trim().split(pattern), parts = pieces.filter((p) => p.trim())
    if (split === 'ellipsis' && (pieces.length < 3 || parts.filter((p) => /[.!?]\s*$/u.test(p)).length > 1)) continue
    if (parts.length > 1 && parts.every((part) => /\p{L}/u.test(part) && !/^(?:[.…]|[,;:])/u.test(part.trim()))) {
      return { items: parts.map((text, i) => ({ n: i + 1, text: text.trim(), numbering: 'sequence' })), raw, split }
    }
  }
  return { items: [], raw, split: 'raw' }
}

export function splitAnswers(pages, { book, title }) {
  const answers = [], issues = [], sections = [], orders = new Map()
  let chapter = { number: null, title: null }, target = null, block = null, previousPdf = null
  const sectionFor = (page) => {
    let section = sections.find((s) => s.page === target)
    if (!section) { section = { page: target, circleIds: [], images: [], blocks: 0 }; sections.push(section) }
    const image = `answer-pages/${page.pdfPage}.png`
    if (!section.images.includes(image)) section.images.push(image)
    return section
  }
  const finish = () => {
    if (!block) return
    const raw = block.lines.map((l) => l.text).join('\n').trim(), parsed = splitAnswerItems(raw)
    const entry = { id: `${book}:answer:p${block.page ?? 'unknown'}:e${block.number}:pdf${block.pdfPage}`,
      book, chapter: block.chapter, page: block.page, number: block.number, numberSource: block.numberSource, markerEvidence: block.markerEvidence,
      ...(block.circleId ? { circleId: block.circleId } : {}), ...parsed,
      accuracy: block.accuracy, gradingEligible: false, pdfPage: block.pdfPage,
      sourceRef: { kind: 'book', id: book, ...(block.page ? { page: block.page } : {}), label: title },
      layout: { lineIds: block.lines.flatMap((l) => l.lineIds), images: [...new Set(block.images)] } }
    if (answers.some((a) => a.id === entry.id)) entry.id += `:occurrence${answers.filter((a) => a.pdfPage === entry.pdfPage && a.page === entry.page && a.number === entry.number).length + 1}`
    if (entry.page === null) issues.push({ type: 'answer-target-unresolved', id: entry.id, pdfPage: entry.pdfPage, images: entry.layout.images })
    if (!parsed.items.length) issues.push({ type: 'answer-items-unsplit', id: entry.id, pdfPage: entry.pdfPage, images: entry.layout.images })
    if (entry.numberSource === 'order') issues.push({ type: 'answer-number-from-order', id: entry.id, pdfPage: entry.pdfPage, images: entry.layout.images })
    answers.push(entry); block = null
  }
  for (const page of pages.toSorted((a, b) => a.pdfPage - b.pdfPage)) {
    if (previousPdf !== null && page.pdfPage !== previousPdf + 1) { finish(); target = null; chapter = { number: null, title: null } }
    previousPdf = page.pdfPage
    const lines = structuralLines(page, { answers: true }).filter((l) => l.bbox.y < page.height * 0.96 && !(l.bbox.y > page.height * 0.86 && /^\d{1,3}$/u.test(l.text.trim())))
    if (lines.some((l) => /^(?:sommaire|table des mati[eè]res)$/iu.test(l.text.trim()))) { finish(); target = null; continue }
    for (const line of lines) {
      const heading = !line.circleId && chapterHeading(line.text), pageNumber = !line.circleId ? answerTarget(line.text) : null
      if (heading || pageNumber !== null) {
        finish()
        if (heading) { chapter = heading; target = null }
        if (pageNumber !== null) { target = pageNumber; sectionFor(page) }
        continue
      }
      let marker = line.circleId ? { number: line.markerNumber, rest: line.markerRest, numberSource: line.numberSource, evidence: 'image-circle' }
        : line.role === 'exercise-marker' ? { number: line.number, rest: line.text, numberSource: 'review', evidence: 'image-bound-structure' }
          : line.markerNumber ? { number: line.markerNumber, rest: line.markerRest, numberSource: 'text', evidence: 'ocr-number-and-layout' } : exerciseMarker(line.text, { answers: !page.circleMarkers })
      const last = block?.lines.at(-1)
      const paragraph = !last || line.bbox.y > last.bbox.y + last.bbox.height * 1.25
      if (!marker && target !== null && /^1[.)]\s*/u.test(line.text.trim()) && line.bbox.x < page.width * 0.4 && paragraph) marker = { number: null, rest: line.text, numberSource: 'order', evidence: 'paragraph-without-circle' }
      if (marker && line.bbox.x < page.width * 0.4) {
        finish()
        const order = (orders.get(target) ?? 0) + 1; orders.set(target, order)
        const section = sectionFor(page); section.blocks++
        if (line.circleId) section.circleIds.push(line.circleId)
        block = { number: marker.number ?? order, numberSource: marker.numberSource ?? 'text', markerEvidence: marker.evidence,
          circleId: line.circleId, page: target, chapter: { ...chapter }, pdfPage: page.pdfPage, accuracy: page.accuracy,
          lines: [{ ...line, text: marker.rest }], images: [`answer-pages/${page.pdfPage}.png`] }
      } else if (block) {
        block.lines.push(line); block.images.push(`answer-pages/${page.pdfPage}.png`); sectionFor(page)
        if (page.accuracy === 'ocr') block.accuracy = 'ocr'
      }
    }
  }
  finish()
  return { answers, issues, sections }
}

export function compareExerciseCounts(questionPages, exercises, answerResult) {
  const checks = [], issues = []
  for (const page of questionPages) {
    const section = answerResult.sections.find((s) => s.page === page.page)
    if (!section || page.page === null) continue
    const parsed = exercises.filter((e) => e.pdfPage === page.pdfPage).length
    const check = { page: page.page, pdfPage: page.pdfPage, questionCircles: page.circleMarkers?.length ?? null,
      answerCircles: section.circleIds.length, parsedExercises: parsed, answerBlocks: section.blocks,
      images: [`pages/${page.pdfPage}.png`, ...section.images] }
    check.matched = parsed === section.blocks && (check.questionCircles === null || check.questionCircles === check.answerCircles)
    checks.push(check)
    if (!check.matched) issues.push({ type: 'exercise-count-mismatch', ...check })
  }
  return { checks, issues }
}
