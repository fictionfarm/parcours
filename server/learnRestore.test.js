import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupTimeFromName, checkZipEntries, createLearnRestore, examCount, MAX_CENTRAL_DIRECTORY_BYTES, readZipDirectory, verifyZipData } from './learnRestore.mjs'

// Everything here lives in a mkdtemp folder: a fake Application Support (…/Parcours/learn) and a
// fake 下载. Real ditto is used to pack and unpack, only on those temporary paths.
// Backups are packed and unpacked by /usr/bin/ditto, which only macOS has (the app exports and restores
// only there): cases that need a real ditto run are skipped on other systems, such as Linux CI.
const itWithDitto = it.skipIf(process.platform !== 'darwin')
const made = []
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })

const POLICY = '{"type":"quiz-policy-started","version":1,"at":"2026-11-01T08:00:00.000Z","sessionId":"quiz-policy-v1","recordCounts":{}}\n'
function learnFolder(path, attempts) {
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'mainline.jsonl'), POLICY)
  writeFileSync(join(path, 'attempts.jsonl'), Array.from({ length: attempts }, (_, index) => `{"itemId":"a-${index}"}\n`).join(''))
  mkdirSync(join(path, 'listening-questions'))
  writeFileSync(join(path, 'listening-questions', 'k.json'), '{}')
}
function setup({ current = 2 } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'parcours-restore-test-'))
  made.push(root)
  const support = join(root, 'Parcours'), directory = join(support, 'learn'), downloads = join(root, 'Downloads'), temp = join(root, 'tmp')
  mkdirSync(support); mkdirSync(downloads); mkdirSync(temp)
  if (current !== null) learnFolder(directory, current)
  return { root, support, directory, downloads, temp }
}
/** A backup as « 导出一份备份 » writes it: ditto -c -k --norsrc --keepParent of a folder named learn. */
function backupZip(root, attempts = 5, prepare) {
  const source = join(root, `source-${Math.random().toString(16).slice(2)}`, 'learn')
  learnFolder(source, attempts)
  prepare?.(source)
  const zip = join(root, `Parcours 学习记录 2026-11-20 0930 ${Math.random().toString(16).slice(2)}.zip`)
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', source, zip])
  return readFileSync(zip)
}
/** A hand-made zip (stored or deflated), for entries ditto would never write. */
function craftedZip(files) {
  const locals = [], centrals = []
  let offset = 0
  for (const { name, data = '', mode = 0o100644, declared } of files) {
    const raw = Buffer.from(data), packed = deflateRawSync(raw), nameBytes = Buffer.from(name)
    // `declared`: the unpacked size both headers claim (a zip bomb lies here; the headers still agree).
    const size = declared ?? raw.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(8, 8)
    local.writeUInt32LE(0, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE((3 << 8) | 20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8); central.writeUInt16LE(8, 10)
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE((mode << 16) >>> 0, 38); central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, packed); centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + packed.length
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}
const body = (bytes) => Readable.from([bytes])
const NAME = 'Parcours 学习记录 2026-11-20 0930.zip'
function restorer(paths, options = {}) {
  const exportBackup = options.exportBackup ?? vi.fn(async () => {
    const path = join(paths.downloads, 'Parcours 学习记录 2026-11-26 1000.zip')
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', paths.directory, path])
    return { path, name: 'Parcours 学习记录 2026-11-26 1000.zip', bytes: 1 }
  })
  return { exportBackup, restore: createLearnRestore({ directory: paths.directory, exportBackup, platform: 'darwin', temporaryRoot: paths.temp, now: () => new Date(2026, 10, 26, 10, 0, 0), ...options }) }
}
const staged = (support) => readdirSync(support).filter((name) => name.startsWith('.learn.restore-'))

describe('restoring a learning-record backup', () => {
  itWithDitto('previews a real ditto backup, saves the current records first, then swaps folders and keeps the old one', async () => {
    const paths = setup({ current: 2 })
    const { restore, exportBackup } = restorer(paths)
    const preview = await restore.prepare(body(backupZip(paths.root, 5)), { fileName: NAME })
    expect(preview.counts).toMatchObject({ attempts: 5, listening: 0 })
    expect(preview.current).toMatchObject({ attempts: 2 })
    expect(new Date(preview.backupAt).getHours()).toBe(9)
    expect(preview.backupAtFrom).toBe('name')
    expect(staged(paths.support)).toHaveLength(1)
    expect(readdirSync(paths.temp)).toEqual([]) // the uploaded zip is gone once unpacked
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2) // nothing touched yet

    const result = await restore.confirm(preview.id)
    expect(exportBackup).toHaveBeenCalledOnce()
    expect(result.safetyBackup.name).toBe('Parcours 学习记录 2026-11-26 1000.zip')
    expect(existsSync(join(paths.downloads, result.safetyBackup.name))).toBe(true)
    expect(result.previous).toBe('learn.before-restore-20261126-100000')
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(5)
    expect(readFileSync(join(paths.support, result.previous, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
    expect(existsSync(join(paths.directory, 'listening-questions', 'k.json'))).toBe(true)
    expect(staged(paths.support)).toEqual([])
    await expect(restore.confirm(preview.id)).rejects.toMatchObject({ statusCode: 409 })
  })

  itWithDitto('restores into an empty install without asking for a safety copy of nothing', async () => {
    const paths = setup({ current: null })
    const { restore, exportBackup } = restorer(paths)
    const preview = await restore.prepare(body(backupZip(paths.root, 3)), { fileName: 'mine.zip' })
    expect(preview.current).toBeNull()
    expect(preview.backupAtFrom).toBe('files')
    const result = await restore.confirm(preview.id)
    expect(exportBackup).not.toHaveBeenCalled()
    expect(result).toMatchObject({ safetyBackup: null, previous: null })
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(3)
  })

  it.each([
    ['plain bytes', () => Buffer.from('not a zip at all, just some text that is long enough')],
    ['a zip without the records marker', () => craftedZip([{ name: 'learn/', mode: 0o040755 }, { name: 'learn/attempts.jsonl', data: '{}\n' }])],
    ['a zip of two folders', () => craftedZip([{ name: 'learn/mainline.jsonl', data: POLICY }, { name: 'other/x.txt', data: 'x' }])],
    ['a loose file at the top', () => craftedZip([{ name: 'learn/mainline.jsonl', data: POLICY }, { name: 'learn', data: 'x' }])],
    ['a marker file without the policy event', () => craftedZip([{ name: 'learn/mainline.jsonl', data: '{"type":"other"}\n' }])],
  ])('refuses %s with a Chinese message and leaves no staging behind', async (_label, bytes) => {
    const paths = setup()
    const { restore } = restorer(paths)
    await expect(restore.prepare(body(bytes()), { fileName: 'x.zip' })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/[一-鿿]/u) })
    expect(staged(paths.support)).toEqual([])
    expect(readdirSync(paths.temp)).toEqual([])
    expect(readdirSync(paths.support)).toEqual(['learn'])
  })

  it.each([
    ['../', [{ name: 'learn/mainline.jsonl', data: POLICY }, { name: 'learn/../escaped.txt', data: 'x' }], '不安全的路径'],
    ['an absolute path', [{ name: '/learn/mainline.jsonl', data: POLICY }], '不安全的路径'],
    ['a symbolic link', [{ name: 'learn/mainline.jsonl', data: POLICY }, { name: 'learn/link', data: '/etc/passwd', mode: 0o120777 }], '符号链接'],
  ])('refuses a zip with %s before unpacking anything', async (_label, files, message) => {
    const paths = setup()
    const run = vi.fn()
    const { restore } = restorer(paths, { run })
    await expect(restore.prepare(body(craftedZip(files)))).rejects.toThrow(message)
    expect(run).not.toHaveBeenCalled()
    expect(existsSync(join(paths.root, 'escaped.txt'))).toBe(false)
    expect(staged(paths.support)).toEqual([])
  })

  itWithDitto('refuses a real ditto backup that carries a symbolic link', async () => {
    const paths = setup()
    const { restore } = restorer(paths)
    const bytes = backupZip(paths.root, 1, (source) => symlinkSync('/etc/hosts', join(source, 'hosts')))
    expect((await (async () => { const file = join(paths.root, 'probe.zip'); writeFileSync(file, bytes); return readZipDirectory(file) })()).some((entry) => entry.type === 0o120000)).toBe(true)
    await expect(restore.prepare(body(bytes))).rejects.toThrow('符号链接')
    expect(staged(paths.support)).toEqual([])
  })

  it('refuses an upload over the size limit while it streams', async () => {
    const paths = setup()
    const { restore } = restorer(paths, { maxBytes: 1024 })
    await expect(restore.prepare(body(Buffer.alloc(4096)))).rejects.toMatchObject({ statusCode: 413 })
    await expect(restore.prepare(body(Buffer.alloc(10)), { declaredBytes: 5000 })).rejects.toMatchObject({ statusCode: 413 })
    expect(readdirSync(paths.temp)).toEqual([])
  })

  itWithDitto('stops before touching anything when the safety export fails', async () => {
    const paths = setup({ current: 2 })
    const { restore } = restorer(paths, { exportBackup: vi.fn().mockRejectedValue(new Error('disk full')) })
    const preview = await restore.prepare(body(backupZip(paths.root, 5)))
    await expect(restore.confirm(preview.id)).rejects.toThrow('当前学习记录没有先导出到「下载」，恢复已取消')
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
    expect(readdirSync(paths.support)).toEqual(['learn'])
  })

  itWithDitto('puts the original folder back when the staged one cannot take its place', async () => {
    const paths = setup({ current: 2 })
    const { rename } = await import('node:fs/promises')
    let calls = 0
    const fs = { rename: vi.fn(async (from, to) => { if (++calls === 2) throw new Error('EXDEV'); return rename(from, to) }) }
    const { restore } = restorer(paths, { fs })
    const preview = await restore.prepare(body(backupZip(paths.root, 5)))
    await expect(restore.confirm(preview.id)).rejects.toThrow('已换回原来的学习记录')
    expect(fs.rename).toHaveBeenCalledTimes(3)
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
    expect(readdirSync(paths.support)).toEqual(['learn'])
  })

  itWithDitto('names the kept folder when even the way back fails', async () => {
    const paths = setup({ current: 2 })
    const { rename } = await import('node:fs/promises')
    let calls = 0
    const fs = { rename: vi.fn(async (from, to) => { if (++calls >= 2) throw new Error('EIO'); return rename(from, to) }) }
    const { restore } = restorer(paths, { fs })
    const preview = await restore.prepare(body(backupZip(paths.root, 5)))
    await expect(restore.confirm(preview.id)).rejects.toThrow('原学习记录还在 learn.before-restore-20261126-100000')
    expect(existsSync(join(paths.support, 'learn.before-restore-20261126-100000', 'attempts.jsonl'))).toBe(true)
  })

  itWithDitto('cancelling removes the staging folder and leaves the records alone', async () => {
    const paths = setup({ current: 2 })
    const { restore } = restorer(paths)
    const preview = await restore.prepare(body(backupZip(paths.root, 5)))
    expect(staged(paths.support)).toHaveLength(1)
    expect(await restore.cancel(preview.id)).toEqual({ cancelled: true })
    expect(staged(paths.support)).toEqual([])
    await expect(restore.confirm(preview.id)).rejects.toMatchObject({ statusCode: 409 })
    expect(readdirSync(paths.support)).toEqual(['learn'])
  })

  itWithDitto('allows one restore at a time; a newer choice replaces an unconfirmed preview', async () => {
    const paths = setup({ current: 2 })
    let release
    const run = vi.fn((command, args) => new Promise((resolve, reject) => { release = () => { try { execFileSync(command, args); resolve({}) } catch (error) { reject(error) } } }))
    const { restore } = restorer(paths, { run })
    const first = restore.prepare(body(backupZip(paths.root, 5)))
    await vi.waitFor(() => expect(run).toHaveBeenCalled())
    expect(restore.busy()).toBe(true)
    await expect(restore.prepare(body(backupZip(paths.root, 1)))).rejects.toMatchObject({ statusCode: 409 })
    release()
    const preview = await first
    expect(restore.busy()).toBe(false)
    const second = restore.prepare(body(backupZip(paths.root, 7)))
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    release()
    const newer = await second
    expect(staged(paths.support)).toHaveLength(1)
    await expect(restore.confirm(preview.id)).rejects.toMatchObject({ statusCode: 409 })
    expect((await restore.confirm(newer.id)).counts.attempts).toBe(7)
  })

  it('sweeps staging folders a stopped server left behind, nothing else', async () => {
    const paths = setup()
    mkdirSync(join(paths.support, '.learn.restore-20261101-000000-abc'))
    mkdirSync(join(paths.support, 'learn.before-restore-20261101-000000'))
    await restorer(paths).restore.sweep()
    expect(readdirSync(paths.support).sort()).toEqual(['learn', 'learn.before-restore-20261101-000000'])
  })
})

describe('starting again from nothing', () => {
  const THREE = ["Je suis d'accord", ' je suis d’accord ', "JE SUIS D'ACCORD"]
  it('exports the records, keeps the old folder beside and leaves an empty one', async () => {
    const paths = setup({ current: 2 })
    const exportBackup = vi.fn(async () => ({ path: join(paths.downloads, 'x.zip'), name: 'x.zip', bytes: 1 }))
    const { restore } = restorer(paths, { exportBackup })
    const before = readdirSync(paths.directory)
    const result = await restore.reset(THREE)
    expect(exportBackup).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ reset: true, safetyBackup: { name: 'x.zip' }, previous: expect.stringMatching(/^learn\.before-reset-/u) })
    expect(readdirSync(paths.directory)).toEqual([])
    expect(readdirSync(join(paths.directory, '..', result.previous)).sort()).toEqual(before.sort())
    expect(restore.busy()).toBe(false)
  })
  it('touches nothing unless the sentence was typed three times, or when the export fails', async () => {
    const paths = setup({ current: 2 })
    const exportBackup = vi.fn(async () => { throw new Error('disk') })
    const { restore } = restorer(paths, { exportBackup })
    const before = readdirSync(paths.directory)
    for (const phrases of [undefined, [], THREE.slice(0, 2), [...THREE.slice(0, 2), 'oui'], [...THREE, THREE[0]]]) {
      await expect(restore.reset(phrases)).rejects.toThrow('请输入三次')
    }
    expect(exportBackup).not.toHaveBeenCalled()
    await expect(restore.reset(THREE)).rejects.toThrow('没有抹掉')
    expect(readdirSync(paths.directory)).toEqual(before)
    expect(readdirSync(join(paths.directory, '..')).filter((entry) => entry.includes('before-reset'))).toEqual([])
    expect(restore.busy()).toBe(false)
  })
})

