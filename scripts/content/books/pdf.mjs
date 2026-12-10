import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'

// Existing dependency; no native recognition or network request is used here.
export async function openPdf(path) {
  const packageRoot = new URL('../../', import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))
  const task = getDocument({ data: new Uint8Array(await readFile(path)),
    wasmUrl: fileURLToPath(new URL('wasm/', packageRoot)),
    standardFontDataUrl: fileURLToPath(new URL('standard_fonts/', packageRoot)), verbosity: 0 })
  try {
    const pdf = await task.promise
    return { count: pdf.numPages, close: () => task.destroy(), async text(pdfPage, { width, height }) {
      const page = await pdf.getPage(pdfPage)
      try {
        const base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: width / base.width })
        const content = await page.getTextContent()
        const fragments = content.items.filter((i) => typeof i.str === 'string' && i.str.trim()).map((item) => {
          const t = Util.transform(viewport.transform, item.transform), h = Math.hypot(t[2], t[3])
          return { text: item.str, bbox: { x: t[4], y: t[5] - h, width: item.width * viewport.scale, height: h }, confidence: null, accuracy: 'original', font: item.fontName }
        })
        // Join only adjacent fragments on the same baseline; keep column gaps.
        fragments.sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x)
        const lines = []
        for (const fragment of fragments) {
          const box = fragment.bbox
          const prior = lines.findLast((l) => Math.abs(l.bbox.y - box.y) < Math.min(l.bbox.height, box.height) * 0.3 && box.x >= l.bbox.x + l.bbox.width - 1 && box.x - l.bbox.x - l.bbox.width < box.height * 0.8)
          if (!prior) lines.push({ ...fragment, fragments: [fragment] })
          else { const gap = box.x - prior.bbox.x - prior.bbox.width; prior.text += (gap > box.height * 0.15 ? ' ' : '') + fragment.text; prior.bbox.width = box.x + box.width - prior.bbox.x; prior.fragments.push(fragment) }
        }
        return { width, height, coordinateSystem: 'top-left-pixels', accuracy: 'original', confidence: null, lines }
      } finally { page.cleanup() }
    } }
  } catch (error) { await task.destroy(); throw error }
}
