import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { inWord } from './glyph-learn.mjs'
import { isPrivateCodepoint } from './fonts.mjs'
import { glyphSourcePriority } from './glyph-maps.mjs'
import { reviewSamples } from './report.mjs'
import { jsonFile, safePath, digest } from './files.mjs'

export function glyphInventory(pages, details = {}) {
  const distribution = [], unresolved = new Set(), learned = new Set(), icons = new Set(), reviewed = new Set(), shapeMatched = new Set()
  for (const page of pages) {
    let inWords = 0, standalone = 0, wordAdjacent = 0
    const keys = new Set()
    const occurrences = page.glyphOccurrences ?? page.rawLines?.flatMap((l) => l.glyphs ?? []) ?? []
    for (const glyph of occurrences) {
      const detail = [glyph.key, glyph.hash, glyph.outlineHash].map((key) => details[key]).filter(Boolean).sort((a, b) => glyphSourcePriority(b.source) - glyphSourcePriority(a.source))[0]
      if (detail?.type === 'icon' && glyph.decoded === '') icons.add(glyph.key)
      else if (detail?.source === 'learned' && glyph.decoded !== glyph.character) learned.add(glyph.key)
      else if (detail?.source === 'reviewed' && glyph.decoded !== glyph.character) reviewed.add(glyph.key)
      else if (detail?.source === 'shape-match' && glyph.decoded !== glyph.character) shapeMatched.add(glyph.key)
      if (/[\uE000-\uF8FF]/u.test(glyph.decoded)) keys.add(glyph.key ?? `unfingerprinted:${glyph.font}:${glyph.codepoint}`)
    }
    // Match the review's count over joined lines, including div boundaries inside
    // a word. Fingerprint inventory above still uses the original per-font glyphs.
    for (const line of page.lines) {
      let index = 0
      for (const character of line.text) {
        if (isPrivateCodepoint(character.codePointAt(0))) {
          if (/\p{L}/u.test(line.text[index - 1] ?? '') && /\p{L}/u.test(line.text[index + 1] ?? '')) inWords++; else standalone++
          if (inWord(line.text, index)) wordAdjacent++
          if (!occurrences.length) keys.add(`unfingerprinted:${character.codePointAt(0).toString(16)}`)
        }
        index += character.length
      }
    }
    for (const key of keys) unresolved.add(key)
    if (inWords || standalone) distribution.push({ key: page.key, page: page.page, inWords, standalone, wordAdjacent, glyphs: [...keys] })
  }
  return { learned: learned.size, shapeMatched: shapeMatched.size, icons: icons.size, reviewed: reviewed.size, pending: unresolved.size, inWords: distribution.reduce((n, p) => n + p.inWords, 0), standalone: distribution.reduce((n, p) => n + p.standalone, 0), wordAdjacent: distribution.reduce((n, p) => n + p.wordAdjacent, 0), distribution }
}

export async function addGlyphReport(data, { glyphMaps, book, renderDirectory }) {
  data.glyphInventory = glyphInventory(data.samples, glyphMaps.details)
  data.glyphLearning = glyphMaps.maps.filter((map) => map.source === 'learned').map((map) => map.books?.[book]).filter(Boolean)
  if (!renderDirectory) return
  const directory = resolve(renderDirectory), manifest = await jsonFile(await safePath(directory, 'manifest.json'))
  if (manifest.book !== book) throw new Error('--render-dir 的教材编号不符')
  for (const sample of reviewSamples(data)) {
    const page = data.samples.find((p) => p.key === sample.key), entry = manifest.pages.find((p) => p.key === sample.key)
    if (!entry) { page.renderIssue = '渲染清单没有此页'; continue }
    const metadata = await jsonFile(await safePath(directory, entry.metadata)), image = await safePath(directory, entry.png)
    if (metadata.sourceHash !== page.sourceHash || digest(await readFile(image)) !== metadata.pngHash) throw new Error(`抽查图与原始页面不一致：${page.key}`)
    page.renderedImage = image
  }
}