describe('zip checks', () => {
  const zipFile = (bytes) => {
    const root = mkdtempSync(join(tmpdir(), 'parcours-zip-check-')); made.push(root)
    const path = join(root, 'backup.zip'); writeFileSync(path, bytes); return path
  }
  const bomb = () => craftedZip([{ name: 'learn/mainline.jsonl', data: POLICY }, { name: 'learn/big.txt', data: 'a'.repeat(1_000_000), declared: 12 }])
  it.each([
    ['declares a small size but expands far past it', bomb, '对不上'],
    ['has a local header whose name differs from the directory', () => {
      const bytes = craftedZip([{ name: 'learn/mainline.jsonl', data: POLICY }, { name: 'learn/safe.txt', data: 'x' }])
      const second = bytes.indexOf(Buffer.from('learn/safe.txt'))
      bytes.write('learn/../x.txt'.slice(0, 14), second)
      return bytes
    }, '对不上'],
    ['declares sizes in the local header that differ from the directory', () => {
      const bytes = craftedZip([{ name: 'learn/mainline.jsonl', data: POLICY }])
      bytes.writeUInt32LE(5, 22)
      return bytes
    }, '对不上'],
  ])('refuses a zip that %s before ditto runs', async (_label, bytes, message) => {
    const paths = setup(), run = vi.fn()
    const { restore } = restorer(paths, { run })
    await expect(restore.prepare(body(bytes()))).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining(message) })
    expect(run).not.toHaveBeenCalled()
    expect(staged(paths.support)).toEqual([])
  })
  it('counts the real unpacked total and stops at the limit', async () => {
    const path = zipFile(craftedZip([{ name: 'learn/mainline.jsonl', data: POLICY }, { name: 'learn/a.txt', data: 'b'.repeat(50_000) }]))
    const entries = await readZipDirectory(path)
    await expect(verifyZipData(path, entries)).resolves.toBeUndefined()
    await expect(verifyZipData(path, entries, { maxTotal: 40_000 })).rejects.toThrow('解压后太大')
  })
  it('refuses a central directory larger than the cap without allocating it', async () => {
    const size = MAX_CENTRAL_DIRECTORY_BYTES + 1024, bytes = Buffer.alloc(size + 22)
    bytes.writeUInt32LE(0x06054b50, size); bytes.writeUInt16LE(1, size + 8); bytes.writeUInt16LE(1, size + 10)
    bytes.writeUInt32LE(size, size + 12); bytes.writeUInt32LE(0, size + 16)
    await expect(readZipDirectory(zipFile(bytes))).rejects.toThrow('文件太多')
  })
  it('reads the backup time from the exported file name', () => {
    expect(backupTimeFromName('Parcours 学习记录 2026-11-25 1430 2.zip')?.getMinutes()).toBe(30)
    expect(backupTimeFromName('Parcours 学习记录 2026-13-25 1430.zip')).toBeUndefined()
    expect(backupTimeFromName('other.zip')).toBeUndefined()
  })
  it('accepts folder entries and one marker under a single top folder', () => {
    expect(checkZipEntries([{ name: 'learn/', type: 0o040000, flags: 0, unpacked: 0 }, { name: 'learn/mainline.jsonl', type: 0o100000, flags: 0, unpacked: 10 }])).toBe('learn')
    expect(() => checkZipEntries([{ name: 'learn/mainline.jsonl', type: 0, flags: 1, unpacked: 1 }])).toThrow('加密')
  })
})

