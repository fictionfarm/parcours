import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { isPrivateCodepoint } from './fonts.mjs'
import { readEpubFonts } from './render-pages.mjs'
import { assertSeparate, safePath, jsonFile, writeJson, digest } from './files.mjs'

const privateChar = (c) => Boolean(c) && isPrivateCodepoint(c.codePointAt(0))
const equal = (a, b) => a.normalize('NFKC').replace(/[’‘]/gu, "'") === b.normalize('NFKC').replace(/[’‘]/gu, "'")
const ligatures = new Set(['fi', 'fl', 'ff', 'ffi', 'ffl', 'ft', 'st'])
const textual = (text) => /[\p{L}\p{N}\p{P}\uE000-\uF8FF]/u.test(text ?? '')

/** Character edit distance with explicit one-glyph/many-letter edges. Collect
 * all optimal paths; an ambiguous glyph alignment must never become a vote. */
export function alignGlyphs(source, recognized) {
  const a = [...source], b = [...recognized.normalize('NFC')], n = a.length, m = b.length
  const forward = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity))
  const backward = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity))
  const edges = (i, j) => {
    const result = []
    // Layout spaces after a ligature must be deletions, not substitutions for
    // its second letter (PUA + space -> fi used to vote for just f).
    if (i < n) result.push({ i: i + 1, j, cost: /\s/u.test(a[i]) ? 0.15 : 1, text: '' })
    if (j < m) result.push({ i, j: j + 1, cost: /\s/u.test(b[j]) ? 0.15 : 1 })
    if (i < n && j < m) {
      result.push({ i: i + 1, j: j + 1, cost: privateChar(a[i]) || equal(a[i], b[j]) ? 0 : 1, text: b[j] })
      if (privateChar(a[i])) for (const length of [2, 3]) {
        const text = b.slice(j, j + length).join('')
        if (j + length <= m && ligatures.has(text)) result.push({ i: i + 1, j: j + length, cost: 0.05 * (length - 1), text })
      }
    }
    return result
  }
  forward[0][0] = 0
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) for (const edge of edges(i, j)) forward[edge.i][edge.j] = Math.min(forward[edge.i][edge.j], forward[i][j] + edge.cost)
  backward[n][m] = 0
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) for (const edge of edges(i, j)) backward[i][j] = Math.min(backward[i][j], edge.cost + backward[edge.i][edge.j])
  const mappings = [], distance = forward[n][m]
  let offset = 0
  for (let i = 0; i < n; offset += a[i++].length) if (privateChar(a[i])) {
    const choices = new Set()
    for (let j = 0; j <= m; j++) for (const edge of edges(i, j)) {
      if (edge.i === i + 1 && Math.abs(forward[i][j] + edge.cost + backward[edge.i][edge.j] - distance) < 1e-8) choices.add(edge.text)
    }
    mappings.push({ index: offset, character: a[i], choices: [...choices], text: choices.size === 1 ? [...choices][0] : null })
  }
  return { distance, errorRate: distance / Math.max(n, m, 1), mappings }
}

export function inWord(text, index) {
  // A full PUA title is textual until OCR proves otherwise; chains adjacent to
  // a Unicode letter count as in-word even when the immediate neighbor is PUA.
  const before = text.slice(0, index).match(/[\p{L}\uE000-\uF8FF]*$/u)?.[0] ?? ''
  const after = text.slice(index + 1).match(/^[\p{L}\uE000-\uF8FF]*/u)?.[0] ?? ''
  return /\p{L}/u.test(before + after)
}

function overlaps(a, b) {
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return x / Math.max(1, Math.min(a.width, b.width)) > 0.3 && y / Math.max(1, Math.min(a.height, b.height)) > 0.45
}

/** OCR may split a div or join adjacent divs. Connected bbox components align
 * each OCR observation once, avoiding votes repeated across neighboring lines. */
