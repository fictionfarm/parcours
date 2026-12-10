import { JSDOM } from 'jsdom'
import { answerSectionPages } from './scan-structure.mjs'

export function parseSpine(xml) {
  const dom = new JSDOM(xml, { contentType: 'text/xml' }), doc = dom.window.document
  const items = new Map([...doc.querySelectorAll('manifest > item')].map((el) => [el.id, el.getAttribute('href')]))
  const pages = [...doc.querySelectorAll('spine > itemref')].map((el, index) => ({ id: el.getAttribute('idref'), href: items.get(el.getAttribute('idref')), spineOrder: index + 1 }))
    .filter((item) => /^(?:\.\/)?page\d+\.xhtml$/u.test(item.href ?? ''))
    .map((item, index) => ({ ...item, order: index + 1, publisherPage: Number(item.href.match(/page(\d+)/u)[1]) }))
  const title = [...doc.querySelectorAll('*')].find((el) => el.localName === 'title')?.textContent ?? ''
  dom.window.close()
  return { title, pages }
}

export function parseNavigation(html, pageCount) {
  const dom = new JSDOM(html), doc = dom.window.document
  const nav = [...doc.querySelectorAll('nav')].find((el) => el.getAttribute('epub:type') === 'toc') ?? doc
  const items = [...nav.querySelectorAll('a[href]')].map((el) => ({ title: el.textContent.trim(), startPage: Number(el.getAttribute('href').match(/page(\d+)\.xhtml/u)?.[1]), href: el.getAttribute('href') })).filter((i) => i.startPage > 0)
  const units = [], sections = []
  let unit
  const appendix = /^(?:[ÉE]preuves?\b|Outils de la classe|Grammaire et lexique|Phonétique|Conjugaison|Fiches pratiques|Transcriptions|Crédits)/iu
  for (const item of items) {
    const match = item.title.match(/^Unit[eé]\s+(\d+)\s*(?:[-–:]\s*)?(.*)/iu)
    if (match) {
      if (unit) unit.endPage = item.startPage - 1
      unit = { ...item, unit: match[1], endPage: pageCount, sections: [] }
      units.push(unit)
    } else {
      if (appendix.test(item.title) && unit) { unit.endPage = item.startPage - 1; unit = undefined }
      const list = unit ? unit.sections : sections
      list.push({ ...item, ...(unit ? { unit: unit.unit } : {}) })
    }
  }
  for (const group of [...units.map((u) => ({ list: u.sections, end: u.endPage })), { list: sections, end: pageCount }]) {
    for (const item of group.list) {
      const next = items.find((candidate) => candidate.startPage > item.startPage)
      item.endPage = Math.min(group.end, next ? next.startPage - 1 : pageCount)
    }
  }
  dom.window.close()
  return { units, sections, items }
}

export function parseResources(xml) {
  const dom = new JSDOM(xml, { contentType: 'text/xml' }), doc = dom.window.document
  const resources = [...doc.querySelectorAll('ressource')].map((el) => ({
    id: el.id, href: el.getAttribute('href'), type: el.getAttribute('type'),
    title: el.querySelector('titre')?.textContent.trim() ?? '',
    publisherPage: Number(el.getAttribute('lien-page')?.match(/(?:Page_|page)(\d+)/u)?.[1]) || null,
  }))
  dom.window.close()
  return resources
}

