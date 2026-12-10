import { mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { refreshCahiersIndexInWorker } from './cahiersRefreshWorker.mjs'

let dir
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

describe('refreshCahiersIndexInWorker', () => {
  it('runs the refresh in a worker and returns its report without writing when nothing is new', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cahiers-worker-'))
    const indexPath = join(dir, 'index.json')
    const result = await refreshCahiersIndexInWorker({ root: join(dir, 'missing'), indexPath })
    expect(result).toEqual({ added: [], failed: [], known: 0 })
    expect(existsSync(indexPath)).toBe(false)
  })

  it('rejects with a plain sentence that leaves out local paths', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cahiers-worker-'))
    // An index path that is a folder fails to read inside the worker.
    const indexPath = join(dir, 'index.json')
    mkdirSync(indexPath)
    const failure = await refreshCahiersIndexInWorker({ root: join(dir, 'missing'), indexPath }).catch((error) => error)
    expect(failure).toBeInstanceOf(Error)
    expect(failure.message).toBe('电影手册索引没有保存：无法写入本机档案的资料文件夹。')
    expect(failure.message).not.toContain(dir)
  })
})
