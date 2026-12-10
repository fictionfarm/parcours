import { sectionHeading, normalize } from './parse.mjs'
import { digest, writeJson } from '../textbooks/files.mjs'
import { join } from 'node:path'

// A partially scanned section is not sufficient evidence for an AI request.
export function pageText(pages) {
  if (!pages.length || pages.some((p) => p.hasText === false || !p.text?.trim())) return null
  return pages.map((p) => p.text.trim()).join('\n\n')
}
// Keep the text layer verbatim, except for splitting at a section boundary on a
// shared physical page. Unlike the answer parser, do not strip lines or flatten tables.
export function productionTextSections(pages, rubric = false) {
  const result = { co: [], ce: [], pe: [], po: [] }
  let current
  for (const page of pages) {
    const lines = page.text.split('\n')
    const headings = lines.flatMap((line, index) => {
      const code = sectionHeading(line) ?? (rubric ? /production\s+ecrite/u.test(normalize(line)) ? 'pe' : /production\s+orale/u.test(normalize(line)) ? 'po' : undefined : undefined)
      return code ? [{ code, index }] : []
    })
    const kinds = new Set(headings.map((h) => h.code))
    if (kinds.size > 1 && (kinds.size > 2 || headings.length === lines.filter((l) => l.trim()).length || /nature des epreuves|note (?:sur|totale)|seuil de reussite/u.test(normalize(page.text)))) { current = undefined; continue }
    let start = 0
    const add = (end) => { if (current && end > start) result[current].push({ ...page, text: lines.slice(start, end).join('\n') }) }
    for (const heading of headings) if (heading.code !== current) { add(heading.index); start = heading.index; current = heading.code }
    add(lines.length)
  }
  return result
}
export function rubricSections(documents) {
  const result = { pe: [], po: [] }
  for (const document of documents) {
    const scoped = productionTextSections(document.pages, true)
    for (const code of ['pe', 'po']) {
      if (scoped[code].length) result[code].push(...scoped[code])
      else if (new RegExp(`(?:-|_)${code}(?:-|_|\\.)`, 'iu').test(document.name)) result[code].push(...document.pages)
    }
  }
  return result
}
export function manifestFingerprint(manifest) {
  return digest(JSON.stringify({ files: manifest.files.map((f) => [f.name, f.sha256]), sections: manifest.sections }))
}
export async function borrowRubrics(manifests, to) {
  const materials = manifests.filter((m) => m.category === 'materials').sort((a, b) => a.id.localeCompare(b.id, 'en'))
  for (const manifest of manifests) {
    if (manifest.category !== 'paper') continue
    for (const code of ['pe', 'po']) {
      const section = manifest.sections[code]
      const donor = materials.find((m) => m.level === manifest.level && m.audience === manifest.audience && m.sections[code].rubricText)
        ?? materials.find((m) => m.level === manifest.level && m.audience === manifest.audience && m.sections[code].rubricPages.length)
      // An own answer key that only says « voir grille d'évaluation » keeps its text and gains the
      // level's grid after it; otherwise the model invents criteria from the prompt (claude 10-31).
      if (section.rubricText && /voir\s+(?:la\s+)?grille/iu.test(section.rubricText) && donor?.sections[code].rubricText && section.rubricSupplement !== donor.id) {
        section.rubricText = `${section.rubricText}\n\n${donor.sections[code].rubricText}`
        section.rubricSupplement = donor.id
        section.rubricPages = [...section.rubricPages, ...donor.sections[code].rubricPages.map((page) => ({ ...page, examId: donor.id }))]
      }
      // A present but scanned own rubric stays null; do not replace it with another edition.
      if (section.rubricPages.length || !donor) continue
      section.rubricText = donor.sections[code].rubricText
      section.rubricSource = donor.id
      section.rubricPages = donor.sections[code].rubricPages.map((page) => ({ ...page, examId: donor.id }))
    }
    manifest.fingerprint = manifestFingerprint(manifest)
    await writeJson(join(to, 'exams', manifest.id, 'manifest.json'), manifest)
  }
}
