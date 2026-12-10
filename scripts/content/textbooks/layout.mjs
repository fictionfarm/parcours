import { JSDOM } from 'jsdom'
import { isPrivateCodepoint } from './fonts.mjs'
import { glyphKey } from './glyph-maps.mjs'
import { layoutBlocks, deduplicateLines, joinFragments, LAYOUT_POLICY } from './layout-blocks.mjs'
import { invisibleCharacter, parseColor, hasTableRuling, renderedCharacter, pageBackground, hasColoredField } from './visibility.mjs'

export const SPACE_RATIO = 0.25
const rounded = (value) => Math.round(value * 1000) / 1000

export function styleRules(css) {
  const map = new Map()
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const values = Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);?/gu)].map((m) => [m[1], m[2].trim()]))
    for (const part of selector.split(',')) if (/^\.[\w-]+$/u.test(part.trim())) map.set(part.trim().slice(1), { ...map.get(part.trim().slice(1)), ...values })
  }
  return map
}

function styles(element, rules) {
  const result = {}
  for (const c of element.classList ?? []) Object.assign(result, rules.get(c))
  for (const [, key, value] of (element.getAttribute?.('style') ?? '').matchAll(/([\w-]+)\s*:\s*([^;]+);?/gu)) result[key] = value
  return result
}

/** Image coordinates in the decoded text layer's top-left page pixels. */
export function pageImages(document, rules, pageWidth, pageHeight) {
  const px = (value) => /^-?[\d.]+(?:px)?$/u.test(value ?? '') ? parseFloat(value) : undefined
  return [...document.querySelectorAll('img.bi')].flatMap((element) => {
    const style = styles(element, rules), width = px(style.width), height = px(style.height)
    if (!width || !height || style.display === 'none' || style.visibility === 'hidden') return []
    const src = element.getAttribute('src')
    if (!src) return []
    let points = [[0, 0], [width, 0], [width, height], [0, height]]
    for (let node = element; node && !node.classList.contains('pc'); node = node.parentElement) {
      const s = styles(node, rules), parent = node.parentElement ? styles(node.parentElement, rules) : {}
      const w = px(s.width) ?? width, h = px(s.height) ?? height
      const parentHeight = px(parent.height) ?? pageHeight, parentWidth = px(parent.width) ?? pageWidth
      const x = px(s.left) ?? (px(s.right) === undefined ? 0 : parentWidth - px(s.right) - w)
      const y = px(s.top) ?? (px(s.bottom) === undefined ? 0 : parentHeight - px(s.bottom) - h)
      const matrix = s.transform?.match(/^matrix\(([^)]+)\)$/u)?.[1].split(',').map(Number) ?? [1, 0, 0, 1, 0, 0]
      const origin = (s['transform-origin'] ?? '50% 50%').split(/\s+/u)
      const ox = origin[0].endsWith('%') ? parseFloat(origin[0]) * w / 100 : px(origin[0]) ?? 0
      const oy = (origin[1] ?? '50%').endsWith('%') ? parseFloat(origin[1] ?? '50') * h / 100 : px(origin[1]) ?? 0
      points = points.map(([a, b]) => [matrix[0] * (a - ox) + matrix[2] * (b - oy) + matrix[4] + ox + x, matrix[1] * (a - ox) + matrix[3] * (b - oy) + matrix[5] + oy + y])
    }
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1])
    const bbox = { x: rounded(Math.min(...xs)), y: rounded(Math.min(...ys)), width: rounded(Math.max(...xs) - Math.min(...xs)), height: rounded(Math.max(...ys) - Math.min(...ys)) }
    // The large background often contains all page photos; enlarging it alone
    // drops the text layer. Use the reader's whole-page zoom for these instead.
    return Object.values(bbox).every(Number.isFinite) && (bbox.width >= 40 || bbox.height >= 40)
      && bbox.width * bbox.height <= pageWidth * pageHeight / 2 ? [{ src, bbox }] : []
  })
}

/** Column first, top to bottom in each column; spanning headings divide bands.
 * Transcript pages have stable columns; body/table layouts retain bbox for selection.
 */
