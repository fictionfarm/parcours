import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as fsPromises from 'node:fs/promises'
import { appendFileSafe, appendLineSafe, damagedFiles, ensureDirectory, FolderBusyError, holdDamagedCopies, MAX_DAMAGED_COPIES, readJsonTolerant, refuseLinksSync, serialized, syncFile, writeFileAtomic } from './safeFiles.mjs'
import { createWriteActivity } from './writeActivity.mjs'

// Everything lives in a mkdtemp folder; the « other profile » is just another temporary folder.
const made = []
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })
function scratch() {
  const root = mkdtempSync(join(tmpdir(), 'parcours-safe-files-'))
  made.push(root)
  return root
}

describe('writing without following links', () => {
  it('refuses a linked folder on the way and leaves the other side untouched', async () => {
    const root = scratch()
    const other = join(root, 'other-profile')
    mkdirSync(other)
    symlinkSync(other, join(root, 'learn'))
    await expect(writeFileAtomic(join(root, 'learn', 'settings.json'), '{}')).rejects.toMatchObject({ code: 'ESYMLINK' })
    await expect(appendFileSafe(join(root, 'learn', 'attempts.jsonl'), '{}\n')).rejects.toMatchObject({ code: 'ESYMLINK' })
    await expect(ensureDirectory(join(root, 'learn', 'cache'))).rejects.toMatchObject({ code: 'ESYMLINK' })
    expect(() => refuseLinksSync(join(root, 'learn', 'token.json'))).toThrow('符号链接')
    expect(readdirSync(other)).toEqual([])
  })

  it('refuses to append through a linked file', async () => {
    const root = scratch()
    writeFileSync(join(root, 'elsewhere.jsonl'), '')
    symlinkSync(join(root, 'elsewhere.jsonl'), join(root, 'attempts.jsonl'))
    await expect(appendFileSafe(join(root, 'attempts.jsonl'), '{}\n')).rejects.toMatchObject({ code: 'ESYMLINK' })
    expect(readFileSync(join(root, 'elsewhere.jsonl'), 'utf8')).toBe('')
  })

  it('writes atomically under unique temporary names and leaves none behind', async () => {
    const root = scratch()
    const path = join(root, 'deep', 'settings.json')
    await Promise.all(Array.from({ length: 20 }, (_, index) => writeFileAtomic(path, JSON.stringify({ index }))))
    expect(JSON.parse(readFileSync(path, 'utf8'))).toHaveProperty('index')
    expect(readdirSync(join(root, 'deep'))).toEqual(['settings.json'])
  })
})

describe('serialized writers', () => {
  it('runs tasks with the same key one after another, and a failure does not block the next', async () => {
    const order = []
    const slow = serialized('k', async () => { await new Promise((resolve) => setTimeout(resolve, 20)); order.push('a') })
    const failing = serialized('k', async () => { order.push('b'); throw new Error('nope') })
    const last = serialized('k', async () => { order.push('c'); return 'done' })
    await slow
    await expect(failing).rejects.toThrow('nope')
    expect(await last).toBe('done')
    expect(order).toEqual(['a', 'b', 'c'])
  })
})

describe('reading JSON that may be damaged', () => {
  it('returns the fallback, keeps one copy of the damaged bytes and does not throw', async () => {
    const root = scratch()
    const path = join(root, 'settings.json')
    writeFileSync(path, '{"level": "A2",')
    const onDamaged = vi.fn()
    expect(await readJsonTolerant(path, { fallback: true }, { onDamaged })).toEqual({ fallback: true })
    expect(await readJsonTolerant(path, { fallback: true })).toEqual({ fallback: true })
    const copies = readdirSync(root).filter((name) => name.startsWith('settings.json.damaged-'))
    expect(copies).toHaveLength(1)
    expect(readFileSync(join(root, copies[0]), 'utf8')).toBe('{"level": "A2",')
    expect(onDamaged).toHaveBeenCalledOnce()
    writeFileSync(path, '[1, 2]')
    expect(await readJsonTolerant(path, {})).toEqual({})
    expect(await readJsonTolerant(join(root, 'missing.json'), null)).toBeNull()
  })

  it('treats the wrong shape as damaged, lists the copy and refuses a write-back when no copy can be kept', async () => {
    const root = scratch()
    const path = join(root, 'transcripts.json')
    writeFileSync(path, '{"schemaVersion": 9}')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await readJsonTolerant(path, { empty: true }, { valid: (value) => value.schemaVersion === 1 })).toEqual({ empty: true })
    const copy = readdirSync(root).find((name) => name.startsWith('transcripts.json.damaged-'))
    expect(readFileSync(join(root, copy), 'utf8')).toBe('{"schemaVersion": 9}')
    expect((await damagedFiles(root)).map((entry) => entry.name)).toContain(copy)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()

    // A read-only folder stops nobody running as root (some CI): the refusal part needs an ordinary user.
    if (process.getuid?.() === 0) return
    const locked = join(root, 'locked')
    mkdirSync(locked)
    writeFileSync(join(locked, 'settings.json'), '{oops')
    fsPromises.chmod && await fsPromises.chmod(locked, 0o500)
    try {
      await expect(readJsonTolerant(join(locked, 'settings.json'), {}, { forWrite: true })).rejects.toMatchObject({ code: 'EDAMAGED' })
      expect(await readJsonTolerant(join(locked, 'settings.json'), {})).toEqual({})
    } finally { await fsPromises.chmod(locked, 0o700) }
  })
})

