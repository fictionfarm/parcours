import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { extractPage } from './layout.mjs'
import { writeJson } from './files.mjs'

// Authored, font-independent smoke page for Chromium/Vision outside the sandbox.
const root = resolve(process.argv[2] ?? 'tmp/phase2/render-fixture')
const html = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=600,height=800"><style>
body{margin:0;background:white}.t{position:absolute;left:40px;font-family:Arial,sans-serif;font-size:24px;height:28px;white-space:pre}
.a{bottom:700px}.b{bottom:650px}.c{bottom:600px}
</style></head><body><div class="t a">Le jardin ouvre à huit heures.</div><div class="t b">Une figure, une fleur, un défi.</div><div class="t c">Nous lisons ensemble.</div></body></html>`
await mkdir(join(root, 'source/OEBPS/fonts'), { recursive: true })
await writeFile(join(root, 'source/OEBPS/page1.xhtml'), html)
const descriptor = { key: '1', order: 1, page: 1, originalFile: 'page1.xhtml' }
await writeJson(join(root, 'library/text/1.json'), { ...descriptor, ...extractPage(html) })
await writeJson(join(root, 'library/manifest.json'), { id: 'latelier-b1', totalPages: 1, pages: [descriptor] })
console.log(root)