export function readingOrder(lines, pageWidth, { columns } = {}) {
  if (lines.length < 2) return lines.map((l) => ({ ...l, column: 0 }))
  const byY = (a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x
  let anchors = columns
  if (!anchors) {
    const bins = new Map()
    const sizes = lines.map((l) => l.fontSize ?? l.bbox.height).sort((a, b) => a - b), median = sizes[Math.floor(sizes.length / 2)]
    for (const line of lines.filter((l) => l.bbox.width >= pageWidth * 0.1 && (l.fontSize ?? l.bbox.height) < median * 1.6)) {
      const bin = Math.round(line.bbox.x / (pageWidth * 0.012)), group = bins.get(bin) ?? []
      group.push(line.bbox.x); bins.set(bin, group)
    }
    anchors = []
    for (const group of [...bins.values()].sort((a, b) => b.length - a.length)) {
      const x = group.reduce((sum, n) => sum + n, 0) / group.length
      if (group.length >= 2 && anchors.every((a) => Math.abs(a - x) > pageWidth * 0.22)) anchors.push(x)
    }
    anchors.sort((a, b) => a - b)
    if (!anchors.length || anchors.length > 4) anchors = [Math.min(...lines.map((l) => l.bbox.x))]
  }
  const boundaries = anchors.slice(1).map((x) => x - pageWidth * 0.025)
  const normal = [], spanning = []
  for (const line of lines) {
    const column = boundaries.filter((x) => line.bbox.x >= x).length
    const right = line.bbox.x + line.bbox.width
    // Only headings truly crossing a gutter divide the reading bands.
    if (boundaries.some((x) => line.bbox.x < x - pageWidth * 0.08 && right > x + pageWidth * 0.08)) spanning.push({ ...line, column: -1 })
    else normal.push({ ...line, column })
  }
  const result = []
  for (const heading of spanning.sort(byY)) {
    const before = normal.filter((l) => l.bbox.y < heading.bbox.y)
    result.push(...before.sort((a, b) => a.column - b.column || byY(a, b)), heading)
    for (const l of before) normal.splice(normal.indexOf(l), 1)
  }
  return [...result, ...normal.sort((a, b) => a.column - b.column || byY(a, b))]
}

export function mergeLineFragments(lines) {
  const groups = []
  for (const line of deduplicateLines(lines).lines) {
    const group = groups.findLast((g) => g[0].column === line.column && g[0].block === line.block && !g[0].table && !line.table && Math.abs(g[0].bbox.y - line.bbox.y) < Math.max(g[0].fontSize ?? g[0].bbox.height, line.fontSize ?? line.bbox.height) * 0.3 && Math.abs(line.bbox.x - (g.at(-1).bbox.x + g.at(-1).bbox.width)) <= Math.min(g[0].fontSize ?? g[0].bbox.height, line.fontSize ?? line.bbox.height) * LAYOUT_POLICY.inlineGap)
    if (group) group.push(line); else groups.push([line])
  }
  return groups.map((group) => joinFragments(group))
}

export function paragraphsFromLines(lines) {
  const vocabulary = new Set(lines.flatMap((l) => l.text.toLocaleLowerCase('fr').match(/[\p{L}]+/gu) ?? []))
  const paragraphs = []
  let previous
  for (const line of lines) {
    const close = previous && !previous.table && !line.table && previous.block === line.block && previous.column === line.column && line.bbox.y >= previous.bbox.y && line.bbox.y - (previous.bbox.y + previous.bbox.height) < Math.max(previous.fontSize ?? previous.bbox.height, 10) * 1.4
    const sameSize = previous && Math.abs((line.fontSize ?? line.bbox.height) - (previous.fontSize ?? previous.bbox.height)) < (line.fontSize ?? line.bbox.height) * 0.2
    if (close && sameSize && !/^(?:[•■]|Piste\s+\d|Vidéo\s+\d)/iu.test(line.text)) {
      const prior = paragraphs.at(-1), tail = prior.text.match(/([\p{L}]+)([-\u00ad])$/u), head = line.text.match(/^([\p{Ll}]+)/u)
      const canJoin = tail && head && (tail[2] === '\u00ad' || vocabulary.has((tail[1] + head[1]).toLocaleLowerCase('fr')))
      prior.text = canJoin ? prior.text.slice(0, -1) + line.text : `${prior.text} ${line.text}`
      prior.lineIds.push(line.id)
    } else paragraphs.push({ text: line.text, lineIds: [line.id], accuracy: line.accuracy, ...(line.block ? { block: line.block } : {}), ...(line.table ? { table: true } : {}) })
    previous = line
  }
  return paragraphs
}

/** Small capitals have a shared short cap line, including an unambiguous
 * uppercase member. Do not uppercase ordinary lower-case words by spelling. */
export function normalizeSmallCaps(pieces) {
  const corrections = []
  let run = []
  const flush = () => {
    const letters = run.filter((p) => p.text)
    const seed = letters.find((p) => /^[\p{Lu}]$/u.test(p.text) && p.ink && p.metrics?.capHeight > 0 && p.ink.top < p.metrics.capHeight * 0.9)
    if (seed && letters.length >= 2 && letters.every((p) => p.ink && p.metrics === seed.metrics && Math.abs(p.ink.top - seed.ink.top) < 0.02 && p.ink.bottom > -0.02)) {
      for (const piece of letters) if (/^[\p{Ll}]$/u.test(piece.text)) {
        corrections.push({ key: piece.glyph?.key, from: piece.text, to: piece.text.toLocaleUpperCase('fr'), reason: 'small-cap-height-run' })
        piece.text = piece.text.toLocaleUpperCase('fr')
      }
    }
    run = []
  }
  for (const piece of pieces) {
    if (/^[\p{L}]$/u.test(piece.text) || !piece.text && piece.kerning) run.push(piece)
    else flush()
  }
  flush(); return corrections
}

export function extractPage(html, { fonts = new Map(), decodeGlyph = (c) => c, spaceRatio = SPACE_RATIO, rendered, sourceOnly = false } = {}) {
  const dom = new JSDOM(html), document = dom.window.document
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n'), rules = styleRules(css)
  const fontFiles = new Map([...css.matchAll(/@font-face\s*\{[^}]*font-family:\s*([^;]+);[^}]*src:\s*url\(["']?([^)'"\s]+)/gu)].map((m) => [m[1].trim(), m[2]]))
  const viewport = document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? ''
  const width = Number(viewport.match(/width\s*=\s*([\d.]+)/u)?.[1] ?? 1509), height = Number(viewport.match(/height\s*=\s*([\d.]+)/u)?.[1] ?? 2048)
  const gaps = [], unresolved = new Set(), invisible = [], internalGaps = [], smallCaps = [], characterOverprints = []
  const background = rendered?.pixels ? pageBackground(rendered.pixels) : null
  function content(node, inherited = {}) {
    if (node.nodeType === 3) {
      let text = '', length = 0
      const glyphs = [], pieces = []
      const font = fonts.get(fontFiles.get(inherited['font-family'])), size = parseFloat(inherited['font-size']) || 40
      for (const c of node.textContent) {
        const decoded = decodeGlyph(c, font)
        if (isPrivateCodepoint(c.codePointAt(0))) {
          const hash = font?.outlines[font.cmap.get(c.codePointAt(0))] ?? null
          glyphs.push({ index: text.length, character: c, decoded, hash, outlineHash: font?.outlineHashes?.[font.cmap.get(c.codePointAt(0))] ?? hash, codepoint: c.codePointAt(0), key: glyphKey(hash, c.codePointAt(0)), font: fontFiles.get(inherited['font-family']) ?? null })
        }
        if (/[\uE000-\uF8FF]/u.test(decoded)) unresolved.add(c)
        const width = (font?.width(c.codePointAt(0)) ?? 0.5) * size + (parseFloat(inherited['letter-spacing']) || 0) + (/\s/u.test(c) ? parseFloat(inherited['word-spacing']) || 0 : 0)
        const path = font?.paths?.[font.cmap.get(c.codePointAt(0))]
        const ys = path?.flatMap((p) => p.slice(2).filter((_, i) => i % 2 === 0)) ?? [], xs = path?.flatMap((p) => p.slice(1).filter((_, i) => i % 2 === 0)) ?? []
        const ink = ys.length ? { top: Math.max(...ys) / 100000, bottom: Math.min(...ys) / 100000, left: Math.min(...xs) / 100000, right: Math.max(...xs) / 100000 } : null
        pieces.push({ text: decoded, character: c, ink, path, metrics: font?.metrics, color: parseColor(inherited.color), width, size, spacing: /^\s+$/u.test(decoded), glyph: isPrivateCodepoint(c.codePointAt(0)) ? glyphs.at(-1) : null })
        text += decoded
        length += width
      }
      return { text, width: length, glyphs, pieces }
    }
    if (node.nodeType !== 1) return { text: '', width: 0 }
    const style = { ...Object.fromEntries(['font-family', 'font-size', 'letter-spacing', 'word-spacing', 'color'].filter((k) => inherited[k] !== undefined).map((k) => [k, inherited[k]])), ...styles(node, rules) }
    const fontSize = parseFloat(style['font-size']) || 40
    if (node.classList.contains('_') && !node.textContent) {
      const width = (parseFloat(style.width) || 0) + (parseFloat(style['margin-left']) || 0)
      gaps.push({ ratio: rounded(width / fontSize), width })
      return { text: width >= fontSize * spaceRatio ? ' ' : '', width, pieces: [{ text: width >= fontSize * spaceRatio ? ' ' : '', width, size: fontSize, spacing: true, kerning: true }] }
    }
    if (node.tagName === 'BR') return { text: '\n', width: 0, pieces: [{ text: '\n', width: 0, size: fontSize }] }
    const result = [...node.childNodes].reduce((out, child) => { const c = content(child, style); return { text: out.text + c.text, width: out.width + c.width, pieces: [...out.pieces, ...(c.pieces ?? [])], glyphs: [...out.glyphs, ...(c.glyphs ?? []).map((g) => ({ ...g, index: g.index + out.text.length }))] } }, { text: '', width: 0, glyphs: [], pieces: [] })
    if (node.classList.contains('_')) {
      const actual = (Number.isFinite(parseFloat(style.width)) ? parseFloat(style.width) : result.width) + (parseFloat(style['margin-left']) || 0)
      if (actual !== result.width) result.pieces.push({ text: '', width: actual - result.width, size: fontSize, spacing: true, kerning: true })
      result.width = actual
    }
    return result
  }
  const lines = [], glyphOccurrences = []
  for (const [index, element] of [...document.querySelectorAll('div.t')].entries()) {
    const style = styles(element, rules)
    const parsed = content(element)
    // pdf2htmlEX sometimes emits a real (PUA) space whose advance is cancelled
    // by adjacent kerning spans. Decide from the net advance, not decoded text
    // or French spelling. Keep ordinary/narrow spaces and the original bbox.
    for (let i = 0; i < parsed.pieces.length; i++) {
      if (!parsed.pieces[i].spacing) continue
      let end = i + 1
      while (parsed.pieces[end]?.spacing) end++
      const run = parsed.pieces.slice(i, end)
      if (run.some((p) => p.kerning && p.width < 0) && run.reduce((sum, p) => sum + p.width, 0) <= Math.min(...run.map((p) => p.size)) * 0.02) {
        for (const piece of run) piece.text = ''
      }
      i = end - 1
    }
    if (!sourceOnly) smallCaps.push(...normalizeSmallCaps(parsed.pieces).map((c) => ({ ...c, line: `line-${index + 1}` })))
    if (style.visibility === 'hidden') continue
    const matrix = style.transform?.match(/matrix\(([^)]+)\)/u)?.[1].split(',').map(Number) ?? [1, 0, 0, 1, 0, 0]
    const sx = Math.hypot(matrix[0], matrix[1]), sy = Math.hypot(matrix[2], matrix[3])
    const fontSize = parseFloat(style['font-size']) || 40, boxHeight = (parseFloat(style.height) || fontSize) * sy
    let x = parseFloat(style.left) || 0, bottom = parseFloat(style.bottom) || 0
    for (let parent = element.parentElement; parent && !parent.classList.contains('pc'); parent = parent.parentElement) {
      const ps = styles(parent, rules); x += parseFloat(ps.left) || 0; bottom += parseFloat(ps.bottom) || 0
    }
    const sourceId = `line-${index + 1}`, measured = rendered?.lines.find((l) => l.id === sourceId)
    let offset = 0
    for (const piece of parsed.pieces) {
      piece.offset = offset; offset += piece.width
      if (!sourceOnly && piece.text.trim()) {
        const prior = parsed.pieces.find((p) => p !== piece && p.offset !== undefined && p.text === piece.text && p.size === piece.size && Math.max(0, Math.min(p.offset + p.width, piece.offset + piece.width) - Math.max(p.offset, piece.offset)) / Math.max(p.width, piece.width, 0.001) > 0.8)
        if (prior) { characterOverprints.push({ line: sourceId, character: piece.text, offset: piece.offset, keptOffset: prior.offset }); piece.text = ''; continue }
      }
      if (!piece.text || !measured || !piece.color) continue
      const { bbox, outline } = renderedCharacter(piece, measured.bbox, matrix, rendered.scale, parsed.width)
      const hidden = invisibleCharacter(rendered.pixels, bbox, piece.color, outline)
      if (hidden && !(piece.text === '_' && hasColoredField(rendered.pixels, bbox, background))) {
        invisible.push({ line: sourceId, character: piece.text, original: piece.character, color: piece.color, bbox, ...hidden })
        piece.text = piece.spacing && piece.width > 0 ? ' ' : ''
      }
    }
    // A single div.t can contain two table cells/columns separated by a large
    // positioning span. Preserve the advance but split before merging lines.
    const chunks = [[]]
    for (let i = 0; i < parsed.pieces.length; i++) {
      const piece = parsed.pieces[i]
      if (piece.spacing) {
        let end = i + 1
        while (parsed.pieces[end]?.spacing) end++
        const run = parsed.pieces.slice(i, end), localSize = Math.min(chunks.at(-1).findLast((p) => p.text.trim())?.size ?? fontSize, parsed.pieces.slice(end).find((p) => p.text.trim())?.size ?? fontSize), gap = run.reduce((n, p) => n + p.width, 0) / localSize
        if (!sourceOnly && gap > LAYOUT_POLICY.inlineGap && chunks.at(-1).some((p) => p.text.trim()) && parsed.pieces.slice(end).some((p) => p.text.trim())) {
          internalGaps.push({ line: sourceId, ratio: rounded(gap) })
          chunks.push([]); i = end - 1; continue
        }
      }
      chunks.at(-1).push(piece)
    }
    for (const [part, pieces] of chunks.entries()) {
      let value = ''
      const glyphs = []
      for (const piece of pieces) {
        if (piece.glyph) glyphs.push({ ...piece.glyph, index: value.length, decoded: piece.text })
        value += piece.text
      }
      const text = value.replace(/\s+/gu, ' ').trim()
      glyphOccurrences.push(...glyphs.map((g) => ({ ...g, lineId: sourceId })))
      if (!text) continue
      const left = pieces[0].offset, advance = pieces.reduce((n, p) => n + p.width, 0)
      lines.push({ id: chunks.length === 1 ? sourceId : `${sourceId}-part-${part + 1}`, sourceId, text,
        glyphs: glyphs.map((g) => ({ ...g, index: value.slice(0, g.index).replace(/\s+/gu, ' ').trimStart().length })),
        leadingSpace: /^\s/u.test(value), trailingSpace: /\s$/u.test(value),
        bbox: { x: rounded(x + left * sx), y: rounded(height - bottom - boxHeight), width: rounded(Math.max(0, advance * sx)), height: rounded(boxHeight) }, fontSize: rounded(Math.max(...pieces.filter((p) => p.text.trim()).map((p) => p.size)) * sy), accuracy: 'joined' })
    }
  }
  const layout = layoutBlocks(lines, width, { tableRuling: rendered ? (a, b) => hasTableRuling(rendered.pixels, a, b, rendered.scale) : undefined }), ordered = layout.lines
  const paragraphs = paragraphsFromLines(ordered)
  const icons = [...document.querySelectorAll('section.appelmedia')].map((element) => {
    const style = styles(element, rules)
    return { id: element.id, bbox: Object.fromEntries(['left', 'top', 'width', 'height'].map((key) => [key === 'left' ? 'x' : key === 'top' ? 'y' : key, parseFloat(style[key]) || 0])) }
  })
  const images = pageImages(document, rules, width, height)
  dom.window.close()
  return { width, height, images, coordinateSystem: 'top-left-pixels', glyphOccurrences, rawLines: lines, blocks: layout.blocks, layoutReview: { policy: LAYOUT_POLICY, internalGaps, sourceGapRatios: layout.sourceGapRatios, smallCaps, characterOverprints, duplicates: layout.duplicates, invisible, visibilityChecked: Boolean(rendered), pngHash: rendered?.pngHash }, lines: ordered, paragraphs, text: paragraphs.map((p) => p.text).join('\n\n'), icons, unresolvedGlyphs: [...unresolved], gapStatistics: { total: gaps.length, inserted: gaps.filter((g) => g.ratio >= spaceRatio).length, maxKerningRatio: Math.max(0, ...gaps.filter((g) => g.ratio < spaceRatio).map((g) => g.ratio)) } }
}
