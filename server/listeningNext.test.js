import { describe, expect, it, vi } from 'vitest'
import { listeningNext } from './listeningNext.mjs'
import { writesLearnFolder } from './writeActivity.mjs'

const picked = { source: { id: 'radio-inventee' }, episode: { id: 'e1', title: 'Une émission inventée' } }
function tools() {
  return {
    records: { listening: [{ id: 'heard' }], pruning: [{ id: 'decision' }] },
    next: vi.fn(async () => picked),
    material: vi.fn(async () => ({ ...picked, activity: true })),
    remember: vi.fn(async () => undefined),
  }
}

describe('GET /api/listening/next', () => {
  it('remembers a free pick, and passes the source as a manual choice', async () => {
    const t = tools()
    expect(await listeningNext(new URLSearchParams('source=radio-inventee'), t)).toBe(picked)
    expect(t.next).toHaveBeenCalledWith(t.records.listening, 'radio-inventee', { decisions: t.records.pruning, manual: true })
    expect(t.remember).toHaveBeenCalledWith(picked)
    expect(t.material).not.toHaveBeenCalled()
  })

  it('resolves and remembers the pick of a mainline activity', async () => {
    const t = tools()
    const found = await listeningNext(new URLSearchParams('activity=core-1'), t)
    expect(t.material).toHaveBeenCalledWith('core-1', t.next)
    expect(t.remember).toHaveBeenCalledWith(found)
  })

  it('writes nothing for a preview: no remembered material, no activity pick', async () => {
    const t = tools()
    expect(await listeningNext(new URLSearchParams('preview=1'), t)).toBe(picked)
    expect(t.next).toHaveBeenCalledWith(t.records.listening, null, { decisions: t.records.pruning, manual: false })
    expect(await listeningNext(new URLSearchParams('preview=1&activity=core-1'), t)).toBe(picked)
    expect(t.material).not.toHaveBeenCalled()
    expect(t.remember).not.toHaveBeenCalled()
  })

  it('is counted as a read when previewing, and as a write otherwise', () => {
    const url = (path) => new URL(path, 'http://localhost')
    expect(writesLearnFolder('GET', url('/api/listening/next?preview=1'))).toBe(false)
    expect(writesLearnFolder('GET', url('/api/listening/next'))).toBe(true)
  })
})
