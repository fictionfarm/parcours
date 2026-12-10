import { mkdir, mkdtemp, copyFile, writeFile, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { BOOKS } from './catalog.mjs'
import { cacheRoot } from './prepare.mjs'
import { outputRoot, withBookLock, readJson, optionalJson, writeJson, noSymlinks, safePath, fileHash, digest } from './storage.mjs'
import { numberPages } from './numbering.mjs'
import { collectChapters, splitExercises, splitAnswers, compareExerciseCounts } from './parsers.mjs'
import { loadBookCircles } from './circle-cache.mjs'
import { pairExercises, STATUSES } from './pairing.mjs'
import { buildCandidates } from './candidates.mjs'
import { makeReport, reportMarkdown } from './report.mjs'
import { pageUnderlines, UNDERLINE_VERSION } from './underlines.mjs'
import { alignExercise, alignmentSource, alignmentSummary, ALIGNMENT_VERSION } from './alignment.mjs'
import { isExercisePage } from './sample.mjs'
import { ANSWER_RULES_VERSION, classifyAnswerType } from './answer-rules.mjs'

function validateLines(page) {
  if (!Number.isFinite(page.width) || page.width <= 0 || !Number.isFinite(page.height) || page.height <= 0 || !Array.isArray(page.lines)) throw new Error('识别页尺寸或行数组无效')
  const ids = new Set()
  for (const line of page.lines) {
    if (!line.id || ids.has(line.id) || typeof line.text !== 'string' || !line.bbox || !['x', 'y', 'width', 'height'].every((k) => Number.isFinite(line.bbox[k])) || line.bbox.width < 0 || line.bbox.height <= 0) throw new Error('识别行 ID、文字或坐标无效')
    ids.add(line.id)
  }
}
function applyStructure(page, review) {
  const entry = review?.pages?.find((p) => p.role === page.role && p.pdfPage === page.pdfPage)
  if (!entry) return page
  if (entry.pngHash !== page.pngHash) throw new Error('结构标注与页图指纹不符')
  for (const tag of entry.lines ?? []) {
    const line = page.lines.find((l) => l.id === tag.id)
    if (!line || !['printed-example', 'instruction', 'exercise-marker'].includes(tag.role) || tag.role === 'exercise-marker' && (!Number.isSafeInteger(tag.number) || tag.number < 1)) throw new Error('结构标注的行或角色无效')
    line.role = tag.role; if (tag.number) line.number = tag.number
    line.structureEvidence = { reviewer: review.reviewer, pngHash: entry.pngHash }
  }
  return page
}

export async function verifyBook(directory) {
  const manifest = await readJson(await safePath(directory, 'manifest.json'))
  if (!Object.hasOwn(BOOKS, manifest.id) || manifest.schemaVersion !== 1 || manifest.gradingEligible !== false) throw new Error('练习书清单无效')
  for (const [path, expected] of Object.entries(manifest.files)) if (await fileHash(await safePath(directory, path)) !== expected) throw new Error(`产物缺失或指纹不符：${path}`)
  const exercises = await readJson(await safePath(directory, 'exercises.json')), answers = await readJson(await safePath(directory, 'answers.json'))
  if (new Set(exercises.map((e) => e.id)).size !== exercises.length) throw new Error('练习 ID 重复')
  if (new Set(answers.map((e) => e.id)).size !== answers.length) throw new Error('答案 ID 重复')
  for (const item of [...exercises, ...answers]) {
    if (item.sourceRef.kind !== 'book' || item.sourceRef.id !== manifest.id || item.gradingEligible !== false || !['ocr', 'original'].includes(item.accuracy)) throw new Error('出处或准确度字段无效')
  }
  for (const exercise of exercises) if (!STATUSES.includes(exercise.pairing?.status)) throw new Error('练习缺少配对状态')
  if (manifest.answerRulesVersion) for (const exercise of exercises) {
    const type = classifyAnswerType(exercise, answers, { version: manifest.answerRulesVersion })
    if (exercise.answerType !== type.answerType || JSON.stringify(exercise.answerTypeReasons) !== JSON.stringify(type.answerTypeReasons)) throw new Error('题型分类回读不一致')
    if (manifest.answerRulesVersion >= 2 && ['needsImage', 'needsImageReasons', 'needsImageItems'].some((key) => JSON.stringify(exercise[key]) !== JSON.stringify(type[key]))) throw new Error('图片依赖回读不一致')
  }
  const report = await readJson(await safePath(directory, 'report.json'))
  const questionDoc = manifest.documents.questions
  const scopePages = questionDoc.exercisePages ? questionDoc.pages.filter((p) => questionDoc.exercisePages.includes(p.pdfPage)).map((p) => p.page).filter((p) => p !== null) : null
  const recomputed = pairExercises(structuredClone(exercises), structuredClone(answers), { scopePages })
  for (const status of STATUSES) if (report.statistics[status] !== recomputed.statistics[status] || manifest.statistics[status] !== recomputed.statistics[status]) throw new Error('配对统计回读不一致')
  for (const exercise of exercises) {
    if (exercise.id !== `${manifest.id}:p${exercise.page}:e${exercise.number}` || exercise.sourceRef.page !== exercise.page) throw new Error('练习稳定 ID 或出处页码不一致')
    const pair = recomputed.pairs.find((p) => p.exerciseId === exercise.id)
    if (pair.status !== exercise.pairing.status || JSON.stringify(pair.answerIds) !== JSON.stringify(exercise.pairing.answerIds)) throw new Error('配对记录回读不一致')
  }
  if (manifest.itemAlignmentVersion) {
    const pages = await Promise.all(manifest.documents.questions.pages.map((p) => readJson(safePathForText(directory, p.text))))
    const chapters = await readJson(await safePath(directory, 'chapters.json'))
    const enhanced = splitExercises(pages.map((p) => ({ ...p, lines: p.blankDetection?.lines ?? p.lines })), { book: manifest.id, title: manifest.title, chapters }).exercises
    for (const exercise of exercises) {
      const recomputed = alignExercise(alignmentSource(exercise, enhanced), answers, { page: pages.find((p) => p.pdfPage === exercise.pdfPage) })
      if (JSON.stringify(recomputed) !== JSON.stringify(exercise.itemAlignment)) throw new Error('逐小题对齐回读不一致')
    }
    if (JSON.stringify(alignmentSummary(exercises)) !== JSON.stringify(report.itemStatistics) || JSON.stringify(report.itemStatistics) !== JSON.stringify(manifest.itemStatistics)) throw new Error('逐小题统计回读不一致')
  }
  return { book: manifest.id, exercises: exercises.length, answers: answers.length, statistics: report.statistics, itemStatistics: report.itemStatistics, sampleAcceptance: report.sampleAcceptance }
}

// readJson performs the same no-symlink check as the rest of the importer.
function safePathForText(directory, path) {
  if (!/^(?:answer-)?text\/\d+\.json$/u.test(path)) throw new Error('识别文字路径无效')
  return join(directory, path)
}

export async function importBook(options) {
  const book = BOOKS[options.book]
  if (!book) throw new Error('无效的 --book')
  const to = await outputRoot(options.to, [options.textbooks, options.pointsFile, options.review, options.numbering].filter(Boolean)), cache = cacheRoot(to, options.book)
  return withBookLock(to, options.book, async () => {
    const recognized = await readJson(join(cache, 'recognized.json')), rendered = await readJson(join(cache, 'render.json'))
    if (recognized.book !== options.book || recognized.renderFingerprint !== rendered.fingerprint) throw new Error('识别清单与当前渲染批次不符；先运行 recognize')
    if (options.requireCircles && !options.fullBook && !recognized.sampleSelection) throw new Error('审核小样需先运行 prepare 按页眉选页')
    const circles = await loadBookCircles(cache, recognized, { required: options.requireCircles })
    const review = options.review ? await readJson(options.review) : null, numbering = options.numbering ? await readJson(options.numbering) : null
    if (review && (review.book !== options.book || !review.reviewer || !Array.isArray(review.pages))) throw new Error('结构标注需要 book、reviewer、pages')
    if (numbering && numbering.book !== options.book) throw new Error('页码规则的 book 不符')
    const scope = Object.fromEntries(Object.entries(recognized.documents).map(([role, doc]) => [role, { selection: doc.selection, exercisePages: doc.exercisePages }]))
    const destination = join(to, 'books', options.book), old = await optionalJson(join(destination, 'manifest.json'))
    if (old && JSON.stringify(old.scope) !== JSON.stringify(scope)) throw new Error('不能用不同页范围覆盖已有书库；请改用新的 --to')
    await noSymlinks(destination, { missing: true })
    const stage = await mkdtemp(join(to, 'books', `.${options.book}-import-`)), documents = {}, all = {}, issues = []
    try {
      for (const [role, doc] of Object.entries(recognized.documents)) {
        const prefix = role === 'questions' ? '' : 'answer-', pages = []
        await mkdir(join(stage, `${prefix}pages`)); await mkdir(join(stage, `${prefix}text`))
        for (const entry of doc.pages) {
          const image = await safePath(cache, entry.image), text = await safePath(cache, entry.text)
          if (await fileHash(image) !== entry.pngHash || await fileHash(text) !== entry.textHash) throw new Error(`缓存指纹不符：${role} PDF ${entry.pdfPage}`)
          const raw = await readJson(text)
          if (raw.pngHash !== entry.pngHash || raw.pdfPage !== entry.pdfPage || raw.role !== role) throw new Error('识别页与清单不符')
          validateLines(raw)
          const page = applyStructure(raw, review)
          const detected = circles?.pages.find((p) => p.role === role && p.pdfPage === entry.pdfPage)
          if (detected) page.circleMarkers = detected.markers
          if (options.alignItems && role === 'questions') page.blankDetection = await pageUnderlines(image, page)
          page.selectedForExercises = role === 'questions' && doc.exercisePages?.includes(entry.pdfPage) || false
          await copyFile(image, join(stage, `${prefix}pages`, `${entry.pdfPage}.png`)); pages.push(page)
        }
        const numbered = numberPages(pages, numbering?.[role]); all[role] = numbered.pages
        issues.push(...numbered.issues.map((i) => ({ role, ...i })))
        documents[role] = { totalPages: doc.totalPages, sourceHash: doc.sourceHash, selection: doc.selection, exercisePages: doc.exercisePages, printedPageOffset: numbered.printedPageOffset, pages: [] }
        for (const p of numbered.pages) {
          const image = `${prefix}pages/${p.pdfPage}.png`, text = `${prefix}text/${p.pdfPage}.json`
          await writeJson(join(stage, text), p)
          documents[role].pages.push({ pdfPage: p.pdfPage, page: p.page, pageEvidence: p.pageEvidence, observedPageNumbers: p.observedPageNumbers,
            width: p.width, height: p.height, pngHash: p.pngHash, origin: p.origin, accuracy: p.accuracy, confidence: p.confidence, image, text })
        }
      }
      const chapterResult = collectChapters(all.questions, all.answers)
      const selected = recognized.documents.questions.exercisePages
      const answerResult = splitAnswers(all.answers, { book: options.book, title: book.title })
      const selectedQuestions = selected ? all.questions.filter((p) => selected.includes(p.pdfPage)) : options.fullBook
        ? all.questions.filter((p) => isExercisePage(p) || answerResult.sections.some((s) => s.page !== null && s.page === p.page)) : all.questions
      const exerciseResult = splitExercises(selectedQuestions, { book: options.book, title: book.title, chapters: chapterResult.chapters })
      const countCheck = compareExerciseCounts(selectedQuestions, exerciseResult.exercises, answerResult)
      const pairing = pairExercises(exerciseResult.exercises, answerResult.answers, { scopePages: selected ? selectedQuestions.map((p) => p.page).filter((p) => p !== null) : null })
      for (const pair of pairing.pairs) pair.images = [...new Set([...pair.images,
        ...selectedQuestions.filter((p) => p.page === pair.page).map((p) => `pages/${p.pdfPage}.png`),
        ...(answerResult.sections.find((s) => s.page === pair.page)?.images ?? [])])]
      const enhanced = splitExercises(selectedQuestions.map((p) => ({ ...p, lines: p.blankDetection?.lines ?? p.lines })), { book: options.book, title: book.title, chapters: chapterResult.chapters })
      for (const exercise of exerciseResult.exercises) exercise.itemAlignment = alignExercise(alignmentSource(exercise, enhanced.exercises), answerResult.answers, { page: selectedQuestions.find((p) => p.pdfPage === exercise.pdfPage) })
      for (const exercise of exerciseResult.exercises) Object.assign(exercise, classifyAnswerType(exercise, answerResult.answers))
      for (const pair of pairing.pairs) if (pair.exerciseId) pair.itemAlignment = exerciseResult.exercises.find((e) => e.id === pair.exerciseId).itemAlignment
      const candidates = await buildCandidates(chapterResult.chapters, options)
      issues.push(...chapterResult.issues, ...exerciseResult.issues, ...answerResult.issues, ...countCheck.issues, ...candidates.issues)
      if (!chapterResult.chapters.length) issues.push({ type: 'chapters-unresolved' })
      const manifest = { schemaVersion: 1, id: options.book, title: book.title, edition: book.edition, sourceRef: { kind: 'book', id: options.book, label: book.title },
        accuracy: [...all.questions, ...all.answers].every((p) => p.accuracy === 'original') ? 'original' : 'ocr', gradingEligible: false,
        review: { pairing: 'counts-only', blindSolve: 'not-run', chapterPoints: 'pending-claude' },
        importMode: selected || Object.values(documents).some((d) => d.selection.length !== d.totalPages) ? 'partial' : 'full',
        scope, documents, sampleSelection: recognized.sampleSelection ?? null, exerciseCounts: countCheck.checks,
        itemAlignmentVersion: ALIGNMENT_VERSION, underlineVersion: options.alignItems ? UNDERLINE_VERSION : null,
        answerRulesVersion: ANSWER_RULES_VERSION,
        itemStatistics: alignmentSummary(exerciseResult.exercises),
        circleRecognition: circles ? circles.pages.map((p) => ({ role: p.role, pdfPage: p.pdfPage, detected: p.markers.length,
          recognized: p.markers.filter((c) => c.recognizedNumber !== null).length,
          recognizedRatio: p.markers.length ? p.markers.filter((c) => c.recognizedNumber !== null).length / p.markers.length : null,
          image: `${p.role === 'questions' ? '' : 'answer-'}pages/${p.pdfPage}.png` })) : null,
        pageCount: documents.questions.pages.length, printedPageOffset: documents.questions.printedPageOffset,
        pageRouteBasis: 'physical-pdf-page', statistics: { exercises: exerciseResult.exercises.length, answers: answerResult.answers.length, ...pairing.statistics },
        issues, fingerprint: digest(JSON.stringify({ recognized: recognized.fingerprint, circles: circles?.fingerprint, review, numbering, alignment: ALIGNMENT_VERSION, underlines: options.alignItems ? UNDERLINE_VERSION : null, answerRules: ANSWER_RULES_VERSION })), files: {} }
      const report = makeReport(manifest, pairing, destination)
      for (const [name, data] of Object.entries({ exercises: exerciseResult.exercises, answers: answerResult.answers, chapters: chapterResult.chapters, 'chapter-points.candidates': candidates, pairing, report })) await writeJson(join(stage, `${name}.json`), data)
      await writeFile(join(stage, 'report.md'), reportMarkdown(report))
      for (const doc of Object.values(documents)) for (const p of doc.pages) for (const path of [p.image, p.text]) manifest.files[path] = await fileHash(join(stage, path))
      for (const path of ['exercises.json', 'answers.json', 'chapters.json', 'chapter-points.candidates.json', 'pairing.json', 'report.json', 'report.md']) manifest.files[path] = await fileHash(join(stage, path))
      await writeJson(join(stage, 'manifest.json'), manifest); await verifyBook(stage)
      // Publish a complete directory; an error before this point leaves the old book intact.
      const backup = `${stage}-previous`
      if (old) await rename(destination, backup)
      try { await rename(stage, destination) }
      catch (error) { if (old) await rename(backup, destination); throw error }
      if (old) await rm(backup, { recursive: true })
      const verified = await verifyBook(destination)
      return { directory: destination, manifest, verified }
    } finally { await rm(stage, { recursive: true, force: true }) }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { book: { type: 'string' }, to: { type: 'string' }, textbooks: { type: 'string' }, points: { type: 'string' }, review: { type: 'string' }, numbering: { type: 'string' } } })
  const action = positionals[0] === 'verify' ? async () => { if (!values.to || !BOOKS[values.book]) throw new Error('需要 --to 和 --book'); return verifyBook(join(resolve(values.to), 'books', values.book)) }
    : () => importBook({ ...values, pointsFile: values.points }).then((r) => r.verified)
  await action().then((r) => console.log(JSON.stringify(r, null, 2))).catch((e) => { console.error(e.message); process.exitCode = 1 })
}
