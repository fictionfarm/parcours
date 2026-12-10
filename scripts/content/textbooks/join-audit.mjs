import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { jsonFile, safePath, writeJson } from './files.mjs'
import { loadLexicon, normalizeWord } from './lexicon.mjs'
import { LAYOUT_POLICY } from './layout-blocks.mjs'
import { VISIBILITY_POLICY } from './visibility.mjs'

const tokens = (text) => text.normalize('NFC').replace(/\u00ad/gu, '').match(/[\p{L}\uE000-\uF8FF]+/gu) ?? []
export function gapRatios(line) {
  const fragments = [...(line.fragments ?? [line])].sort((a, b) => a.bbox.x - b.bbox.x)
  return fragments.slice(1).map((f, i) => (f.bbox.x - fragments[i].bbox.x - fragments[i].bbox.width) / Math.max(f.fontSize ?? f.bbox.height, fragments[i].fontSize ?? fragments[i].bbox.height))
}
export function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const bins = [[null, 0], [0, 0.25], [0.25, 0.8], [0.8, 1.5], [1.5, 2.5], [2.5, 5], [5, null]]
  return { count: sorted.length, quantiles: Object.fromEntries([0, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99, 1].map((q) => [q, sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? null])), bins: bins.map(([from, to]) => ({ from, to, count: sorted.filter((v) => v > (from ?? -Infinity) && v <= (to ?? Infinity)).length })) }
}

export function auditPage(page, ocr, lexicon) {
  const ocrText = (ocr?.lines ?? []).map((l) => l.text).join(' '), vision = new Set(tokens(ocrText).map(normalizeWord)), visionJoined = normalizeWord(ocrText).replace(/\s+/gu, '')
  const suspicious = [], trailingLetters = [], mixedCase = [], wideLines = [], repeatedLines = [], sourceRepetitions = []
  let wordCount = 0
  for (const line of page.lines) {
    const gaps = gapRatios(line)
    if (!line.table && gaps.some((v) => v > LAYOUT_POLICY.wideGap)) wideLines.push({ id: line.id, text: line.text, gaps })
    const compact = line.text.replace(/\s/gu, '')
    if (compact.length >= 4 && compact.length % 2 === 0 && compact.slice(0, compact.length / 2) === compact.slice(compact.length / 2) && !line.table) {
      const item = { id: line.id, text: line.text }
      // A repetition inside one original div is printed content (e.g. a
      // repeated utterance), not a second overlapping paint layer.
      if ((line.fragments?.length ?? 1) === 1) sourceRepetitions.push(item)
      else repeatedLines.push(item)
    }
    for (const token of tokens(line.text)) {
      wordCount++
      const word = normalizeWord(token)
      if (/\p{Ll}\p{Lu}/u.test(token)) mixedCase.push({ word: token, line: line.id })
      if (!lexicon || !ocr || word.length < 3 || lexicon.has(word) || vision.has(word)) continue
      const item = { word: token, line: line.id, context: line.text.slice(0, 120), reason: /[\uE000-\uF8FF]/u.test(word) ? 'pua' : visionJoined.includes(word) ? 'ocr-substring' : 'absent' }
      suspicious.push(item)
      if (lexicon.has(word.slice(0, -1)) || vision.has(word.slice(0, -1))) trailingLetters.push(item)
    }
  }
  return { key: page.key, wordCheck: lexicon && ocr ? 'checked' : !lexicon ? 'lexicon-not-supplied' : 'vision-not-supplied', wordCount, suspiciousCount: suspicious.length, absentCount: suspicious.filter((s) => s.reason === 'absent').length, suspicious, wideLines, repeatedLines, sourceRepetitions, trailingLetters, mixedCase, tableRows: page.lines.filter((l) => l.table).length, removedInvisible: page.layoutReview?.invisible ?? [], removedDuplicates: page.layoutReview?.duplicates ?? [], removedCharacterOverprints: page.layoutReview?.characterOverprints ?? [], smallCaps: page.layoutReview?.smallCaps ?? [], visibilityChecked: Boolean(page.layoutReview?.visibilityChecked) }
}

export async function auditJoinedPages(pages, { ocrDirectory, lexicon } = {}) {
  const audited = [], gaps = [], internal = [], sourceGaps = []
  for (const page of pages.filter((p) => /^\d+$/u.test(p.key))) {
    let ocr
    if (ocrDirectory) {
      try { ocr = await jsonFile(await safePath(ocrDirectory, `${page.key}.json`)) } catch (error) { if (error.code !== 'ENOENT') throw error }
      if (ocr && page.layoutReview?.pngHash && ocr.pngHash !== page.layoutReview.pngHash) throw new Error(`Vision 与页面渲染图不匹配：${page.key}`)
    }
    sourceGaps.push(...(page.layoutReview?.sourceGapRatios ?? []))
    gaps.push(...page.lines.flatMap(gapRatios)); internal.push(...(page.layoutReview?.internalGaps ?? []).map((g) => g.ratio))
    audited.push(auditPage(page, ocr, lexicon))
  }
  const sum = (key) => audited.reduce((n, p) => n + (Array.isArray(p[key]) ? p[key].length : p[key]), 0)
  return { schemaVersion: 1, scope: 'numbered-pages', policy: { layout: LAYOUT_POLICY, visibility: VISIBILITY_POLICY, repetition: 'multi-source-full-line; single-source printed repetition listed separately' }, summary: { pages: audited.length, wordCheckedPages: audited.filter((p) => p.wordCheck === 'checked').length, visibilityCheckedPages: audited.filter((p) => p.visibilityChecked).length, words: sum('wordCount'), suspicious: sum('suspiciousCount'), absent: sum('absentCount'), wideLines: sum('wideLines'), widePages: audited.filter((p) => p.wideLines.length).length, repeatedLines: sum('repeatedLines'), sourceRepetitions: sum('sourceRepetitions'), trailingLetters: sum('trailingLetters'), mixedCase: sum('mixedCase'), tableRows: sum('tableRows'), removedInvisible: sum('removedInvisible'), removedInvisibleNonSpace: audited.flatMap((p) => p.removedInvisible).filter((c) => c.character.trim()).length, removedDuplicates: sum('removedDuplicates'), removedCharacterOverprints: sum('removedCharacterOverprints'), smallCaps: sum('smallCaps') }, sourceGapDistribution: distribution(sourceGaps), gapDistribution: distribution(gaps), splitInternalGapDistribution: distribution(internal), pages: audited }
}

export async function joinAudit({ library, ocrDirectory, lexicon, output }) {
  const manifest = await jsonFile(await safePath(library, 'manifest.json'))
  const pages = await Promise.all(manifest.pages.map((p) => safePath(library, `text/${p.key}.json`).then(jsonFile)))
  const result = await auditJoinedPages(pages, { ocrDirectory, lexicon: (await loadLexicon(lexicon)).words })
  if (output) await writeJson(output, result)
  return result
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { library: { type: 'string' }, 'ocr-dir': { type: 'string' }, lexicon: { type: 'string' }, output: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) console.log('node scripts/content/textbooks/join-audit.mjs --library 教材目录 --ocr-dir Vision目录 --lexicon Lexique.tsv --output audit.json')
  else if (!values.library || !values.output) throw new Error('需要 --library 和 --output')
  else console.log((await joinAudit({ library: values.library, ocrDirectory: values['ocr-dir'], lexicon: values.lexicon, output: values.output })).summary)
}
