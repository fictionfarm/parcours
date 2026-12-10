import { activityKey, unique } from './common.mjs'
import { documentHeader } from './audio.mjs'
import { orderPageLines } from './reading-order.mjs'
import { activityHeader, correctPageText, lineLocation, resolveActivityNumbers } from './headings.mjs'

const norm = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’]/gu, "'")
export { closedAnswer, parseAnswers } from './answers.mjs'
import { closedAnswer, parseAnswers } from './answers.mjs'
import { questionItems, questionMarker } from './questions.mjs'
export function cleanPage(page, annotations = {}) {
  const excluded = [], uncertain = [], kept = []
  const removed = new Map((annotations.excludedLines ?? []).map((e) => [e.id, e.reason]))
  for (const line of page.lines) {
    const region = (annotations.regions ?? []).find((r) => r.role === page.role && r.pdfPage === page.pdfPage && line.bbox.x >= r.bbox.x && line.bbox.y >= r.bbox.y && line.bbox.x + line.bbox.width <= r.bbox.x + r.bbox.width && line.bbox.y + line.bbox.height <= r.bbox.y + r.bbox.height)
    const reason = removed.get(line.id) ?? region?.reason ?? (line.handwritten === true ? 'handwriting' : (/^(?:https?:\/\/|www\.)\S+$/iu.test(line.text.trim()) && (line.bbox.y < page.height * 0.04 || line.bbox.y > page.height * 0.92)) ? 'watermark' : null)
    if (reason) { excluded.push({ id: line.id, pdfPage: page.pdfPage, role: page.role, bbox: line.bbox, reason, image: page.image }); continue }
    const suspect = annotations.uncertainLines?.includes(line.id) || line.confidence < 0.65
      || page.role === 'answers' && (line.bbox.x + line.bbox.width < page.width * 0.06 || line.bbox.x > page.width * 0.94) && line.bbox.y < page.height * 0.86
    if (suspect) uncertain.push({ id: line.id, pdfPage: page.pdfPage, role: page.role, bbox: line.bbox, image: page.image, reason: 'uncertain-print-or-handwriting' })
    kept.push({ ...line, uncertain: Boolean(suspect) })
  }
  return { ...page, lines: kept, excluded, uncertain }
}
function heading(text, state, book, role) {
  const t = norm(text.trim()), next = { ...state }
  if (/production\s+(?:ecrite|orale)|expression\s+(?:ecrite|orale)/u.test(t)) return { ...next, section: null, mode: 'ignore' }
  const section = /comprehension.*(?:oral|ecoute)/u.test(t) ? 'co' : /comprehension.*(?:ecrit|lecture)/u.test(t) ? 'ce' : null
  if (section && next.section !== section) {
    next.section = section; next.part = book === 'abc-delf-b2' && next.sample ? 'sample' : 'part-1'
    next.mode = role === 'questions' ? 'exercises' : state.mode === 'transcript' ? 'transcript' : 'answers'
    next.enabled = role !== 'questions' || book !== 'abc-delf-b2' || Boolean(next.sample)
  }
  if (/epreuves?\s+types?/u.test(t)) { next.part = 'sample'; next.enabled = true; next.sample = book === 'abc-delf-b2' }
  else {
    const roman = /(?:partie\s*(III|II|I|3|2|1)\b|\b(III|II|I)\s*[-–.:]\s|\b(premiere|deuxieme|troisieme)\s+partie)/iu.exec(t)
    if (roman) { const p = roman[1] ?? roman[2] ?? roman[3]; next.part = `part-${/^(?:iii|3|troisieme)$/iu.test(p) ? 3 : /^(?:ii|2|deuxieme)$/iu.test(p) ? 2 : 1}` }
  }
  if (/d\s+comme\s+delf/u.test(t)) { next.enabled = true; next.sample = false }
  if (/^[abc]\s+comme\s+/u.test(t) && book === 'abc-delf-b2') next.enabled = false
  if (/transcriptions?/u.test(t) && !activityHeader(text)) next.mode = 'transcript'
  if (/corrig[eé]s?|r[eé]ponses/u.test(t) && /^(?:les\s+)?(?:corrig|reponses)/u.test(t)) next.mode = 'answers'
  return next
}
function stateFields(value) {
  return Object.fromEntries(['section', 'part', 'enabled', 'mode', 'sample'].filter((k) => k in value).map((k) => [k, value[k]]))
}
export function splitPages(book, input, layout = {}) {
  const pages = correctPageText(input, layout.textCorrections).map(orderPageLines)
  const activities = [], answers = [], passages = [], unresolved = [], events = []
  const starts = new Map(), lineIds = new Set(pages.flatMap((p) => p.lines.map((l) => l.id)))
  for (const start of layout.starts ?? []) {
    if (!lineIds.has(start.lineId) || starts.has(start.lineId) || 'activity' in start && (typeof start.activity !== 'string' || !/^[1-9]\d*$/u.test(start.activity) || 'resume' in start)) throw new Error('starts 需要唯一的现有行号；activity 必须是正整数且不能同时 resume')
    starts.set(start.lineId, start)
  }
  let run = 0
  for (const role of ['questions', 'answers']) {
    let state = { section: null, part: 'part-1', enabled: book !== 'abc-delf-b2' || role === 'answers', mode: role === 'questions' ? 'exercises' : 'answers' }, previousRange
    run++
    for (const page of pages.filter((p) => p.role === role).sort((a, b) => a.pdfPage - b.pdfPage)) {
      const ranges = (layout.ranges ?? []).filter((r) => r.role === role && page.pdfPage >= r.from && page.pdfPage <= r.to)
      if (ranges.length > 1) throw new Error('页范围重叠；同页切分请用 starts 行锚点')
      // A same-page anchor persists until a different range or explicit boundary.
      if (ranges[0] !== previousRange) {
        const next = ranges[0] ? { ...state, ...stateFields(ranges[0]), enabled: true } : state
        if (JSON.stringify(next) !== JSON.stringify(state)) run++
        state = next; previousRange = ranges[0]
      }
      for (const line of page.lines) {
        if (line.bbox.y >= page.height * 0.86 && /^\d{1,3}$/u.test(line.text.trim())) continue
        if (line.bbox.y > page.height * 0.90 && /chapitre|corrig[eé]s|^\d+\s*[•-]\s*(?:\d\s*-|[eé]preuves\s+types)|lire un texte/iu.test(line.text)) continue
        const override = starts.get(line.id)
        let next = override ? { ...state, ...stateFields(override), enabled: true } : ranges[0]?.locked ? state : heading(line.text, state, book, role)
        if (override?.resume) {
          const target = events.findLast((e) => e.page.role === role && e.active && e.header?.number && activityKey(e.state.section, e.state.part, e.header.number) === override.resume)
          const key = /^(co|ce):([^:]+):([1-9]\d*)$/u.exec(override.resume)
          if (!key) throw new Error(`resume 活动键无效：${line.id}`)
          next = { ...state, ...target?.state, section: key[1], part: key[2], ...stateFields(override) }
        }
        if (JSON.stringify(next) !== JSON.stringify(state) || override?.resume) run++
        state = next
        const observedHeader = activityHeader(line.text)
        // Only a manually anchored activity can authorize a damaged heading prefix.
        const partial = override?.activity && /^(?:act|ct|t)?ivit[eé]\s*(\d+)\s*[:.\-–]?\s*(.*)$/iu.exec(line.text.trim())
        const anchored = partial && partial[1] === override.activity
        const header = override?.activity ? { number: override.activity, trailing: observedHeader?.trailing ?? (anchored ? partial[2] : ''), anchored } : observedHeader
        events.push({ page, line, state, run, override, header, active: Boolean(state.section && state.mode !== 'ignore' && state.enabled) })
      }
    }
  }
  const headings = resolveActivityNumbers(events)
  let block = null, lastRun = null
  const blocks = []
  const flush = (boundary = 'document-end') => { if (block) { block.boundary = boundary; block = null } }
  for (const event of events) {
    const { page, line, state, override, header, active } = event
    if (event.run !== lastRun) flush('section-boundary')
    lastRun = event.run
    if (override?.resume) {
      flush('resume-boundary')
      const targets = blocks.filter((b) => b.role === page.role && b.key === override.resume && b.mode === state.mode)
      if (targets.length !== 1) throw new Error(`resume 目标不唯一或不存在：${line.id}`)
      block = targets[0]
      block.resumedAt.push(lineLocation(event))
      block.lines.push({ ...line, pdfPage: page.pdfPage }); block.pages.push(page.pdfPage)
      continue
    }
    const doc = documentHeader(line.text)
    if (doc?.activities.length && active && state.section === 'co') {
      flush('next-document')
      block = { ...state, mode: 'transcript', key: `co:${state.part}:doc-${doc.document}`, ...doc, pages: [page.pdfPage], lines: [], heading: line.text, role: page.role, start: lineLocation(event), resumedAt: [] }
      blocks.push(block)
    } else if (header && active) {
      flush('next-activity')
      if (!event.number) continue // Never attach an unnumbered activity to its predecessor.
      block = { ...state, role: page.role, number: event.number, key: activityKey(state.section, state.part, event.number), heading: header.trailing, headingReview: Boolean(header.trailing || event.inferred), inferred: Boolean(event.inferred), start: lineLocation(event), headingLineId: line.id, pages: [page.pdfPage], lines: [], activities: [event.number], resumedAt: [] }
      blocks.push(block)
      const inlineItem = questionMarker(header.trailing) || /^[a-z][.)]\s/iu.test(header.trailing)
      if (header.trailing && (state.mode === 'exercises' || inlineItem)) {
        block.lines.push({ ...line, text: header.trailing, pdfPage: page.pdfPage, fromHeading: true })
        if (inlineItem) block.heading = ''
      }
      // An explicit start can anchor a body line whose content must be retained.
      if (override?.activity && !activityHeader(line.text) && !header.anchored) block.lines.push({ ...line, pdfPage: page.pdfPage })
    } else if (block && active) { block.lines.push({ ...line, pdfPage: page.pdfPage }); block.pages.push(page.pdfPage) }
    else if (header) unresolved.push({ ...lineLocation(event), reason: 'unlocated-activity' })
  }
  flush()
  for (const b of blocks) {
    b.text = b.lines.map((l) => l.text).join('\n'); b.pages = unique(b.pages)
    b.uncertain = b.headingReview || b.lines.some((l) => l.uncertain)
    if (b.mode === 'exercises') {
      const first = b.lines.findIndex((l) => questionMarker(l.text))
      b.instruction = [b.heading, ...(first >= 0 ? b.lines.slice(0, first) : []).filter((l) => /cochez|choisiss|r[eé]pondez|compl[eé]tez|relevez|justifi/iu.test(l.text)).map((l) => l.text)].filter(Boolean).join('\n')
      b.items = questionItems(b.lines, b.instruction).map((i) => ({ ...i, uncertain: i.uncertain || b.headingReview }))
      activities.push(b)
    } else if (b.mode === 'answers') { b.items = parseAnswers(b.text); answers.push(b) }
    else passages.push(b)
  }
  return { pages, activities, answers, passages, unresolved, headings }
}
export function pairActivities(activities, answers, book) {
  const identity = (a) => book === 'entrainez-delf-b2' ? `${a.section}:${a.number}` : a.key
  const result = []
  for (const id of unique([...activities, ...answers].map(identity))) {
    const questions = activities.filter((a) => identity(a) === id), keys = answers.filter((a) => identity(a) === id)
    const sourceQuestion = questions[0], sourceAnswer = keys[0], key = sourceQuestion?.key ?? sourceAnswer.key
    const conflict = questions.length > 1 || keys.length > 1
    const q = questions.length === 1 ? sourceQuestion : null
    const a = conflict ? null : sourceAnswer && q ? { ...sourceAnswer, sourceKey: sourceAnswer.key, key, part: q.part } : sourceAnswer
    const qIds = q?.items.map((i) => i.number) ?? [], aIds = a?.items.map((i) => i.number) ?? []
    const status = conflict ? 'count-mismatch' : !q ? 'no-exercise' : !a ? 'no-answer' : !qIds.length || !aIds.length || new Set(qIds).size !== qIds.length || new Set(aIds).size !== aIds.length || qIds.length !== aIds.length || qIds.some((n) => !aIds.includes(n)) ? 'count-mismatch' : 'paired'
    result.push({ key, section: (sourceQuestion ?? sourceAnswer).section, part: (sourceQuestion ?? sourceAnswer).part, status, conflict: conflict ? 'duplicate-activity-number' : null, questionCandidates: questions.map((v) => ({ key: v.key, start: v.start })), answerCandidates: keys.map((v) => ({ key: v.key, start: v.start })), questionCount: questions.length, answerCount: keys.length, question: q ?? null, answer: a ?? null, questionPages: unique(questions.flatMap((v) => v.pages)), answerPages: unique(keys.flatMap((v) => v.pages)),
      items: (q?.items ?? []).map((item) => {
        const matched = status === 'paired' ? a.items.find((i) => i.number === item.number) : null
        const type = item.type === 'choice' && matched?.type === 'multi' ? 'multi' : item.type
        return { ...item, uncertain: Boolean(item.uncertain || a?.uncertain || conflict), type, reference: matched?.reference ?? (a ? a.text : ''), answer: matched ? closedAnswer(matched.answer ?? matched.reference, type) : null }
      }) })
  }
  return result
}
