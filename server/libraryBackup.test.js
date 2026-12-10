// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLearnFolder } from './learnFolder.mjs'
import { createLearnRestore, readZipDirectory } from './learnRestore.mjs'
import { createUploadedBooks } from './uploadedBooks.mjs'

// 书库 in the learning-record backup. Everything lives in a mkdtemp folder: a fake Application Support
// (…/Parcours/learn and …/Parcours/library/books), a fake 下载, made-up books. Real ditto packs and unpacks.
const made = []
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })

const POLICY = '{"type":"quiz-policy-started","version":1,"at":"2026-11-01T08:00:00.000Z","sessionId":"quiz-policy-v1","recordCounts":{}}\n'
const ID = (n) => `book-${String(n).repeat(16)}`
function learnFolder(path, attempts) {
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'mainline.jsonl'), POLICY)
  writeFileSync(join(path, 'attempts.jsonl'), Array.from({ length: attempts }, (_, index) => `{"itemId":"a-${index}"}\n`).join(''))
}
function book(directory, n, title) {
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, `${ID(n)}.json`), JSON.stringify({ id: ID(n), kind: 'literature', title, author: '', format: 'txt', importedAt: `2026-11-2${n}T08:00:00.000Z`, textSource: 'text', paragraphs: [`Texte inventé ${n}.`] }))
  writeFileSync(join(directory, `${ID(n)}.processed.json`), JSON.stringify({ kind: 'literature', marker: title }))
}
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'parcours-library-backup-'))
  made.push(root)
  const support = join(root, 'Parcours'), directory = join(support, 'learn'), books = join(support, 'library', 'books')
  const downloads = join(root, 'Downloads'), temp = join(root, 'tmp'), overrides = join(support, 'content', 'overrides')
  mkdirSync(downloads, { recursive: true }); mkdirSync(temp)
  return { root, support, directory, books, downloads, temp, overrides }
}
let clock = 0
const exporter = (paths, libraryDirectory = paths.books) => createLearnFolder({ directory: paths.directory, libraryDirectory, exportDirectory: paths.downloads, platform: 'darwin',
  temporaryRoot: paths.temp, now: () => new Date(2026, 10, 26, 10, clock++) })
const restorer = (paths, options = {}) => createLearnRestore({ directory: paths.directory, libraryDirectory: paths.books, platform: 'darwin', temporaryRoot: paths.temp,
  now: () => new Date(2026, 10, 26, 11, 0, 0), exportBackup: () => exporter(paths).exportBackup(), ...options })
const names = async (zip) => (await readZipDirectory(zip)).map((entry) => entry.name).filter((name) => !name.endsWith('/')).sort()