export function lineObservations(rendered, ocr) {
  const rows = rendered.lines.filter((line, i) => !rendered.lines.slice(0, i).some((prior) => prior.text === line.text && Math.abs(prior.bbox.x - line.bbox.x) < 2 && Math.abs(prior.bbox.y - line.bbox.y) < 2 && JSON.stringify(prior.glyphs?.map((g) => g.key)) === JSON.stringify(line.glyphs?.map((g) => g.key))))
  const matches = rows.map((row) => row.visible === false ? [] : ocr.lines.flatMap((line, i) => overlaps(row.bbox, line.bbox) ? [i] : [])), visited = new Set(), observations = []
  for (let start = 0; start < rows.length; start++) {
    if (visited.has(start)) continue
    const sourceIndices = new Set([start]), ocrIndices = new Set(matches[start])
    let changed = true
    while (changed) {
      changed = false
      for (let i = 0; i < rows.length; i++) if (!sourceIndices.has(i) && matches[i].some((j) => ocrIndices.has(j))) {
        sourceIndices.add(i); for (const j of matches[i]) ocrIndices.add(j); changed = true
      }
    }
    for (const i of sourceIndices) visited.add(i)
    const sources = [...sourceIndices].map((i) => rows[i]).sort((a, b) => a.bbox.x - b.bbox.x)
    if (!sources.some((s) => s.glyphs?.some((g) => privateChar(g.decoded)))) continue
    const recognized = [...ocrIndices].map((i) => ocr.lines[i]).sort((a, b) => a.bbox.x - b.bbox.x)
    const text = recognized.map((r) => r.rawText ?? r.text).join(' ')
    const source = sources.map((s) => s.text).join(' '), alignment = alignGlyphs(source, text)
    const sameRow = sources.every((s) => Math.abs(s.bbox.y - sources[0].bbox.y) < Math.max(s.bbox.height, sources[0].bbox.height) * 0.6)
    const usable = sameRow && recognized.length > 0 && recognized.every((r) => r.confidence >= 0.6) && alignment.errorRate <= 0.25
    let offset = 0
    for (const row of sources) {
      for (const glyph of row.glyphs ?? []) {
        if (!privateChar(glyph.decoded)) continue
        const aligned = alignment.mappings.find((m) => m.index === offset + glyph.index)
        const candidate = usable ? aligned?.text ?? null : null
        const isolated = [...row.text].filter((c) => !/\s/u.test(c)).length === 1
        observations.push({ ...glyph, book: rendered.book, page: rendered.key, lineId: row.id, libraryLineId: row.libraryLineId, bbox: row.bbox, inWord: inWord(row.text, glyph.index), candidate,
          // Missing OCR is not proof of an icon. Require a recognized symbol or
          // a unique deletion bracketed by reliable neighboring text.
          iconEvidence: usable && candidate !== null && !textual(candidate) && (candidate !== '' || !isolated && /\p{L}/u.test(source)),
          sawLetter: /[\p{L}\p{N}]/u.test(candidate ?? '') || (!usable && recognized.some((r) => /[\p{L}\p{N}]/u.test(r.text))),
          reason: !recognized.length ? 'no-ocr' : !sameRow ? 'overlapping-rows' : !usable ? 'low-quality-alignment' : candidate === null ? 'ambiguous-alignment' : null,
          sourceText: row.text, recognizedText: text })
      }
      offset += row.text.length + 1
    }
  }
  return observations
}

