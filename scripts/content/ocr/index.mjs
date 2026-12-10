import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify, parseArgs } from 'node:util'
import { correctOcrLine } from './corrections.mjs'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('./vision.swift', import.meta.url))
async function run(command, args, options = {}) {
  const cache = resolve(options.cacheDirectory ?? 'tmp/swift-module-cache')
  await mkdir(cache, { recursive: true })
  try {
    const result = await exec(options.swift ?? 'swift', ['-module-cache-path', cache, script, command, ...args], { maxBuffer: 32 * 1024 * 1024, timeout: options.timeout ?? 180_000 })
    return JSON.parse(result.stdout)
  } catch (error) {
    throw new Error(`本机 Vision/PDFKit ${command} 失败：${error.stderr || error.message}`, { cause: error })
  }
}

export async function pdfInfo(input, options = {}) { return run('info', ['--input', resolve(input)], options) }

/** One-based physical PDF page; bbox coordinates refer to the resulting (possibly cropped) PNG. */
export async function renderPage(input, page, output, options = {}) {
  if (!Number.isInteger(page) || page < 1) throw new Error('PDF 页序必须是正整数')
  const dpi = Number(options.dpi ?? 180), half = options.half ?? 'full'
  if (!Number.isFinite(dpi) || dpi < 36 || dpi > 600 || !['full', 'left', 'right'].includes(half)) throw new Error('无效的 dpi 或 half')
  await mkdir(dirname(resolve(output)), { recursive: true })
  return run('render', ['--input', resolve(input), '--page', String(page), '--output', resolve(output), '--dpi', String(dpi), '--half', half], options)
}

export async function recognize(input, options = {}) {
  const result = await run('recognize', ['--input', resolve(input)], options)
  result.lines = result.lines.map((line) => correctOcrLine(line))
  result.confidence = result.lines.length ? result.lines.reduce((sum, l) => sum + l.confidence, 0) / result.lines.length : null
  return result
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    input: { type: 'string' }, output: { type: 'string' }, page: { type: 'string' }, dpi: { type: 'string' }, half: { type: 'string' }, 'cache-dir': { type: 'string' },
  } })
  if (!values.input) throw new Error('缺少 --input')
  const options = { dpi: values.dpi, half: values.half, cacheDirectory: values['cache-dir'] }
  let result
  if (positionals[0] === 'render') {
    if (!values.output) throw new Error('缺少 --output PNG')
    result = await renderPage(values.input, Number(values.page), values.output, options)
  } else if (positionals[0] === 'recognize') {
    result = await recognize(values.input, options)
    if (values.output) { await mkdir(dirname(resolve(values.output)), { recursive: true }); await writeFile(values.output, JSON.stringify(result, null, 2) + '\n') }
  } else if (positionals[0] === 'info') result = await pdfInfo(values.input, options)
  else throw new Error('命令必须是 info、render 或 recognize')
  console.log(JSON.stringify(result, null, 2))
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error.message); process.exitCode = 1 })
