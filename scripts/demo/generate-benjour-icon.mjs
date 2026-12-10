// Preview asset only. Preserve the supplied drawing; scale and place it on a light tile.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvas, loadImage } from '@napi-rs/canvas'

const sourcePath = fileURLToPath(new URL('../../tmp/v6-home/benjour-source.webp', import.meta.url))
const outputPath = fileURLToPath(new URL('./assets/benjour-icon.png', import.meta.url))
const source = await loadImage(sourcePath)
const original = createCanvas(source.width, source.height)
const originalContext = original.getContext('2d')
originalContext.drawImage(source, 0, 0)
const { data } = originalContext.getImageData(0, 0, source.width, source.height)
let left = source.width, top = source.height, right = -1, bottom = -1
// Low-alpha WebP edge noise must not shift visual centering. This measures placement
// only: the entire original image is drawn below, with no recoloring or pixel removal.
for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
  if (data[(y * source.width + x) * 4 + 3] < 16) continue
  left = Math.min(left, x); top = Math.min(top, y)
  right = Math.max(right, x); bottom = Math.max(bottom, y)
}
if (right < left || bottom < top) throw new Error('The supplied image has no visible artwork.')

const size = 1024, inset = 96, tile = size - inset * 2, radius = 188
const canvas = createCanvas(size, size), context = canvas.getContext('2d')
const tilePath = () => { context.beginPath(); context.roundRect(inset, inset, tile, tile, radius) }
context.save()
context.shadowColor = 'rgba(48, 38, 30, 0.14)'
context.shadowBlur = 24
context.shadowOffsetY = 8
context.fillStyle = '#ffffff'
tilePath(); context.fill()
context.restore()

const surface = context.createLinearGradient(0, inset, 0, size - inset)
surface.addColorStop(0, '#ffffff')
surface.addColorStop(1, '#f7f5f0')
context.fillStyle = surface
tilePath(); context.fill()
context.strokeStyle = 'rgba(48, 38, 30, 0.06)'
context.lineWidth = 1.5
tilePath(); context.stroke()

const width = right - left + 1, height = bottom - top + 1
const scale = Math.min(688 / width, 688 / height)
context.imageSmoothingEnabled = true
context.imageSmoothingQuality = 'high'
context.drawImage(source, (size - width * scale) / 2 - left * scale,
  (size - height * scale) / 2 - top * scale, source.width * scale, source.height * scale)
await mkdir(dirname(outputPath), { recursive: true })
await writeFile(outputPath, canvas.toBuffer('image/png'))
console.log(`Generated ${outputPath} (${size}×${size})`)
