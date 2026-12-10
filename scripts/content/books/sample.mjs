import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { numberPages } from './numbering.mjs'
import { cacheRoot } from './prepare.mjs'
import { BOOKS } from './catalog.mjs'
import { outputRoot, withBookLock, safePath, noSymlinks, fileHash, readJson, optionalJson, writeJson, digest } from './storage.mjs'

export function isExercisePage(page) {
  return page.lines.some((l) => l.bbox.y < page.height * 0.25 && /^E\s*X\s*E\s*R\s*C\s*I\s*C\s*E\s*S[.\s]*$/iu.test(l.text.trim()))
}
export const answerTarget = (text) => { const m = /Exercices?\s+p\s*\.\s*(\d{1,3})/iu.exec(text); return m ? Number(m[1]) : null }
export function selectSample(questionPages, answerPages, count = 10) {
  const questions = numberPages(questionPages).pages
  const selected = questions.filter(isExercisePage).sort((a, b) => a.pdfPage - b.pdfPage).slice(0, count)
  if (selected.length !== count || selected.some((p) => p.page === null)) throw new Error(`缓存内不足 ${count} 个有 EXERCICES 页眉且印刷页码可确认的练习页；保留缓存，补充材料后再选样`)
  const targets = new Set(selected.map((p) => p.page)), seen = new Set(), answerSelection = new Set()
  let current = null, previousPdf = null
  for (const page of answerPages.toSorted((a, b) => a.pdfPage - b.pdfPage)) {
    if (previousPdf !== null && page.pdfPage !== previousPdf + 1) current = null
    previousPdf = page.pdfPage
    for (const line of page.lines.toSorted((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x)) {
      if (/^(?:sommaire|table des mati[eè]res|chapitre\s+\d)/iu.test(line.text.trim())) current = null
      const target = answerTarget(line.text)
      if (target !== null) { current = target; seen.add(target) }
      if (targets.has(current)) answerSelection.add(page.pdfPage)
    }
  }
  const missing = [...targets].filter((n) => !seen.has(n))
  if (missing.length) throw new Error(`答案缓存缺少对应题目页：${missing.join(', ')}；不能据此完成小样`)
  return { method: 'exercise-banner-and-answer-targets', expectedPages: count,
    exercisePages: selected.map((p) => p.pdfPage), printedPages: selected.map((p) => p.page), answerPages: [...answerSelection],
    evidence: questions.map((p) => ({ pdfPage: p.pdfPage, page: p.page, exerciseBanner: isExercisePage(p), selected: selected.includes(p),
      headerLineIds: p.lines.filter((l) => l.bbox.y < p.height * 0.25 && /E\s*X\s*E\s*R\s*C\s*I\s*C\s*E\s*S/iu.test(l.text)).map((l) => l.id) })) }
}

/** Copy verified PNG/text caches to a distinct scratch library; source stays read-only. */
export async function prepareReviewSample(options) {
  if (!Object.hasOwn(BOOKS, options.book ?? '')) throw new Error('无效的 --book')
  if (!options.fromContent) throw new Error('需要 --from-content 旧小样内容库（只读）')
  const sourceRoot = resolve(options.fromContent), to = await outputRoot(options.to, [sourceRoot])
  const from = cacheRoot(sourceRoot, options.book), cache = cacheRoot(to, options.book)
  return withBookLock(to, options.book, async () => {
    const recognized = await readJson(join(from, 'recognized.json')), rendered = await readJson(join(from, 'render.json'))
    if (recognized.book !== options.book || recognized.renderFingerprint !== rendered.fingerprint) throw new Error('源识别缓存与渲染清单不符')
    const pages = {}
    for (const [role, doc] of Object.entries(recognized.documents)) {
      pages[role] = []
      for (const entry of doc.pages) {
        if (await fileHash(await safePath(from, entry.image)) !== entry.pngHash || await fileHash(await safePath(from, entry.text)) !== entry.textHash) throw new Error('源缓存指纹不符，未发布新小样')
        const page = await readJson(await safePath(from, entry.text))
        if (page.pngHash !== entry.pngHash || page.pdfPage !== entry.pdfPage || page.role !== role) throw new Error('源识别页与清单不符')
        pages[role].push(page)
      }
    }
    const selection = selectSample(pages.questions, pages.answers, options.count ?? 10)
    const nextRender = structuredClone(rendered), nextRecognized = structuredClone(recognized)
    for (const target of [nextRender, nextRecognized]) {
      target.documents.questions.exercisePages = selection.exercisePages
      target.documents.answers.pages = target.documents.answers.pages.filter((p) => selection.answerPages.includes(p.pdfPage))
      target.documents.answers.selection = selection.answerPages
      target.sampleSelection = selection
    }
    nextRender.fingerprint = digest(JSON.stringify({ ...nextRender, fingerprint: undefined }))
    nextRecognized.renderFingerprint = nextRender.fingerprint
    nextRecognized.fingerprint = digest(JSON.stringify({ ...nextRecognized, fingerprint: undefined }))
    const old = await optionalJson(join(cache, 'recognized.json'))
    if (old && old.fingerprint !== nextRecognized.fingerprint) throw new Error('目标缓存已经属于不同范围；请用新的 --to')
    for (const doc of Object.values(nextRecognized.documents)) for (const entry of doc.pages) {
      for (const path of [entry.image, entry.text, entry.metadata]) {
        const input = await safePath(from, path), output = join(cache, path)
        await noSymlinks(output, { missing: true }); await mkdir(dirname(output), { recursive: true }); await copyFile(input, output)
      }
    }
    await writeJson(join(cache, 'render.json'), nextRender); await writeJson(join(cache, 'recognized.json'), nextRecognized)
    await writeJson(join(cache, 'sample-selection.json'), selection)
    return { book: options.book, ...selection }
  })
}
