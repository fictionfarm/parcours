// @vitest-environment node
// Every file here is made up for the test, in a temporary folder: no Édito file is read.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createEditoGuard, EDITO_FILE_REFUSED, editoFileName } from './editoGuard.mjs'

const made = []
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'parcours-edito-guard-'))
  made.push(root)
  const library = join(root, 'Edito B2'), bundled = join(root, 'bundle', 'edito')
  for (const path of [library, bundled]) mkdirSync(path, { recursive: true })
  const guard = createEditoGuard({ editoRoots: () => [library, bundled] })
  return { root, library, bundled, guard }
}

describe('file name', () => {
  it('reads « edito » in a file name without accents, in any case', () => {
    for (const name of ['Édito B2 Livre.pdf', 'EDITO.epub', 'mon-édito.txt']) expect(editoFileName(name)).toBe(true)
    for (const name of ['revue.pdf', 'ed ito.pdf', '', 'Éditorial du mois.pdf', 'editor-notes.epub']) expect(editoFileName(name)).toBe(false)
    expect(editoFileName('EditoB2_cahier.pdf')).toBe(true)
  })
})

describe('file check', () => {
  it('refuses a file named Édito, and a file with the same bytes as one in either Édito folder', async () => {
    const { guard, library, bundled } = setup()
    const fakeBook = Buffer.from('%PDF-1.4 fausse page de livre inventée pour le test\n')
    const fakeWorkbook = Buffer.from('%PDF-1.4 un autre faux cahier, plus long que le premier\n')
    mkdirSync(join(library, '练习册音频'))
    writeFileSync(join(library, '学生用书.pdf'), fakeBook)
    writeFileSync(join(bundled, 'nested.pdf'), fakeWorkbook)
    await expect(guard.checkFile('Édito B2 (copie).pdf', Buffer.from('rien'))).rejects.toMatchObject({ statusCode: 400, message: EDITO_FILE_REFUSED })
    expect(EDITO_FILE_REFUSED).toContain('Édito 有自己的入口')
    await expect(guard.checkFile('revue.pdf', Buffer.from(fakeBook))).rejects.toMatchObject({ message: EDITO_FILE_REFUSED })
    await expect(guard.checkFile('cahier.pdf', Buffer.from(fakeWorkbook))).rejects.toMatchObject({ message: EDITO_FILE_REFUSED })
    // Same size, other bytes: let through.
    const other = Buffer.from(fakeBook); other[other.length - 2] = 0x21
    await expect(guard.checkFile('revue.pdf', other)).resolves.toBeUndefined()
  })

  it('checks a stored book by its name, title and recorded sha256', async () => {
    const { guard, library } = setup()
    const bytes = Buffer.from('fausse revue inventée\n')
    writeFileSync(join(library, 'a.pdf'), bytes)
    const { createHash } = await import('node:crypto')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    await expect(guard.checkBook({ title: 'Cours', source: { fileName: 'x.pdf', sha256, bytes: bytes.length } })).rejects.toMatchObject({ code: 'edito' })
    await expect(guard.checkBook({ title: 'Édito B2 · Unité 3' })).rejects.toMatchObject({ code: 'edito' })
    await expect(guard.checkBook({ title: 'Cours', source: { fileName: 'EDITO.pdf' } })).rejects.toMatchObject({ code: 'edito' })
    await expect(guard.checkBook({ title: 'Cours', source: { fileName: 'x.pdf', sha256: 'f'.repeat(64), bytes: bytes.length } })).resolves.toBeUndefined()
  })
})
