import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { loadImage } from '@napi-rs/canvas'
import { jsonFile, safePath, writeJson, assertSeparate, digest } from './files.mjs'
import { glyphInventory } from './glyph-report.mjs'
import { cropLine, inWord } from './glyph-learn.mjs'

/** Audit the reimported text, not the pre-learning OCR observations. */
export async function auditGlyphs({ library, renderDirectory, output, all = false }) {
  library = resolve(library); renderDirectory = resolve(renderDirectory); output = resolve(output)
  await assertSeparate(library, output); await assertSeparate(renderDirectory, output)
  const manifest = await jsonFile(await safePath(library, 'manifest.json'))
  const renders = await jsonFile(await safePath(renderDirectory, 'manifest.json'))
  if (renders.book !== manifest.id) throw new Error('渲染与内容库的教材编号不符')
  const pages = [], residuals = []
  await mkdir(output, { recursive: true })
  for (const descriptor of manifest.pages.filter((p) => all || Number.isInteger(p.page))) {
    const page = await jsonFile(await safePath(library, `text/${descriptor.key}.json`)); pages.push(page)
    const joinedIds = new Set(page.lines.filter((line) => [...line.text.matchAll(/[\uE000-\uF8FF]/gu)].some((m) => inWord(line.text, m.index))).flatMap((line) => (line.fragments ?? [line]).map((f) => f.id)))
    const rows = (page.rawLines ?? []).filter((line) => /[\uE000-\uF8FF]/u.test(line.text) && (all || joinedIds.has(line.id) || [...line.text.matchAll(/[\uE000-\uF8FF]/gu)].some((m) => inWord(line.text, m.index))))
    if (!rows.length) continue
    const entry = renders.pages.find((p) => p.order === descriptor.order)
    if (!entry) throw new Error(`缺少渲染页 ${descriptor.key}`)
    const metadata = await jsonFile(await safePath(renderDirectory, entry.metadata))
    const bytes = await readFile(await safePath(renderDirectory, entry.png))
    if (digest(bytes) !== metadata.pngHash) throw new Error(`渲染图哈希不符 ${descriptor.key}`)
    const image = await loadImage(bytes)
    for (const row of rows) {
      const rendered = metadata.lines.find((l) => l.id === row.id)
      if (!rendered) throw new Error(`缺少原始行框 ${descriptor.key}/${row.id}`)
      const crop = join(output, `${descriptor.key}-${row.id}.png`)
      await cropLine(image, rendered.bbox, crop)
      residuals.push({ page: descriptor.page, key: descriptor.key, lineId: row.id, text: row.text, crop, glyphs: row.glyphs.filter((g) => /[\uE000-\uF8FF]/u.test(g.decoded)) })
    }
  }
  const inventory = glyphInventory(pages.filter((p) => Number.isInteger(p.page))), frontInventory = glyphInventory(pages.filter((p) => !Number.isInteger(p.page))), allInventory = glyphInventory(pages)
  await writeJson(join(output, 'residuals.json'), { book: manifest.id, scope: all ? 'all-pages-all-residuals' : 'numbered-word-residuals', inventory, frontInventory, allInventory, residuals })
  await writeFile(join(output, 'report.md'), `# ${manifest.id} 字形复核\n\n编号页词中私用码（紧邻两侧均为字母）：${inventory.inWords}；字母邻接串：${inventory.wordAdjacent}；其余：${inventory.standalone}。\nfront-*：词中 ${frontInventory.inWords}；字母邻接 ${frontInventory.wordAdjacent}；其余 ${frontInventory.standalone}。\n全部逐页分布见 residuals.json。以下包含${all ? '所有' : '单词内'}残留行，不把孤立私用码自动标为图标。\n\n${residuals.map((r) => `- ${r.key} ${r.lineId}：${r.text}\n  行图：${r.crop}`).join('\n')}\n`)
  return { book: manifest.id, inWords: inventory.inWords, wordAdjacent: inventory.wordAdjacent, rows: residuals.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { library: { type: 'string' }, 'render-dir': { type: 'string' }, output: { type: 'string' }, all: { type: 'boolean' } } })
  if (!values.library || !values['render-dir'] || !values.output) throw new Error('需要 --library --render-dir --output')
  console.log(await auditGlyphs({ ...values, renderDirectory: values['render-dir'] }))
}
