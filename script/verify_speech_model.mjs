import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const directory = resolve(process.argv[2] ?? 'models/tts/qwen3-tts-1.7b-fr')
const manifest = JSON.parse(await readFile(join(directory, 'parcours-voice.json'), 'utf8'))
for (const asset of manifest.assets) {
  const path = join(directory, asset.path)
  if ((await stat(path)).size !== asset.bytes) throw new Error(`Speech asset size mismatch: ${asset.path}`)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  if (hash.digest('hex') !== asset.sha256) throw new Error(`Speech asset checksum mismatch: ${asset.path}`)
}
console.log(`Verified ${manifest.id}: ${manifest.assets.length} assets, ${manifest.modelBytes} weight bytes`)