describe('restoring while background work writes', () => {
  itWithDitto('stops background writes before the folders move and lets them go on afterwards', async () => {
    const paths = setup({ current: 2 })
    const order = []
    const resume = vi.fn(() => order.push('resume'))
    const { restore } = restorer(paths, {
      quiesce: vi.fn(async () => { order.push('quiesce'); return resume }),
      exportBackup: vi.fn(async () => { order.push('export'); return { path: join(paths.downloads, 'safe.zip'), name: 'safe.zip', bytes: 1 } }),
    })
    const preview = await restore.prepare(body(backupZip(paths.root, 5)), { fileName: NAME })
    await restore.confirm(preview.id)
    expect(order).toEqual(['quiesce', 'export', 'resume'])
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(5)
  })

  itWithDitto('touches nothing when background writes will not stop, and the same backup can be confirmed later', async () => {
    const paths = setup({ current: 2 })
    let busy = true
    const quiesce = vi.fn(async () => { if (busy) throw new Error('still writing'); return () => {} })
    const { restore, exportBackup } = restorer(paths, { quiesce })
    const preview = await restore.prepare(body(backupZip(paths.root, 5)), { fileName: NAME })
    await expect(restore.confirm(preview.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('学习记录没有改动') })
    expect(exportBackup).not.toHaveBeenCalled()
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
    expect(readdirSync(paths.support).filter((name) => name.includes('before-restore'))).toEqual([])
    busy = false
    expect((await restore.confirm(preview.id)).counts.attempts).toBe(5)
  })

  itWithDitto('resumes background work when the swap itself fails', async () => {
    const paths = setup({ current: 2 })
    const resume = vi.fn()
    const { restore } = restorer(paths, { quiesce: async () => resume, exportBackup: vi.fn(async () => { throw new Error('disk full') }) })
    const preview = await restore.prepare(body(backupZip(paths.root, 5)), { fileName: NAME })
    await expect(restore.confirm(preview.id)).rejects.toMatchObject({ statusCode: 500 })
    expect(resume).toHaveBeenCalledOnce()
    expect(readFileSync(join(paths.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
  })
})

describe('counting exams in a backup', () => {
  it('counts started sections once each and a mock exam once, skipping damaged lines', async () => {
    const root = mkdtempSync(join(tmpdir(), 'parcours-exams-test-'))
    made.push(root)
    const lines = [
      { type: 'section-started', activityId: 'co-1' }, { type: 'section-submitted', activityId: 'co-1' },
      { type: 'section-started', activityId: 'co-1' }, { type: 'section-started', activityId: 'ce-2' },
      { type: 'mock-started', mockId: 'mock-a' }, ...['co', 'ce', 'pe', 'po'].map((part) => ({ type: 'section-started', activityId: `${part}-m`, mockId: 'mock-a' })),
    ].map((event) => JSON.stringify(event))
    writeFileSync(join(root, 'exams.jsonl'), `${lines.join('\n')}\n{broken\n`)
    expect(await examCount(join(root, 'exams.jsonl'))).toBe(3)
    expect(await examCount(join(root, 'missing.jsonl'))).toBe(0)
  })
})