export function assToVtt(ass) {
  const timestamp = (text) => {
    const match = text.trim().match(/^(\d+):(\d{2}):(\d{2})[.,](\d{1,3})$/u)
    if (!match || +match[2] > 59 || +match[3] > 59) throw new Error(`无效的 ASS 时间戳：${text}`)
    return `${match[1].padStart(2, '0')}:${match[2]}:${match[3]}.${match[4].padEnd(3, '0')}`
  }
  let eventSection = false, fields = [], index = 0
  const cues = []
  for (const line of ass.replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    if (/^\[/u.test(line)) { eventSection = /^\[Events\]/iu.test(line); continue }
    if (!eventSection) continue
    if (/^Format:/iu.test(line)) fields = line.replace(/^Format:\s*/iu, '').split(',').map((s) => s.trim().toLowerCase())
    if (!/^Dialogue:/iu.test(line)) continue
    if (!fields.includes('text') || fields.at(-1) !== 'text') throw new Error('ASS Events Format 必须以 Text 结尾')
    const parts = line.replace(/^Dialogue:\s*/iu, '').split(',')
    const values = Object.fromEntries(fields.map((field, i) => [field, field === 'text' ? parts.slice(i).join(',') : parts[i]]))
    const text = values.text.replace(/\{[^}]*\}/gu, '').replace(/\\[Nn]/gu, '\n').replace(/\\h/gu, ' ').replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').trim()
    if (text) cues.push(`${++index}\n${timestamp(values.start)} --> ${timestamp(values.end)}\n${text}`)
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`
}

export function transcriptHeader(text, kind = 'audio') {
  const explicit = text.match(kind === 'video' ? /^Vid[eé]o\s*(\d{1,3})\b\s*[:.–-]?\s*(.*)$/iu : /^Piste\s*(\d{1,3})\b\s*[:.–-]?\s*(.*)$/iu)
  const compact = text.match(/^(\d{1,3})\s+(.+?\.{2,}\s*p\.\s*\d+.*)$/u)
  const match = explicit ?? compact
  if (!match) return null
  return { piste: Number(match[1]), page: Number(match[2].match(/\bp\.\s*(\d+)/iu)?.[1]) || null, label: match[2] }
}

/** Carries the current segment across pages/columns, but never across skipped pages. */
export function splitTranscripts(pages, kind = 'audio', { endOrder } = {}) {
  const transcripts = [], issues = []
  let current, lastOrder
  for (const page of [...pages].sort((a, b) => a.order - b.order)) {
    if (lastOrder !== undefined && page.order !== lastOrder + 1) { if (current) current.incomplete = true; current = undefined }
    lastOrder = page.order
    for (let index = 0; index < page.lines.length; index++) {
      const line = page.lines[index]
      let text = line.text.trim()
      if (!text || line.bbox?.y > page.height * 0.955 || (line.bbox?.y > page.height * 0.9 && /^\d+$/u.test(text)) || /^Transcriptions\b/iu.test(text)) continue
      // Publisher headings often wrap before the dotted page reference.
      if (/^(?:Piste\s*)?\d{1,3}\s+\p{L}/iu.test(text) && !/\bp\.\s*\d+/iu.test(text)) {
        let combined = text
        for (let distance = 1; distance <= 2; distance++) {
          const next = page.lines[index + distance]
          if (!next || next.column !== line.column || transcriptHeader(next.text, kind) || /^(?:Piste\s*)?\d{1,3}\s+\p{L}/iu.test(next.text) || next.bbox.y - line.bbox.y > (line.fontSize ?? line.bbox.height) * 4) break
          combined += ' ' + next.text.trim()
          if (/\.{2,}\s*p\.\s*\d+/iu.test(combined)) { text = combined; index += distance; break }
        }
      }
      const header = transcriptHeader(text, kind)
      if (header) {
        current = { kind, ...header, text: '', accuracy: line.accuracy, sourcePages: [page.page ?? page.order], sourceOrders: [page.order], lines: [] }
        transcripts.push(current)
      } else if ((/^[\p{Lu}\s’'!–-]+$/u.test(text) && text.length < 80) || /^Unité\s+\d+$/iu.test(text)) {
        // Running unit/section labels do not belong to the dialogue.
      } else if (current) {
        current.lines.push(text)
        if (!current.sourceOrders.includes(page.order)) { current.sourceOrders.push(page.order); current.sourcePages.push(page.page ?? page.order) }
      } else if (text.length > 15) issues.push({ type: 'orphan-transcript-line', order: page.order, text })
    }
  }
  if (current && endOrder !== undefined && lastOrder < endOrder) current.incomplete = true
  for (const transcript of transcripts) {
    transcript.text = transcript.lines.join('\n').trim()
    delete transcript.lines
    if (!transcript.text || /[\uE000-\uF8FF]/u.test(transcript.text)) transcript.incomplete = true
  }
  return { transcripts, issues }
}

export function parseScanContents(pages, bookPages) {
  const candidates = [], issues = []
  for (const page of pages.filter((p) => p.order >= 3 && p.order <= 5)) {
    for (const line of page.lines) {
      const match = line.text.match(/\bunit[eé]\s*(\d{1,2})\b\s*[-–:]?\s*(.*)/iu)
      if (!match) continue
      const neighborhood = page.lines.filter((l) => Math.abs(l.bbox.y - line.bbox.y) < line.bbox.height * 2.5)
      const pageMatch = match[2].match(/(?:\bp\.?\s*|\.{2,}\s*)(\d{1,3})\b/iu) ?? neighborhood.map((l) => l.text.match(/^\s*(\d{1,3})\s*$/u)).find((m) => m && +m[1] > 5)
      if (!pageMatch) { issues.push({ type: 'toc-unresolved', order: page.order, text: line.text }); continue }
      const startPage = +pageMatch[1], unit = match[1]
      const target = bookPages.find((p) => p.page === startPage)
      const confirmed = target?.lines.some((l) => new RegExp(`unit[eé]\\s*${unit}\\b`, 'iu').test(l.text)) ?? false
      const candidate = { unit, title: line.text, startPage, endPage: startPage, sections: [], accuracy: 'ocr', verifiedHeading: confirmed }
      if (!confirmed) issues.push({ type: 'toc-heading-unverified', ...candidate })
      if (!candidates.some((c) => c.unit === unit)) candidates.push(candidate)
    }
  }
  candidates.sort((a, b) => a.startPage - b.startPage)
  for (const [i, candidate] of candidates.entries()) candidate.endPage = (candidates[i + 1]?.startPage ?? 162) - 1
  if (!candidates.length) issues.push({ type: 'toc-unresolved', text: '目录页没有可靠识别出的单元；请对照 pages/3–5 补充。' })
  return { units: candidates.filter((c) => c.verifiedHeading), candidates, issues }
}

export function splitAnswers(pages, { sectionSelected = false } = {}) {
  const answers = [], issues = []
  const selected = sectionSelected ? pages : answerSectionPages(pages)
  let active = selected.length > 0, unit, current
  for (const page of selected) for (const line of page.lines) {
    const text = line.text.trim()
    if (/^corrig[eé]s\b/iu.test(text)) { active = true; continue }
    if (!active || line.bbox.y > page.height * 0.96) continue
    const u = text.match(/^unit[eé]\s*(\d+)/iu)
    if (u) { unit = u[1]; current = undefined; continue }
    const exercise = text.match(/^(?:Activit[eé]|Exercice)\s*(\d{1,2})\b\s*[).:–-]?\s*(.*)/iu) ?? text.match(/^(\d{1,2})\s*[).:–-]\s*(.*)/iu)
    if (exercise && unit) {
      const exercisePage = Number(exercise[2].match(/\bp\.\s*(\d+)/iu)?.[1]) || null
      current = { unit, exercise: +exercise[1], text: exercise[2].replace(/[.…]*\s*p\.\s*\d+\s*$/iu, '').trim(), ...(exercisePage ? { exercisePage } : {}), page: page.page, order: page.order, accuracy: 'ocr' }
      answers.push(current)
    }
    else if (current) current.text += '\n' + text
    else if (text) issues.push({ type: 'answer-unresolved', order: page.order, text })
  }
  for (const answer of answers) answer.text = answer.text.trim()
  if (!active) issues.push({ type: 'answers-not-found', text: '未识别到 Corrigés 标题。' })
  return { answers, issues }
}
