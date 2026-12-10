// All text and drawings below are authored test data. The 3-second WebM fixture
// is a generated ffmpeg testsrc2 signal, not textbook content or recorded speech.
import { createCanvas } from '@napi-rs/canvas'
import { mkdir, writeFile, readFile, readdir, copyFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { parseArgs } from 'node:util'
import { noSymlinks } from '../content/textbooks/files.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const fixtureSentence = 'Camille regarde le jardin. La fenêtre est ouverte.'
/** How wide a line of the fixture pages is drawn (20px Georgia): its box in the text layer is that wide, so the layer lies on the printed words. */
export function drawnWidth(text) {
  const ctx = createCanvas(1, 1).getContext('2d')
  ctx.font = '20px Georgia'
  return Math.ceil(ctx.measureText(text).width)
}
async function put(root, path, value) {
  const output = join(root, path); await mkdir(dirname(output), { recursive: true })
  await writeFile(output, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value))
}
function wave() {
  const rate = 8_000, samples = rate * 30, data = Buffer.alloc(44 + samples * 2)
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / rate) * 1200), 44 + i * 2)
  return data
}
export async function createFixture(destination) {
  const root = resolve(destination)
  if (![join(repo, 'tmp') + sep, resolve(tmpdir()) + sep, '/private/tmp/', '/tmp/'].some((prefix) => root.startsWith(prefix))) throw new Error('夹具只能写临时目录')
  await noSymlinks(root, { missing: true })
  let entries = []
  try { entries = await readdir(root) } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (entries.length && (await readFile(join(root, '.parcours-phase3-fixture'), 'utf8').catch(() => '')) !== 'authored-only\n') throw new Error('目标不是阶段 3 自编夹具目录，拒绝写入')
  await put(root, '.parcours-phase3-fixture', 'authored-only\n')
  const canvas = createCanvas(600, 800), ctx = canvas.getContext('2d')
  const image = createCanvas(180, 120), pen = image.getContext('2d')
  pen.fillStyle = '#fbfbf9'; pen.fillRect(0, 0, 180, 120); pen.strokeStyle = '#17181a'; pen.lineWidth = 3; pen.strokeRect(20, 20, 140, 80); pen.beginPath(); pen.moveTo(90, 20); pen.lineTo(90, 100); pen.stroke()
  const drawing = image.toBuffer('image/png')
  for (const [id, format, title] of [['latelier-b1', 'epub', 'Livre inventé B1'], ['latelier-b2', 'epub', 'Livre inventé B2'], ['latelier-a1', 'scan', 'Livre inventé A1'], ['latelier-b1-cahier', 'audio', 'Cahier inventé B1']]) {
    const book = `textbooks/${id}`, sourceRef = { kind: 'textbook', id, label: title }
    const pages = format === 'audio' ? [] : [2, 3, 4].map((page, index) => ({ key: String(page), page, order: index + 1, width: 600, height: 800, sourceRef: { ...sourceRef, unit: '1', page } }))
    const loc = (n, bbox) => [{ page: n, ...(format === 'epub' ? { bbox } : {}) }]
    const media = [{ id: 'audio-1', kind: 'audio', file: 'invented.wav', piste: 1, unit: '1', locations: format === 'audio' ? [] : loc(2, { x: 450, y: 200, width: 60, height: 60 }) },
      ...(format === 'audio' ? [] : [
        { id: 'video-1', kind: 'video', file: 'invented.webm', piste: 1, unit: '1', subtitle: 'invented.vtt', locations: format === 'scan' ? [] : loc(2, { x: 450, y: 300, width: 60, height: 60 }) },
        { id: 'audio-2', kind: 'audio', file: 'invented.wav', piste: 2, unit: '1', locations: [{ page: 3 }] },
        { id: 'audio-3', kind: 'audio', file: 'invented.wav', piste: 3, unit: '1', locations: [] },
        { id: 'audio-42', kind: 'audio', file: 'invented.wav', piste: 42, unit: null, locations: [{ page: null, bbox: { x: 50, y: 50, width: 60, height: 60 } }] },
        { id: 'audio-43', kind: 'audio', file: 'invented.wav', piste: 43, unit: '2', locations: [] },
      ])]
    await put(root, `${book}/manifest.json`, { schemaVersion: 1, id, title: `${title} · Édition numérique interactive de test`, format, pageCount: pages.length, sourceRef, pages, units: format === 'audio' ? [] : [{ unit: '1', title: 'Le jardin inventé', startPage: 2, endPage: 4, sections: [{ title: 'Une fenêtre', startPage: 3, endPage: 4 }, { title: 'La fabrique', startPage: 2, endPage: 2 }] }], sections: format === 'audio' ? [] : [{ title: 'Sommaire', startPage: 4, endPage: 4 }], media })
    await put(root, `${book}/transcripts.json`, [])
    await put(root, `${book}/media/invented.wav`, wave())
    await copyFile(join(repo, 'tests/fixtures/textbook-invented-video.webm'), join(root, book, 'media/invented.webm'))
    await put(root, `${book}/media/invented.vtt`, 'WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nUne fenêtre inventée.\n')
    await put(root, `${book}/assets/window.png`, drawing)
    for (const page of pages) {
      const lines = [{ id: 'line-1', text: fixtureSentence, bbox: { x: 40, y: 80, width: drawnWidth(fixtureSentence), height: 20 }, accuracy: format === 'epub' ? 'joined' : 'ocr' },
        { id: 'line-2', text: 'Un autre paragraphe commence ici.', bbox: { x: 40, y: 130, width: drawnWidth('Un autre paragraphe commence ici.'), height: 20 }, accuracy: format === 'epub' ? 'joined' : 'ocr' }]
      const images = format === 'epub' ? [{ src: `/api/textbooks/${id}/assets/window.png`, bbox: { x: 40, y: 200, width: 180, height: 120 } }] : []
      await put(root, `${book}/text/${page.key}.json`, { ...page, lines, paragraphs: lines.map((l) => ({ text: l.text, lineIds: [l.id] })), images })
      if (format === 'epub') {
        await put(root, `${book}/pages/${page.key}.html`, `<!doctype html><html lang="fr"><head><title>Page ${page.page} inventée</title><meta charset="utf-8"><style>body{margin:0;width:600px;height:800px;background:#fbfbf9;color:#17181a;font:20px Georgia}p{position:absolute;left:40px;margin:0}button{position:absolute;left:450px;width:60px;height:60px}</style></head><body><p style="top:30px">Page ${page.page} · Un jardin inventé</p><p style="top:80px">${fixtureSentence}</p><p style="top:130px">Un autre paragraphe commence ici.</p><img alt="" src="/api/textbooks/${id}/assets/window.png" style="position:absolute;left:40px;top:200px;width:180px;height:120px"><button style="top:200px">Audio</button><button style="top:300px">Vidéo</button><script>parent.__publisherScriptRan=true</script></body></html>`)
      } else {
        ctx.fillStyle = '#fbfbf9'; ctx.fillRect(0, 0, 600, 800); ctx.fillStyle = '#17181a'; ctx.font = '20px Georgia'
        ctx.fillText(`Page ${page.page} · Un jardin inventé`, 40, 48)
        ctx.fillText(fixtureSentence, 40, 98); ctx.fillText('Un autre paragraphe commence ici.', 40, 148); ctx.drawImage(image, 40, 200)
        await put(root, `${book}/pages/${page.key}.png`, canvas.toBuffer('image/png'))
      }
    }
  }
  return root
}
async function main() {
  const { values } = parseArgs({ options: { to: { type: 'string' } } })
  if (!values.to) throw new Error('必须指定 --to 临时内容库目录')
  console.log(await createFixture(values.to))
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error.stack); process.exitCode = 1 })