describe('a damaged file read during an export or a restore', () => {
  afterEach(() => holdDamagedCopies(() => false))
  it('is not copied (nothing is written into the folder then): the read fails with 503, and copies it afterwards', async () => {
    const directory = scratch()
    const path = join(directory, 'settings.json')
    writeFileSync(path, '{"cut')
    holdDamagedCopies(() => true)
    await expect(readJsonTolerant(path, {})).rejects.toBeInstanceOf(FolderBusyError)
    await expect(readJsonTolerant(path, {})).rejects.toMatchObject({ statusCode: 503 })
    expect(readdirSync(directory)).toEqual(['settings.json'])
    holdDamagedCopies(() => false)
    expect(await readJsonTolerant(path, {})).toEqual({})
    expect(readdirSync(directory).some((name) => name.startsWith('settings.json.damaged-'))).toBe(true)
  })
})

describe('atomic writes reach the disk', () => {
  it('fsyncs the file before the rename and the folder after it', async () => {
    const root = scratch()
    const path = join(root, 'learn', 'settings.json')
    const order = []
    const probe = await fsPromises.open(join(root, 'probe'), 'w')
    const proto = Object.getPrototypeOf(probe)
    await probe.close()
    const sync = proto.sync
    // When the file's own sync runs the final name must not exist yet; the folder's comes after the rename.
    const spy = vi.spyOn(proto, 'sync').mockImplementation(function () { order.push(existsSync(path) ? 'folder' : 'file'); return sync.call(this) })
    try { await writeFileAtomic(path, '{"a":1}') } finally { spy.mockRestore() }
    expect(order).toEqual(['file', 'folder'])
    expect(readFileSync(path, 'utf8')).toBe('{"a":1}')
  })
})

describe('background write activity', () => {
  it('is idle only after tracked work settles, and gives up after the timeout', async () => {
    const activity = createWriteActivity()
    expect(await activity.idle(10)).toBe(true)
    let finish
    activity.track(new Promise((resolve) => { finish = resolve }))
    void activity.track(Promise.reject(new Error('failed work counts as over')).catch(() => undefined))
    expect(await activity.idle(20)).toBe(false)
    const waiting = activity.idle(1000)
    finish()
    expect(await waiting).toBe(true)
    expect(activity.size).toBe(0)
  })
})

describe('the copy of a damaged file', () => {
  it('replaces a short copy left by an earlier cut-off write before anything is written over', async () => {
    const root = scratch()
    const path = join(root, 'settings.json')
    writeFileSync(path, '{"level": "A2",')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await readJsonTolerant(path, {})).toEqual({})
    const copy = readdirSync(root).find((name) => name.startsWith('settings.json.damaged-'))
    writeFileSync(join(root, copy), '') // what a copy cut short by a full disk looks like
    expect(await readJsonTolerant(path, {}, { forWrite: true })).toEqual({})
    expect(readFileSync(join(root, copy), 'utf8')).toBe('{"level": "A2",')
    vi.restoreAllMocks()
  })

  it('keeps at most a few copies per file, then refuses to write over it and names the file', async () => {
    const root = scratch()
    const path = join(root, 'library-overrides.json')
    for (let n = 0; n < MAX_DAMAGED_COPIES; n++) writeFileSync(join(root, `library-overrides.json.damaged-${String(n).repeat(12)}`), 'x')
    writeFileSync(path, '{broken')
    await expect(readJsonTolerant(path, {}, { forWrite: true })).rejects.toThrow('library-overrides.json')
    expect(readFileSync(path, 'utf8')).toBe('{broken')
  })

  it('lists the copies from disk, in the folder and the folders directly in it', async () => {
    const root = scratch()
    mkdirSync(join(root, 'ai-chats'))
    writeFileSync(join(root, 'settings.json.damaged-0123456789ab'), 'x')
    writeFileSync(join(root, 'ai-chats', 'c1.json.damaged-abcdefabcdef'), 'x')
    writeFileSync(join(root, 'settings.json'), '{}')
    expect((await damagedFiles(root)).map((entry) => entry.name)).toEqual(['ai-chats/c1.json.damaged-abcdefabcdef', 'settings.json.damaged-0123456789ab'])
    expect(await damagedFiles(join(root, 'missing'))).toEqual([])
  })
})

describe('JSONL appends and file fsync', () => {
  it('starts a new line when the file ends with a line cut short', async () => {
    const root = scratch()
    const path = join(root, 'attempts.jsonl')
    writeFileSync(path, '{"a":1}\n{"b":')
    await appendLineSafe(path, '{"c":3}\n')
    expect(readFileSync(path, 'utf8')).toBe('{"a":1}\n{"b":\n{"c":3}\n')
    await appendLineSafe(path, '{"d":4}\n')
    expect(readFileSync(path, 'utf8').endsWith('{"c":3}\n{"d":4}\n')).toBe(true)
    await appendLineSafe(join(root, 'new.jsonl'), '{"e":5}\n')
    expect(readFileSync(join(root, 'new.jsonl'), 'utf8')).toBe('{"e":5}\n')
  })

  it('lets a file system that cannot fsync go on, and throws a real failure', async () => {
    const failing = (code) => ({ sync: () => Promise.reject(Object.assign(new Error(code), { code })) })
    for (const code of ['EINVAL', 'ENOTSUP', 'EOPNOTSUPP']) await expect(syncFile(failing(code))).resolves.toBeUndefined()
    await expect(syncFile(failing('EIO'))).rejects.toMatchObject({ code: 'EIO' })
  })
})
