import { writeFile, mkdir } from 'node:fs/promises'
import { statisticsMarkdown } from './report.mjs'
import { join, dirname } from 'node:path'
import { cacheRoot } from '../prepare.mjs'
import { readJson, writeJson, fileHash, digest, safePath } from '../storage.mjs'
import { numberPages } from '../numbering.mjs'
import { privateOutput, bookInfo, activityKey, unique } from './common.mjs'
import { cleanPage, splitPages, pairActivities } from './parse.mjs'
import { orderPageLines } from './reading-order.mjs'
import { handwritingCandidates } from './annotations.mjs'

export function bindContexts(book, pairs, passages, pages, inventory, layout = {}) {
  const contexts = [], mappings = [], unlinked = []
  const pageRef = (role, number) => pages.find((p) => p.role === role && p.pdfPage === number)
  for (const pair of pairs.filter((p) => p.question)) {
    const q = pair.question, supplied = layout.contexts?.find((c) => c.keys.includes(pair.key))
    const candidates = passages.filter((p) => p.section === q.section && (book === 'entrainez-delf-b2' || p.part === q.part) && p.activities?.includes(q.number)
      && (book === 'entrainez-delf-b2' || !p.questionPage || q.pages.some((n) => pageRef('questions', n)?.page === p.questionPage)))
    const passage = supplied ?? (candidates.length === 1 ? candidates[0] : null)
    let refs = [], lines = [], complete = false, reason = null
    if (pair.conflict || book === 'entrainez-delf-b2' && candidates.length > 1) {
      reason = pair.conflict ?? 'duplicate-transcript-activity'
      unlinked.push({ key: pair.key, reason, start: q.start, candidates: candidates.map((p) => p.start), questionImages: q.pages.map((n) => pageRef('questions', n)?.image) })
    } else if (supplied) {
      if (q.section === 'ce' && supplied.role !== 'questions') throw new Error('阅读文章必须来自题目原页，不能用答案册替代')
      if (!['questions', 'answers'].includes(supplied.role) || !Array.isArray(supplied.lineIds) || !supplied.lineIds.length) throw new Error('原文对应需明确 role 和非空 lineIds')
      lines = pages.filter((p) => p.role === supplied.role).flatMap((p) => p.lines.map((l) => ({ ...l, pdfPage: p.pdfPage }))).filter((l) => supplied.lineIds.includes(l.id))
      if (lines.length !== supplied.lineIds.length) throw new Error('原文对应中有未知或重复行')
      refs = unique(lines.map((l) => l.pdfPage)).map((n) => pageRef(supplied.role, n))
      complete = supplied.complete === true && Boolean(supplied.evidence)
    } else if (passage) {
      lines = passage.lines; refs = passage.pages.map((n) => pageRef(passage.role, n))
      complete = ['next-document', 'next-activity', 'section-boundary'].includes(passage.boundary) && lines.length > 0
        && refs.every((p, i) => p && (i === 0 || p.pdfPage === refs[i - 1].pdfPage + 1))
      reason = complete ? 'bounded-ocr-segment' : 'context-boundary-needs-review'
    } else if (q.section === 'ce') {
      // A reading preamble is a candidate passage, never silently called complete.
      const first = q.lines.findIndex((l) => /^\d+[.)]\s/u.test(l.text.trim()))
      lines = first > 0 ? q.lines.slice(0, first) : []; refs = q.pages.map((n) => pageRef('questions', n)); reason = 'reading-passage-needs-review'
    } else reason = candidates.length > 1 ? 'ambiguous-transcript' : 'missing-transcript'
    const text = lines.map((l) => l.text).join('\n')
    let tracks = []
    if (q.section === 'co') {
      const explicit = supplied?.track ?? layout.audio?.find((a) => a.keys.includes(pair.key))?.track
      tracks = inventory.audio.filter((a) => explicit ? a.track === explicit : book === 'abc-delf-b2' && a.part === q.part && a.activities.includes(q.number))
      // Entraînez track numbers are never equated with document numbers without an audited mapping.
      if (tracks.length !== 1 || !text) { unlinked.push({ key: pair.key, reason: tracks.length !== 1 ? 'missing-or-ambiguous-track' : 'missing-transcript', questionImages: q.pages.map((n) => pageRef('questions', n)?.image) }); tracks = [] }
    }
    const id = `context-${digest(JSON.stringify([q.section, refs.map((p) => [p.role, p.pdfPage]), lines.map((l) => l.id)])).slice(0, 20)}`
    const scores = lines.filter((l) => Number.isFinite(l.confidence)).map((l) => l.confidence)
    const confidence = { minimum: scores.length ? Math.min(...scores) : null,
      lowLines: lines.filter((l) => Number.isFinite(l.confidence) && l.confidence < 0.85).map((l) => ({ lineId: l.id, confidence: l.confidence })),
      unknownLines: lines.filter((l) => !Number.isFinite(l.confidence)).map((l) => l.id) }
    const context = { id, key: pair.key, section: q.section, text, complete: complete && Boolean(text),
      status: !text.trim() ? 'missing' : supplied && complete ? 'confirmed' : 'candidate', confidence, reason, label: '识别文字，待核对',
      pages: refs.map((p) => ({ role: p.role, pdfPage: p.pdfPage, image: p.image })), lineIds: lines.map((l) => l.id) }
    contexts.push(context)
    mappings.push({ key: pair.key, contextId: id, track: tracks[0] ?? null, linked: q.section === 'ce' || tracks.length === 1 && Boolean(text), complete: context.complete })
  }
  return { contexts, mappings, unlinked, unusedTracks: inventory.audio.filter((a) => !mappings.some((m) => m.track?.track === a.track)).map((a) => ({ track: a.track, file: a.file })) }
}
export function statistics(pairs, pages, links, unresolved, headings = { inferred: [], pending: [] }, partKeys = []) {
  const emptyPart = () => ({ activities: 0, items: 0, types: { choice: 0, judgement: 0, multi: 0, open: 0, other: 0 }, states: { paired: 0, 'count-mismatch': 0, 'no-answer': 0, 'no-exercise': 0 }, examples: {} })
  const parts = Object.fromEntries(partKeys.map((key) => [key, emptyPart()]))
  for (const p of pairs) {
    const a = p.question ?? p.answer ?? p, key = `${a.section}:${a.part}`
    const part = parts[key] ??= emptyPart()
    part.states[p.status]++; if (p.question || p.questionCount > 0) part.activities++
    part.items += p.items.length
    for (const i of p.items) part.types[i.type]++
    const examples = part.examples[p.status] ??= []
    if (examples.length < 3) examples.push({ key: p.key, questionImages: p.questionPages.map((n) => pages.find((x) => x.role === 'questions' && x.pdfPage === n)?.image), answerImages: p.answerPages.map((n) => pages.find((x) => x.role === 'answers' && x.pdfPage === n)?.image) })
  }
  const pairingIssues = pairs.filter((p) => p.status !== 'paired').map((p) => {
    const qs = p.question?.items.map((i) => i.number) ?? [], as = p.answer?.items.map((i) => i.number) ?? []
    return { key: p.key, status: p.status, reason: p.conflict ?? p.status, questions: p.questionCandidates, answers: p.answerCandidates,
      questionPages: p.questionPages, answerPages: p.answerPages, questionItems: qs, answerItems: as,
      missingAnswerItems: qs.filter((n) => !as.includes(n)), extraAnswerItems: as.filter((n) => !qs.includes(n)),
      duplicateQuestionItems: unique(qs.filter((n, i) => qs.indexOf(n) !== i)), duplicateAnswerItems: unique(as.filter((n, i) => as.indexOf(n) !== i)) }
  })
  return { parts, headings, pairingIssues, readingOrder: { twoColumnPages: pages.filter((p) => p.readingOrder?.columns === 2).map((p) => ({ role: p.role, pdfPage: p.pdfPage })), singleColumnPages: pages.filter((p) => p.readingOrder?.columns === 1).length }, pairingConflicts: pairs.filter((p) => p.conflict).map((p) => ({ key: p.key, reason: p.conflict, questions: p.questionCandidates, answers: p.answerCandidates })), audio: links.mappings.map(({ key, contextId, track, linked, complete }) => ({ key, contextId, track: track?.track ?? null, file: track?.file ?? null, linked, complete, contextStatus: links.contexts.find((c) => c.key === key)?.status ?? 'missing', contextPages: links.contexts.find((c) => c.key === key)?.pages.map((p) => p.image) ?? [] })),
    excludedLines: pages.flatMap((p) => p.excluded), uncertainLines: pages.flatMap((p) => p.uncertain), unlinked: links.unlinked, unusedTracks: links.unusedTracks, unresolved }
}
export async function splitBook({ book, fromWork, to, layout: layoutFile }) {
  bookInfo(book)
  const output = await privateOutput(to, [fromWork, layoutFile].filter(Boolean)), cache = cacheRoot(fromWork, book)
  const recognizedPath = join(cache, 'recognized.json'), recognized = await readJson(recognizedPath)
  const inventoryPath = join(fromWork, 'prep-inventory', `${book}.json`), inventory = await readJson(inventoryPath)
  if (recognized.book !== book || inventory.book !== book || recognized.schemaVersion !== 1) throw new Error('识别清单书号或版本不符')
  const { fingerprint: recognizedHash, ...recognizedBody } = recognized
  if (digest(JSON.stringify(recognizedBody)) !== recognizedHash) throw new Error('识别清单指纹不符')
  const layout = layoutFile ? await readJson(layoutFile) : {}
  if (layoutFile && (layout.book !== book || layout.recognizedFingerprint !== recognized.fingerprint)) throw new Error('布局核对文件不属于当前识别版本')
  let pages = []
  const handwritingReview = []
  const numbering = {}, inputs = [{ path: recognizedPath, sha256: await fileHash(recognizedPath) }, { path: inventoryPath, sha256: await fileHash(inventoryPath) }]
  if (layoutFile) inputs.push({ path: layoutFile, sha256: await fileHash(layoutFile) })
  for (const role of ['questions', 'answers']) {
    const doc = recognized.documents[role], loaded = []
    if (doc.sourceHash !== inventory.documents[role].sha256) throw new Error('材料与渲染版本不一致')
    if (doc.totalPages !== inventory.documents[role].pages || doc.pages.length !== doc.totalPages || doc.pages.some((p, i) => p.pdfPage !== i + 1)) throw new Error('备考书必须逐页完整识别')
    for (const entry of doc.pages) {
      const textPath = await safePath(cache, entry.text), image = await safePath(cache, entry.image)
      if (await fileHash(textPath) !== entry.textHash || await fileHash(image) !== entry.pngHash) throw new Error('识别文字或页图指纹不符')
      const page = await readJson(textPath)
      if (page.origin !== 'vision') throw new Error('两本备考书必须重新 Vision 识别，不使用 PDF 文字层')
      if (book === 'abc-delf-b2' && role === 'answers') handwritingReview.push(handwritingCandidates(orderPageLines({ ...page, role, image }), layout.annotations))
      loaded.push(cleanPage({ ...page, role, image, pngHash: entry.pngHash }, layout.annotations))
      inputs.push({ path: textPath, sha256: entry.textHash })
    }
    const confirmed = book === 'abc-delf-b2' || book === 'entrainez-delf-b2' && role === 'questions' ? { offset: book === 'abc-delf-b2' ? 1 : 0, validFromPdfPage: 1, validToPdfPage: doc.totalPages, evidence: 'phase6c-review-1: confirmed printed/PDF rule; missing footer uses offset, conflicting footer stays unresolved' } : undefined
    const numbered = numberPages(loaded, layout.numbering?.[role] ?? confirmed); numbering[role] = { rule: numbered.printedPageOffset, issues: numbered.issues, observations: numbered.pages.map((p) => ({ pdfPage: p.pdfPage, page: p.page, evidence: p.pageEvidence })) }
    pages.push(...numbered.pages)
  }
  const split = splitPages(book, pages, layout), pairs = pairActivities(split.activities, split.answers, book)
  pages = split.pages
  const answerLines = new Set(split.answers.flatMap((a) => a.lines.map((l) => l.id)))
  if (layout.contexts?.some((c) => c.role === 'answers' && c.lineIds.some((id) => answerLines.has(id)))) throw new Error('原文行与已切出的答案重叠；先核对分区，禁止把答案发给盲做')
  const links = bindContexts(book, pairs, split.passages, pages, inventory, layout)
  const auditPages = layout.annotations?.reviewedPages ?? []
  for (const pair of pairs) pair.handwritingChecked = book !== 'abc-delf-b2' || pair.answerPages.every((n) => auditPages.includes(`answers:${n}`))
  const handwritingPending = book === 'abc-delf-b2' ? unique(pairs.flatMap((p) => p.answerPages)).filter((n) => !auditPages.includes(`answers:${n}`)).map((n) => ({ pdfPage: n, image: pages.find((p) => p.role === 'answers' && p.pdfPage === n)?.image })) : []
  const data = { schemaVersion: 1, book, title: bookInfo(book).title, recognizedFingerprint: recognized.fingerprint, inputs, inventory, numbering, pages, ...split, pairs, ...links,
    partLabels: layout.partLabels ?? {}, statistics: { ...statistics(pairs, pages, links, split.unresolved, split.headings, Object.keys(layout.partLabels ?? {})), handwritingPending, handwritingReview } }
  data.fingerprint = digest(JSON.stringify(data))
  await mkdir(dirname(output), { recursive: true }); await mkdir(output).catch((e) => { throw new Error('切分目录必须是新目录，不覆盖已有产物', { cause: e }) })
  await writeJson(join(output, 'paired.json'), data)
  await writeJson(join(output, 'statistics.json'), data.statistics)
  await writeFile(join(output, 'statistics.md'), statisticsMarkdown(book, data.statistics, numbering), { flag: 'wx' })
  await writeJson(join(output, 'layout-template.json'), { book, recognizedFingerprint: recognized.fingerprint, numbering: {}, ranges: [], starts: [], textCorrections: [], contexts: [], audio: [], partLabels: {},
    annotations: { excludedLines: [], uncertainLines: [], regions: [], reviewedPages: [] },
    pending: { unresolved: split.unresolved, contexts: links.contexts.map(({ key, lineIds, pages, complete, status }) => ({ key, lineIds, pages, complete, status })), handwritingPages: book === 'abc-delf-b2' ? unique(pairs.flatMap((p) => p.answerPages)).map((n) => `answers:${n}`) : [] } })
  await readPaired(output)
  return { book, output, statistics: data.statistics, fingerprint: data.fingerprint }
}
export async function readPaired(root) {
  const data = await readJson(join(root, 'paired.json')), { fingerprint, ...rest } = data
  if (data.schemaVersion !== 1 || digest(JSON.stringify(rest)) !== fingerprint) throw new Error('切分数据指纹不符')
  for (const input of data.inputs) if (await fileHash(input.path) !== input.sha256) throw new Error('只读识别来源已变化；请在新目录重新切分')
  return data
}
export function pairImages(data, pair) {
  const images = (role, numbers) => numbers.map((n) => data.pages.find((p) => p.role === role && p.pdfPage === n)?.image).filter(Boolean)
  return { questions: images('questions', pair.questionPages), answers: images('answers', pair.answerPages), context: data.contexts.find((c) => c.key === pair.key)?.pages.map((p) => p.image) ?? [] }
}
export { activityKey }
