import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupName, createLearnFolder, LearnFolderError } from './learnFolder.mjs'

const made = []
function folders() {
  const root = mkdtempSync(join(tmpdir(), 'parcours-learn-folder-'))
  made.push(root)
  const directory = join(root, 'learn'), downloads = join(root, 'Downloads')
  mkdirSync(directory); mkdirSync(downloads)
  writeFileSync(join(directory, 'attempts.jsonl'), '{"id":"a"}\n')
  return { directory, downloads }
}
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })
const at = new Date(2026, 10, 25, 9, 5)
const macApp = { PARCOURS_MAC_APP: '1' }

describe('showing the learning folder in Finder', () => {
  it('reveals only the server-known folder, with open -R', async () => {
    const { directory, downloads } = folders()
    const run = vi.fn().mockResolvedValue({})
    const folder = createLearnFolder({ directory, exportDirectory: downloads, env: macApp, platform: 'darwin', run })
    expect(await folder.reveal()).toEqual({ path: directory })
    expect(run).toHaveBeenCalledWith('/usr/bin/open', ['-R', directory])
    await expect(folder.reveal('/etc')).rejects.toMatchObject({ statusCode: 422 })
    expect(run).toHaveBeenCalledOnce()
  })

  it('says so outside macOS and outside the app', async () => {
    const { directory, downloads } = folders()
    const run = vi.fn()
    await expect(createLearnFolder({ directory, exportDirectory: downloads, env: macApp, platform: 'linux', run }).reveal())
      .rejects.toThrow('只有在 macOS 上才能在访达中显示。')
    await expect(createLearnFolder({ directory, exportDirectory: downloads, env: {}, platform: 'darwin', run }).reveal())
      .rejects.toThrow('只有在 Parcours App 里才能在访达中显示。')
    expect(run).not.toHaveBeenCalled()
  })

  it('reveals a backup only after one was written', async () => {
    const { directory, downloads } = folders()
    const run = vi.fn(async (command, args) => { if (command === '/usr/bin/ditto') writeFileSync(args.at(-1), 'zip') })
    const folder = createLearnFolder({ directory, exportDirectory: downloads, env: macApp, platform: 'darwin', run, now: () => at })
    await expect(folder.reveal('backup')).rejects.toBeInstanceOf(LearnFolderError)
    const { path } = await folder.exportBackup()
    await folder.reveal('backup')
    expect(run).toHaveBeenLastCalledWith('/usr/bin/open', ['-R', path])
  })
})

describe('exporting a backup', () => {
  it('names the zip by local date and time and never overwrites one', async () => {
    expect(backupName(at)).toBe('Parcours 学习记录 2026-11-25 0905.zip')
    const { directory, downloads } = folders()
    const run = vi.fn(async (_command, args) => { writeFileSync(args.at(-1), 'zip') })
    const folder = createLearnFolder({ directory, exportDirectory: downloads, platform: 'darwin', run, now: () => at })
    const first = await folder.exportBackup()
    const second = await folder.exportBackup()
    expect(first.path).toBe(join(downloads, 'Parcours 学习记录 2026-11-25 0905.zip'))
    expect(second.name).toBe('Parcours 学习记录 2026-11-25 0905 2.zip')
    expect(run).toHaveBeenCalledWith('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', directory, expect.stringContaining('.partial')])
    expect(readdirSync(downloads).sort()).toEqual([first.name, second.name].sort())
  })
  it('names the zip the same when the folders are given with a trailing slash', async () => {
    const { directory, downloads } = folders()
    const run = vi.fn(async (_command, args) => { writeFileSync(args.at(-1), 'zip') })
    const folder = createLearnFolder({ directory: `${directory}/`, exportDirectory: `${downloads}/`, platform: 'darwin', run, now: () => at })
    const backup = await folder.exportBackup()
    expect(backup.name).toBe('Parcours 学习记录 2026-11-25 0905.zip')
    expect(backup.path).toBe(join(downloads, backup.name))
    expect(run).toHaveBeenCalledWith('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', directory, expect.stringContaining('.partial')])
  })

  it('leaves no half file when ditto fails', async () => {
    const { directory, downloads } = folders()
    const run = vi.fn(async (_command, args) => { writeFileSync(args.at(-1), 'half'); throw new Error('disk full') })
    const folder = createLearnFolder({ directory, exportDirectory: downloads, platform: 'darwin', run, now: () => at })
    await expect(folder.exportBackup()).rejects.toMatchObject({ statusCode: 500, message: '备份没有导出成功，「下载」里没有留下文件。' })
    expect(readdirSync(downloads)).toEqual([])
  })

  it('refuses without a learning folder or off macOS', async () => {
    const { directory, downloads } = folders()
    const run = vi.fn()
    await expect(createLearnFolder({ directory: join(directory, 'missing'), exportDirectory: downloads, platform: 'darwin', run }).exportBackup()).rejects.toMatchObject({ statusCode: 404 })
    await expect(createLearnFolder({ directory, exportDirectory: downloads, platform: 'linux', run }).exportBackup()).rejects.toMatchObject({ statusCode: 501 })
    expect(run).not.toHaveBeenCalled()
  })

  it.runIf(process.platform === 'darwin')('zips the folder with the system ditto, read-only on the records', async () => {
    const { directory, downloads } = folders()
    // An extended attribute, as macOS puts on files: it must not come out as a ._ entry.
    execFileSync('/usr/bin/xattr', ['-w', 'com.example.parcours-test', '1', join(directory, 'attempts.jsonl')])
    const folder = createLearnFolder({ directory, exportDirectory: downloads, platform: 'darwin', now: () => at })
    const { path, bytes } = await folder.exportBackup()
    expect(bytes).toBeGreaterThan(0)
    const entries = execFileSync('/usr/bin/zipinfo', ['-1', path], { encoding: 'utf8' }).split('\n').filter(Boolean)
    expect(entries).toContain('learn/attempts.jsonl')
    expect(entries.filter((entry) => entry.includes('._'))).toEqual([])
    expect(readdirSync(directory)).toEqual(['attempts.jsonl'])
  })
})