describe.runIf(process.platform === 'darwin')('书库 in the learning-record backup', () => {
  it('exports the books with the records, inside the one learn folder, without 最近删除 or the model cache', async () => {
    const paths = setup()
    learnFolder(paths.directory, 2)
    book(paths.books, 1, 'Livre un')
    mkdirSync(join(paths.books, '.trash', ID(2)), { recursive: true }); writeFileSync(join(paths.books, '.trash', ID(2), 'book.json'), '{}')
    mkdirSync(join(paths.books, 'cache', ID(1)), { recursive: true }); writeFileSync(join(paths.books, 'cache', ID(1), 'k.json'), '{}')
    mkdirSync(join(paths.books, 'ocr', ID(3)), { recursive: true }); writeFileSync(join(paths.books, 'ocr', ID(3), 'source.pdf'), '%PDF')
    const { path } = await exporter(paths).exportBackup()
    expect(await names(path)).toEqual([
      `learn/.parcours-library/books/${ID(1)}.json`, `learn/.parcours-library/books/${ID(1)}.processed.json`, `learn/.parcours-library/books/ocr/${ID(3)}/source.pdf`,
      'learn/attempts.jsonl', 'learn/mainline.jsonl'])
    expect(readdirSync(paths.temp)).toEqual([]) // the staged copy is gone
    // With no book, the zip is the learn folder as before.
    const empty = setup()
    learnFolder(empty.directory, 1)
    expect(await names((await exporter(empty).exportBackup()).path)).toEqual(['learn/attempts.jsonl', 'learn/mainline.jsonl'])
  })

  it('moves every learning record and every book to a fresh archive (export on one Mac, import on another)', async () => {
    const tree = (root, skip = () => false) => {
      const files = {}
      const walk = (folder, prefix) => {
        if (!existsSync(folder)) return
        for (const name of readdirSync(folder)) {
          const path = join(folder, name), relative = prefix ? `${prefix}/${name}` : name
          if (skip(relative)) continue
          if (readdirSync(folder, { withFileTypes: true }).find((entry) => entry.name === name).isDirectory()) walk(path, relative)
          else files[relative] = readFileSync(path, 'utf8')
        }
      }
      walk(root, '')
      return files
    }
    const source = setup()
    // Invented records of several kinds, nested folders included, as the learn folder holds them.
    learnFolder(source.directory, 7)
    for (const [file, text] of [
      ['exams.jsonl', '{"type":"started"}\n'], ['examples.jsonl', '{"type":"seen"}\n'], ['textbook.jsonl', '{"type":"read"}\n'],
      ['tasks-viewed.json', '["a1"]'], ['edito-transcripts.json', '{"tracks":{}}'],
      ['listening-transcripts/abc.json', '{"text":"Texte inventé."}'], ['private-bank/material-questions/groups/g1.json', '{"questions":[]}'],
    ]) { mkdirSync(join(source.directory, file, '..'), { recursive: true }); writeFileSync(join(source.directory, file), text) }
    book(source.books, 1, 'Livre un')
    book(source.books, 2, 'Livre deux')
    writeFileSync(join(source.books, `${ID(2)}.status.json`), '{"state":"done"}')
    mkdirSync(join(source.books, 'ocr', ID(4)), { recursive: true }); writeFileSync(join(source.books, 'ocr', ID(4), 'source.pdf'), '%PDF-placeholder')
    // Not carried: 最近删除 and the rebuilt-on-demand model cache.
    mkdirSync(join(source.books, '.trash', ID(3)), { recursive: true }); writeFileSync(join(source.books, '.trash', ID(3), 'book.json'), '{}')
    mkdirSync(join(source.books, 'cache', ID(1)), { recursive: true }); writeFileSync(join(source.books, 'cache', ID(1), 'k.json'), '{}')
    const { path } = await exporter(source).exportBackup()

    const fresh = setup() // a new Mac: no learn folder, no 书库 yet
    const restore = restorer(fresh)
    const preview = await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'Parcours 学习记录 2026-12-04 0900.zip' })
    expect(preview.current).toBeNull()
    expect(preview.counts).toMatchObject({ attempts: 7, books: 2 })
    const result = await restore.confirm(preview.id)
    expect(result).toMatchObject({ safetyBackup: null, previous: null })
    expect(tree(fresh.directory)).toEqual(tree(source.directory))
    expect(tree(fresh.books)).toEqual(tree(source.books, (relative) => relative === '.trash' || relative === 'cache'))
    expect((await createUploadedBooks({ directory: fresh.books, ocr: false }).list()).map((entry) => entry.title).sort()).toEqual(['Livre deux', 'Livre un'])
  })

  it('restores the books too: the current ones move to books.before-restore-<time>, the safety backup holds them', async () => {
    const source = setup()
    learnFolder(source.directory, 5)
    book(source.books, 1, 'Livre sauvegardé')
    const { path } = await exporter(source).exportBackup()

    const paths = setup()
    learnFolder(paths.directory, 2)
    book(paths.books, 2, 'Livre actuel')
    mkdirSync(join(paths.books, '.trash', ID(3)), { recursive: true }); writeFileSync(join(paths.books, '.trash', ID(3), 'book.json'), '{}')
    const restore = restorer(paths)
    const preview = await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'Parcours 学习记录 2026-11-20 0930.zip' })
    expect(preview.counts).toMatchObject({ attempts: 5, books: 1 })
    expect(preview.current).toMatchObject({ attempts: 2, books: 1 })
    const result = await restore.confirm(preview.id)
    expect(result.library).toEqual({ restored: true, books: 1, previous: 'books.before-restore-20261126-110000' })
    // The learn folder is back as it was exported, without the carried library.
    expect(readdirSync(paths.directory).sort()).toEqual(['attempts.jsonl', 'mainline.jsonl'])
    const library = createUploadedBooks({ directory: paths.books, ocr: false })
    expect((await library.list()).map((entry) => entry.title)).toEqual(['Livre sauvegardé'])
    expect(JSON.parse(readFileSync(join(paths.books, `${ID(1)}.processed.json`), 'utf8')).marker).toBe('Livre sauvegardé')
    // The replaced books stay beside, 最近删除 included; the safety backup carries them too.
    const kept = join(paths.support, 'library', 'books.before-restore-20261126-110000')
    expect(readdirSync(kept).sort()).toEqual(['.trash', `${ID(2)}.json`, `${ID(2)}.processed.json`])
    expect(await names(result.safetyBackup.path)).toContain(`learn/.parcours-library/books/${ID(2)}.json`)
  })

  it('carries OCR 校对 (content/overrides) in the backup and puts it back; an older backup leaves it alone', async () => {
    const OVERRIDE = '{"key":"literature:conte","original":"Iîe","text":"Île","accuracy":"ocr-verified"}\n'
    const source = setup()
    learnFolder(source.directory, 5)
    mkdirSync(source.overrides, { recursive: true }); writeFileSync(join(source.overrides, 'overrides.jsonl'), OVERRIDE)
    const withOverrides = createLearnFolder({ directory: source.directory, libraryDirectory: source.books, overridesDirectory: source.overrides, exportDirectory: source.downloads, platform: 'darwin', temporaryRoot: source.temp, now: () => new Date(2026, 10, 26, 9, 0) })
    const { path } = await withOverrides.exportBackup()
    expect(await names(path)).toContain('learn/.parcours-content-overrides/overrides.jsonl')
    expect(readdirSync(source.overrides)).toEqual(['overrides.jsonl']) // copied, never moved

    const paths = setup()
    learnFolder(paths.directory, 2)
    mkdirSync(paths.overrides, { recursive: true }); writeFileSync(join(paths.overrides, 'overrides.jsonl'), '{"text":"current"}\n')
    const restore = restorer(paths, { overridesDirectory: paths.overrides })
    const result = await restore.confirm((await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })).id)
    expect(result.overrides).toEqual({ restored: true, previous: 'overrides.before-restore-20261126-110000' })
    expect(readFileSync(join(paths.overrides, 'overrides.jsonl'), 'utf8')).toBe(OVERRIDE)
    expect(readFileSync(join(paths.support, 'content', result.overrides.previous, 'overrides.jsonl'), 'utf8')).toBe('{"text":"current"}\n')
    expect(readdirSync(paths.directory).sort()).toEqual(['attempts.jsonl', 'mainline.jsonl'])

    const older = setup()
    learnFolder(older.directory, 4)
    const { path: oldZip } = await exporter(older, undefined).exportBackup()
    const kept = setup()
    learnFolder(kept.directory, 1)
    mkdirSync(kept.overrides, { recursive: true }); writeFileSync(join(kept.overrides, 'overrides.jsonl'), OVERRIDE)
    const plain = restorer(kept, { overridesDirectory: kept.overrides })
    const done = await plain.confirm((await plain.prepare(Readable.from([readFileSync(oldZip)]), { fileName: 'b.zip' })).id)
    expect(done.overrides).toBeNull()
    expect(readdirSync(join(kept.support, 'content'))).toEqual(['overrides'])
    expect(readFileSync(join(kept.overrides, 'overrides.jsonl'), 'utf8')).toBe(OVERRIDE)
  })

  it('restores an older backup without books and leaves 书库 as it is', async () => {
    const source = setup()
    learnFolder(source.directory, 4)
    const { path } = await exporter(source, undefined).exportBackup()
    const paths = setup()
    learnFolder(paths.directory, 1)
    book(paths.books, 2, 'Livre actuel')
    const restore = restorer(paths)
    const preview = await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })
    expect(preview.counts.books).toBeUndefined()
    expect(preview.current.books).toBeUndefined()
    const result = await restore.confirm(preview.id)
    expect(result.library).toBeNull()
    expect(readdirSync(paths.books).sort()).toEqual([`${ID(2)}.json`, `${ID(2)}.processed.json`])
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(4)
  })

  it('puts the records and the books back when the books cannot take their place', async () => {
    const source = setup()
    learnFolder(source.directory, 5)
    book(source.books, 1, 'Livre sauvegardé')
    const { path } = await exporter(source).exportBackup()
    const paths = setup()
    learnFolder(paths.directory, 2)
    book(paths.books, 2, 'Livre actuel')
    const fs = { rename: vi.fn(async (from, to) => { if (to === paths.books && from.includes('.restore-')) throw new Error('disk'); return rename(from, to) }) }
    const restore = restorer(paths, { fs })
    const preview = await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })
    await expect(restore.confirm(preview.id)).rejects.toMatchObject({ message: '书库没有放进去，已换回原来的学习记录和书库。' })
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
    expect(readdirSync(paths.books).sort()).toEqual([`${ID(2)}.json`, `${ID(2)}.processed.json`])
    expect(readdirSync(join(paths.support, 'library'))).toEqual(['books'])
    expect(readdirSync(paths.support).filter((name) => name.startsWith('learn'))).toEqual(['learn'])
    expect(readdirSync(paths.support).filter((name) => name.startsWith('.learn.restore-'))).toEqual([])
  })

  it('moves the books across disks (EXDEV) by copying, and undoes everything when that copy fails', async () => {
    const source = setup()
    learnFolder(source.directory, 5)
    book(source.books, 1, 'Livre sauvegardé')
    const { path } = await exporter(source).exportBackup()
    const exdev = () => Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' })
    const otherDisk = (paths) => async (from, to) => { if (to === paths.books && from.includes('.restore-')) throw exdev(); return rename(from, to) }

    const paths = setup()
    learnFolder(paths.directory, 2)
    book(paths.books, 2, 'Livre actuel')
    const restore = restorer(paths, { fs: { rename: otherDisk(paths) } })
    const result = await restore.confirm((await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })).id)
    expect(result.library).toMatchObject({ restored: true, books: 1 })
    expect((await createUploadedBooks({ directory: paths.books, ocr: false }).list()).map((entry) => entry.title)).toEqual(['Livre sauvegardé'])
    expect(readdirSync(paths.support).filter((name) => name.startsWith('.learn.restore-'))).toEqual([])

    const failing = setup()
    learnFolder(failing.directory, 2)
    book(failing.books, 2, 'Livre actuel')
    const cp = vi.fn(async (_from, to) => { mkdirSync(to, { recursive: true }); writeFileSync(join(to, 'half.json'), '{'); throw new Error('disk full') })
    const undo = restorer(failing, { fs: { rename: otherDisk(failing), cp } })
    await expect(undo.confirm((await undo.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })).id)).rejects.toMatchObject({ message: '书库没有放进去，已换回原来的学习记录和书库。' })
    expect(cp).toHaveBeenCalledOnce()
    expect(readFileSync(join(failing.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
    expect(readdirSync(failing.books).sort()).toEqual([`${ID(2)}.json`, `${ID(2)}.processed.json`])
    expect(readdirSync(join(failing.support, 'library'))).toEqual(['books'])
  })

  it('undoes every folder it can when one cannot go back, and names each original left beside', async () => {
    const source = setup()
    learnFolder(source.directory, 5)
    book(source.books, 1, 'Livre sauvegardé')
    const { path } = await exporter(source).exportBackup()
    const paths = setup()
    learnFolder(paths.directory, 2)
    book(paths.books, 2, 'Livre actuel')
    const stuck = (from, to) => (to === paths.books) || (to === paths.directory && from.includes('.before-restore-'))
    const restore = restorer(paths, { fs: { rename: async (from, to) => { if (stuck(from, to)) throw new Error('EIO'); return rename(from, to) } } })
    const preview = await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })
    const error = await restore.confirm(preview.id).catch((reason) => reason)
    expect(error.message).toContain('原书库还在 books.before-restore-20261126-110000')
    expect(error.message).toContain('原学习记录还在 learn.before-restore-20261126-110000')
    expect(readdirSync(join(paths.support, 'learn.before-restore-20261126-110000'))).toContain('attempts.jsonl')
    expect(readdirSync(join(paths.support, 'library', 'books.before-restore-20261126-110000'))).toContain(`${ID(2)}.json`)
  })

  it('fails the cross-disk move when the source cannot be removed, and puts everything back', async () => {
    const source = setup()
    learnFolder(source.directory, 5)
    book(source.books, 1, 'Livre sauvegardé')
    const { path } = await exporter(source).exportBackup()
    const paths = setup()
    learnFolder(paths.directory, 2)
    book(paths.books, 2, 'Livre actuel')
    const exdev = Object.assign(new Error('cross-device'), { code: 'EXDEV' })
    const restore = restorer(paths, { fs: { rename: async (from, to) => { if (to === paths.books && from.includes('.restore-')) throw exdev; return rename(from, to) },
      rm: async () => { throw new Error('EPERM') } } })
    const preview = await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })
    await expect(restore.confirm(preview.id)).rejects.toMatchObject({ message: '书库没有放进去，已换回原来的学习记录和书库。' })
    expect(readdirSync(paths.books).sort()).toEqual([`${ID(2)}.json`, `${ID(2)}.processed.json`])
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
  })

  it('leaves OCR 校对 reached through a link alone, and takes a folder named with a trailing slash', async () => {
    const source = setup()
    learnFolder(source.directory, 3)
    mkdirSync(source.overrides, { recursive: true }); writeFileSync(join(source.overrides, 'overrides.jsonl'), '{"text":"backup"}\n')
    const { path } = await createLearnFolder({ directory: source.directory, overridesDirectory: source.overrides, exportDirectory: source.downloads, platform: 'darwin', temporaryRoot: source.temp, now: () => new Date(2026, 10, 26, 9, 0) }).exportBackup()

    const linked = setup()
    learnFolder(linked.directory, 1)
    const real = join(linked.root, 'real-content')
    mkdirSync(join(real, 'overrides'), { recursive: true }); writeFileSync(join(real, 'overrides', 'overrides.jsonl'), '{"text":"real"}\n')
    symlinkSync(real, join(linked.support, 'content'))
    const viaLink = restorer(linked, { overridesDirectory: linked.overrides })
    const result = await viaLink.confirm((await viaLink.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })).id)
    expect(result.overrides).toBeNull()
    expect(readFileSync(join(real, 'overrides', 'overrides.jsonl'), 'utf8')).toBe('{"text":"real"}\n')

    const slash = setup()
    learnFolder(slash.directory, 1)
    const withSlash = restorer(slash, { overridesDirectory: `${slash.overrides}/` })
    const done = await withSlash.confirm((await withSlash.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })).id)
    expect(done.overrides).toEqual({ restored: true, previous: null })
    expect(readFileSync(join(slash.overrides, 'overrides.jsonl'), 'utf8')).toBe('{"text":"backup"}\n')
  })

  it('leaves a linked library alone (an older trial profile): only the records are restored', async () => {
    const source = setup()
    learnFolder(source.directory, 5)
    book(source.books, 1, 'Livre sauvegardé')
    const { path } = await exporter(source).exportBackup()
    const paths = setup()
    learnFolder(paths.directory, 2)
    const real = join(paths.root, 'real-library')
    book(join(real, 'books'), 2, 'Livre réel')
    symlinkSync(real, join(paths.support, 'library'))
    const restore = restorer(paths)
    const preview = await restore.prepare(Readable.from([readFileSync(path)]), { fileName: 'b.zip' })
    expect(preview.counts.books).toBeUndefined()
    const result = await restore.confirm(preview.id)
    expect(result.library).toBeNull()
    expect(readdirSync(join(real, 'books')).sort()).toEqual([`${ID(2)}.json`, `${ID(2)}.processed.json`])
    expect(existsSync(join(real, 'books.before-restore-20261126-110000'))).toBe(false)
    expect(readdirSync(paths.directory).sort()).toEqual(['attempts.jsonl', 'mainline.jsonl'])
  })
})
