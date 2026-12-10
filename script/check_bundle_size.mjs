import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const assetsDir = fileURLToPath(new URL('../dist/assets/', import.meta.url))
// Parcours loads its pages from this Mac's own server, so download size is not the concern; this line only
// stops the chunks from growing further. The main chunk is about 1300 KiB (0.9.0–0.9.1).
const limit = 1536 * 1024
const oversized = readdirSync(assetsDir)
  .filter((file) => file.endsWith('.js'))
  .map((file) => ({ file, bytes: statSync(join(assetsDir, file)).size }))
  .filter(({ bytes }) => bytes > limit)

if (oversized.length > 0) {
  throw new Error(`JavaScript chunk 超过 1536 KiB：${oversized.map(({ file, bytes }) => `${file} (${Math.ceil(bytes / 1024)} KiB)`).join(', ')}`)
}

console.log('JavaScript chunks 均不超过 1536 KiB')
