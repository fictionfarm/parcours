import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { recognize } from '../ocr/index.mjs'
import { assertSeparate, safePath, jsonFile, writeJson, digest } from './files.mjs'

export async function recognizePages({ input, output, ocr = recognize, progress = console.error }) {
  input = resolve(input); output = resolve(output)
  await assertSeparate(input, output)
  const manifest = await jsonFile(await safePath(input, 'manifest.json')), pages = []
  for (const entry of manifest.pages) {
    const image = await safePath(input, entry.png), pngHash = digest(await readFile(image))
    if (pngHash !== entry.pngHash) throw new Error(`渲染图已变化：${entry.png}`)
    const file = `${entry.key}.json`
    let result
    try { result = await jsonFile(join(output, file)) } catch (error) { if (error.code !== 'ENOENT') throw error }
    if (result?.pngHash !== pngHash || result?.recognizerVersion !== 1) {
      result = { ...await ocr(image), pngHash, recognizerVersion: 1 }
      await writeJson(join(output, file), result)
    }
    pages.push({ ...entry, ocr: file }); progress(`识别 ${manifest.book} ${entry.key}`)
  }
  await writeJson(join(output, 'manifest.json'), { schemaVersion: 1, book: manifest.book, renderDirectory: input, pages })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { input: { type: 'string' }, output: { type: 'string' } } })
  if (!values.input || !values.output) throw new Error('需要 --input 渲染目录 --output OCR目录')
  await recognizePages(values).catch((error) => { console.error(error); process.exitCode = 1 })
}
