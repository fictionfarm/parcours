// @vitest-environment node
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createPruningStore, PRUNING_LOCK_STALE_MS } from './pruning-store.mjs'

// An authored, minimal list: only the lock behaviour is under test.
const list = { version: 1, id: '2026-12-03', generatedAt: '2026-12-03T08:00:00.000Z', candidates: [], sources: [], rotationCoverage: [], limitations: [] }
const roots = []
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function leftLock(owner) {
  const root = await mkdtemp(join(tmpdir(), 'parcours-pruning-lock-'))
  roots.push(root)
  const lock = join(root, 'pruning', '.write-lock')
  await mkdir(lock, { recursive: true })
  if (owner) await writeFile(join(lock, 'owner.json'), JSON.stringify(owner))
  return { root, lock }
}
const generate = (store) => store.generate(() => list, { force: true, now: new Date('2026-12-03T09:00:00Z') })

describe('pruning write lock', () => {
  it('reclaims a lock left by a process that no longer exists', async () => {
    const { root } = await leftLock({ pid: 999_999, at: new Date().toISOString(), token: 'killed' })
    const store = createPruningStore(root, { alive: (pid) => pid !== 999_999 })
    expect((await generate(store)).generated).toBe(true)
    expect(await readdir(join(root, 'pruning'))).not.toContain('.write-lock')
  })
  it('reclaims an old lock even when its pid has been reused, and an ownerless lock after a minute', async () => {
    const old = await leftLock({ pid: process.pid, at: new Date(Date.now() - PRUNING_LOCK_STALE_MS - 1_000).toISOString(), token: 'old' })
    expect((await generate(createPruningStore(old.root))).generated).toBe(true)
    const bare = await leftLock()
    const past = new Date(Date.now() - 120_000)
    await utimes(bare.lock, past, past)
    expect((await generate(createPruningStore(bare.root))).generated).toBe(true)
  })
  it('still refuses while a live writer holds a fresh lock', async () => {
    const { root, lock } = await leftLock({ pid: process.pid, at: new Date().toISOString(), token: 'live' })
    await expect(generate(createPruningStore(root))).rejects.toMatchObject({ statusCode: 409 })
    expect(await readdir(lock)).toEqual(['owner.json'])
    const fresh = await leftLock()
    await expect(generate(createPruningStore(fresh.root))).rejects.toMatchObject({ statusCode: 409 })
  })
  it('records its own pid and time while held and removes the lock afterwards', async () => {
    const root = await mkdtemp(join(tmpdir(), 'parcours-pruning-lock-'))
    roots.push(root)
    let seen
    await createPruningStore(root).generate(async () => {
      const { readFile } = await import('node:fs/promises')
      seen = JSON.parse(await readFile(join(root, 'pruning', '.write-lock', 'owner.json'), 'utf8'))
      return list
    }, { force: true, now: new Date('2026-12-03T09:00:00Z') })
    expect(seen).toMatchObject({ pid: process.pid })
    expect(Number.isFinite(Date.parse(seen.at))).toBe(true)
    expect(await readdir(join(root, 'pruning'))).not.toContain('.write-lock')
  })
})
