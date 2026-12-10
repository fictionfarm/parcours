// Demo only: a tiny PDF drawn from the given lines, so the Édito page can show "a book" in
// pnpm dev:demo without any real textbook. ASCII text, Helvetica, a few A4 pages.
export function placeholderPdf(title: string, pages = 3): Buffer {
  const escape = (text: string) => text.replace(/[^\x20-\x7e]/gu, '?').replace(/[\\()]/gu, (c) => `\\${c}`)
  const objects: string[] = []
  const pageIds = Array.from({ length: pages }, (_, i) => 4 + i * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  pageIds.forEach((id, i) => {
    const lines = [title, `Page ${i + 1} / ${pages}`, 'Placeholder page for the demo. No real textbook content.', 'Unite inventee : une maison pres du jardin.']
    const stream = `BT /F1 20 Tf 72 760 Td (${escape(lines[0])}) Tj 0 -32 Td /F1 12 Tf (${escape(lines[1])}) Tj 0 -24 Td (${escape(lines[2])}) Tj 0 -18 Td (${escape(lines[3])}) Tj ET`
    objects[id] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`
    objects[id + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = body.length
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xref = body.length
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}
