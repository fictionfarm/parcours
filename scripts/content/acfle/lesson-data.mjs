import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { noSymlinks } from '../books/storage.mjs'
import { digest, privateOutput, writeNewDirectory } from './check-data.mjs'
import { classifyPage, inventoryDocument, inventoryMarkdown } from './lesson-inventory.mjs'

const grammarDirectory = fileURLToPath(new URL('../../../content/mainline/', import.meta.url))
async function readInput(directory, name, inputs) {
  const path = join(directory, name)
  await noSymlinks(path)
  const raw = await readFile(path, 'utf8')
  inputs.push({ name, sha256: digest(raw) })
  return raw
}

export async function readInventory(from) {
  if (!from) throw new Error('需要 --from 原始 ac-fle 目录')
  await noSymlinks(join(from, 'data'))
  const files = (await readdir(join(from, 'data'))).filter((name) => name.endsWith('.json')).sort()
  if (!files.length) throw new Error('原始目录没有 JSON')
  const pages = [], inputs = [], urls = new Set()
  let skippedH5p = 0
  for (const name of files) {
    const page = JSON.parse(await readInput(from, `data/${name}`, inputs))
    if (typeof page.url !== 'string' || !/^https?:$/u.test(new URL(page.url).protocol) || typeof page.title !== 'string' || typeof page.text !== 'string'
      || !Array.isArray(page.h5p) || urls.has(page.url)) throw new Error('原始页面字段或 URL 无效/重复')
    urls.add(page.url)
    if (page.h5p.length) { skippedH5p++; continue }
    let html = ''
    try { html = await readInput(from, `html/${name.replace(/\.json$/u, '.html')}`, inputs) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    pages.push(classifyPage(page, html))
  }
  return inventoryDocument(pages, inputs, skippedH5p)
}

export function baselineDocument(grammars, books, inputs = []) {
  const units = [], chapters = [], appendices = [], ids = new Set()
  for (const grammar of grammars) {
    if (!/^latelier-(?:a[12]|b[12])$/u.test(grammar?.book) || !grammar.units || typeof grammar.units !== 'object') throw new Error('单元基准无效')
    for (const [number, unit] of Object.entries(grammar.units)) {
      const id = `${grammar.book}:${number}`
      if (!/^\d+$/u.test(number) || ids.has(id) || typeof unit.title !== 'string' || !Array.isArray(unit.grammar) || unit.grammar.some((s) => typeof s !== 'string')
        || !Array.isArray(unit.verbs ?? []) || (unit.verbs ?? []).some((s) => typeof s !== 'string')) throw new Error('单元编号或语法清单无效')
      ids.add(id); units.push({ id, book: grammar.book, number: Number(number), title: unit.title, grammar: unit.grammar, verbs: unit.verbs ?? [] })
    }
  }
  for (const book of books) {
    if (!['gp-intermediaire', 'vp-a2b1', 'vp-b2c1'].includes(book?.book) || !Array.isArray(book.chapters)) throw new Error('章节基准无效')
    for (const chapter of book.chapters) {
      const id = `${book.book}:${chapter.number}`
      if (ids.has(id) || !/^[a-z0-9-]+$/u.test(String(chapter.number)) || typeof chapter.title !== 'string' || !chapter.title.trim()) throw new Error('章节编号或标题无效')
      ids.add(id)
      const row = { id, book: book.book, number: chapter.number, title: chapter.title }
      if (Number.isSafeInteger(chapter.number) && chapter.number > 0) chapters.push(row)
      else appendices.push(row)
    }
  }
  const baseline = { units, chapters, appendices,
    limitation: '仅提供单元语法清单和章节标题，未提供教材讲解正文。covered 仅为主题覆盖候选。better 的清晰度/完整性比较必须由 Claude 查阅教材正文确认。附录不作为讲解章节对应。' }
  return { ...baseline, inputs, fingerprint: digest(JSON.stringify([baseline, inputs])) }
}

export async function readBaseline(toc, grammar = grammarDirectory) {
  if (!toc) throw new Error('需要 --toc 私有教材章节表目录')
  const inputs = [], grammars = [], books = []
  for (const suffix of ['', '-a2', '-b1', '-b2']) {
    const value = JSON.parse(await readInput(grammar, `units-grammar${suffix}.json`, inputs))
    if (value.book !== `latelier-${suffix.slice(1) || 'a1'}`) throw new Error('单元文件与书号不符')
    grammars.push(value)
  }
  for (const book of ['gp-intermediaire', 'vp-a2b1', 'vp-b2c1']) {
    const value = JSON.parse(await readInput(toc, `${book}.json`, inputs))
    if (value.book !== book) throw new Error('章节文件与书号不符')
    books.push(value)
  }
  return baselineDocument(grammars, books, inputs)
}

export async function inventory({ from, to }) {
  const output = await privateOutput(to, [from]), document = await readInventory(from)
  await writeNewDirectory(output, { 'inventory.json': document, 'inventory.md': inventoryMarkdown(document) })
  return { output, counts: document.counts }
}