export function voteGlyphs(observations, { minimum = 3, agreement = 0.9 } = {}) {
  const groups = new Map(), glyphs = {}, details = {}, pending = []
  for (const observation of observations) {
    const key = observation.outlineHash ?? observation.hash ?? observation.key?.split(':')[0] ?? `unfingerprinted:${observation.book}:${observation.codepoint}:${observation.font}`
    if (!groups.has(key)) groups.set(key, [])
    // Retry/repeated input must not manufacture three independent occurrences.
    const rows = groups.get(key), identity = (o) => `${o.book}/${o.page}/${o.lineId}/${o.index}`
    if (!rows.some((o) => identity(o) === identity(observation))) rows.push(observation)
  }
  for (const [key, occurrences] of groups) {
    const votes = new Map()
    for (const o of occurrences) if (o.candidate !== null && o.candidate !== undefined && o.candidate !== '') votes.set(o.candidate, (votes.get(o.candidate) ?? 0) + 1)
    const [candidate, count = 0] = [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? []
    const iconVotes = occurrences.filter((o) => o.iconEvidence).length
    const icon = !occurrences.some((o) => o.inWord || o.sawLetter || textual(o.candidate)) && iconVotes >= minimum && iconVotes / occurrences.length >= agreement
    const fingerprinted = /^[a-f0-9]{64}$/u.test(key)
    const accepted = fingerprinted && (icon || count >= minimum && count / occurrences.length >= agreement)
    const detail = { type: icon ? 'icon' : 'text', occurrences: occurrences.length, votes: Object.fromEntries(votes), agreement: (icon ? iconVotes : count) / occurrences.length, books: [...new Set(occurrences.map((o) => o.book))], originalKeys: [...new Set(occurrences.map((o) => o.key).filter(Boolean))] }
    if (accepted) { glyphs[key] = icon ? '' : candidate; details[key] = detail }
    else pending.push({ key, ...detail, reason: !fingerprinted ? 'missing-outline' : occurrences.length < minimum ? 'insufficient-occurrences' : votes.size > 1 ? 'conflict' : 'insufficient-consensus', occurrences })
  }
  const books = Object.fromEntries([...new Set(observations.map((o) => o.book))].map((book) => [book, {
    learned: Object.values(details).filter((d) => d.books.includes(book) && d.type !== 'icon').length,
    icons: Object.values(details).filter((d) => d.books.includes(book) && d.type === 'icon').length,
    pending: pending.filter((p) => p.books.includes(book)).length,
  }]))
  return { schemaVersion: 1, source: 'learned', policy: { key: 'normalized-outline-sha256', minimum, agreement, denominator: 'all-distinct-occurrences' }, glyphs, details, books, pending }
}

export async function cropLine(imagePath, bbox, destination) {
  const image = typeof imagePath === 'string' ? await loadImage(imagePath) : imagePath, x = Math.max(0, Math.floor(bbox.x - 8)), y = Math.max(0, Math.floor(bbox.y - 8))
  const width = Math.min(image.width - x, Math.ceil(bbox.width + 16)), height = Math.min(image.height - y, Math.ceil(bbox.height + 16))
  if (width <= 0 || height <= 0) throw new Error('行图裁片在图片范围外')
  const canvas = createCanvas(width, height)
  canvas.getContext('2d').drawImage(image, x, y, width, height, 0, 0, width, height)
  await mkdir(dirname(destination), { recursive: true }); await writeFile(destination, canvas.toBuffer('image/png'))
}

export async function learnGlyphs({ inputs, output, sources = [] }) {
  output = resolve(output)
  const observations = []
  if (sources.length && sources.length !== inputs.length) throw new Error('--source 必须与 --input 一一对应')
  for (const [inputIndex, input] of inputs.entries()) {
    await assertSeparate(input, output)
    const manifest = await jsonFile(await safePath(input, 'manifest.json'))
    const fonts = sources[inputIndex] ? await readEpubFonts(join(resolve(sources[inputIndex]), 'OEBPS')) : null
    for (const entry of manifest.pages) {
      const rendered = await jsonFile(await safePath(manifest.renderDirectory, entry.metadata)), ocr = await jsonFile(await safePath(input, entry.ocr))
      const image = await safePath(manifest.renderDirectory, entry.png)
      if (ocr.pngHash !== rendered.pngHash || rendered.pngHash !== digest(await readFile(image))) throw new Error(`识别与渲染不是同一张图：${entry.key}`)
      // Enrich the old render cache in memory; no Chromium rerender and no
      // modification to the page images/metadata or private source fonts.
      if (fonts) for (const line of rendered.lines) for (const glyph of line.glyphs ?? []) {
        const font = fonts.get(glyph.font), gid = font?.cmap.get(glyph.codepoint)
        if (font?.outlines[gid] !== glyph.hash) throw new Error(`字体与渲染缓存不符：${entry.key}/${glyph.font}`)
        glyph.outlineHash = font.outlineHashes[gid]
      }
      observations.push(...lineObservations(rendered, ocr).map((o) => ({ ...o, image })))
    }
  }
  const result = voteGlyphs(observations), review = join(dirname(output), 'glyph-review')
  // Every unresolved occurrence gets a crop; repeated glyphs on one line share it.
  const crops = new Set(), byImage = new Map()
  for (const entry of result.pending) for (const occurrence of entry.occurrences) {
    const list = byImage.get(occurrence.image) ?? []; list.push(occurrence); byImage.set(occurrence.image, list)
  }
  for (const [imagePath, occurrences] of byImage) {
    const image = await loadImage(imagePath)
    for (const occurrence of occurrences) {
      const crop = join(review, occurrence.book, `${occurrence.page}-${occurrence.lineId}.png`)
      if (!crops.has(crop)) { await cropLine(image, occurrence.bbox, crop); crops.add(crop) }
      occurrence.crop = crop
    }
  }
  const { pending, ...mapping } = result
  await writeJson(output, mapping)
  await writeJson(join(review, 'pending.json'), pending)
  await writeFile(join(dirname(output), 'glyph-report.md'), `# 字形学习\n\n${Object.entries(result.books).map(([book, s]) => `- ${book}：学到 ${s.learned}；图标 ${s.icons}；待核对 ${s.pending}。`).join('\n')}\n\n阈值：至少 3 次有效投票，占全部独立出现次数 ≥ 90%；没有 OCR 不自动归为图标。\n待核对清单：${join(review, 'pending.json')}\n`)
  return mapping
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { input: { type: 'string', multiple: true }, source: { type: 'string', multiple: true }, output: { type: 'string' } } })
  if (!values.input?.length || !values.output) throw new Error('需要 --input OCR目录（可重复） --output learned-glyphs.json')
  await learnGlyphs({ inputs: values.input, sources: values.source, output: values.output }).catch((error) => { console.error(error); process.exitCode = 1 })
}
