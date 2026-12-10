import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { renderPdfPage } from '../textbooks/render-pages.mjs'

export async function readPdf(path, { render } = {}) {
  const packageRoot = new URL('../../', import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))
  const task = getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0,
    isEvalSupported: false, useSystemFonts: false,
    wasmUrl: fileURLToPath(new URL('wasm/', packageRoot)), standardFontDataUrl: fileURLToPath(new URL('standard_fonts/', packageRoot)) })
  try {
    const pdf = await task.promise, pages = []
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number), content = await page.getTextContent(), rows = []
      // Baselines, not PDF object order: question number / answer / score often
      // have different font boxes while sharing the same printed line.
      const fragments = content.items.filter((i) => typeof i.str === 'string' && i.str.trim()).sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])
      for (const fragment of fragments) {
        const baseline = fragment.transform[5], height = Math.abs(fragment.transform[3]) || 10
        let row = rows.find((r) => Math.abs(r.y - baseline) <= Math.min(r.height, height) * 0.4)
        if (!row) { row = { y: baseline, height, items: [] }; rows.push(row) }
        row.items.push(fragment)
      }
      const text = rows.map((r) => r.items.sort((a, b) => a.transform[4] - b.transform[4]).map((i) => i.str).join(' ').replace(/\s+/gu, ' ').trim()).join('\n')
      const hasText = (text.match(/\p{L}/gu) ?? []).length >= 30
      pages.push({ number, text, hasText })
      if (render) await renderPdfPage(page, render(number))
      page.cleanup()
    }
    return pages
  } finally { await task.destroy() }
}
