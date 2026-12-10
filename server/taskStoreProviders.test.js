import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTaskStore, validTaskEvent } from './taskStore.mjs'

// A made-up mark; only the provider changes between cases.
const mark = (provider) => ({ type: 'marked', ladderId: 'latelier-a1:1', rung: 2, taskId: 'task-00000000-0000-4000-8000-000000000000', at: '2026-11-28T00:00:00.000Z', markId: 'm-1', version: 1, provider, criteria: [{ nameFr: 'Cohérence', reasonZh: '自编理由', points: 2, maxPoints: 4 }],
  corrections: [], requirements: [], adviceZh: '自编建议', score: 2, total: 4 })

describe('marked task events', () => {
  it('keep every service 设置 offers for a redo (Claude included) and the learner\'s own mark', () => {
    for (const provider of ['deepseek', 'codex', 'claude', 'self']) expect(validTaskEvent(mark(provider))).toBe(true)
  })
  it('refuse an unknown provider', () => {
    expect(validTaskEvent(mark('mistral'))).toBe(false)
  })
})

// A made-up imported magazine article, the shape taskMaterials selects for reading rungs.
const magazine = (n) => ({ kind: 'magazine', id: `book-0123456789abcdef-a${n}`, issueId: 'book-0123456789abcdef', title: `Article inventé ${n}` })
const assigned = (rung, ladderId, extra) => ({ type: 'assigned', ladderId, rung, taskId: 'task-00000000-0000-4000-8000-000000000000', at: '2026-12-03T00:00:00.000Z',
  level: 'B2', requirements: { chunks: [], grammar: '自编语法' }, template: { id: 'invented', instruction: '自编说明' }, ...extra })

describe('imported magazine materials', () => {
  it('are accepted on a reading rung and on both synthesis slots', () => {
    expect(validTaskEvent(assigned(1, 'latelier-b2:1', { material: magazine(1) }))).toBe(true)
    expect(validTaskEvent(assigned(5, 'c1:3', { materials: [magazine(1), { kind: 'cahiers', id: 'cahiers-invented' }] }))).toBe(true)
    expect(validTaskEvent(assigned(5, 'c1:3', { materials: [magazine(1), magazine(2)] }))).toBe(true)
    expect(validTaskEvent(assigned(5, 'c1:3', { materials: [magazine(1), { kind: 'literature', id: 'x', range: { from: 1, to: 2 } }] }))).toBe(false)
  })
  it('are saved by the store instead of failing the request', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'parcours-task-magazine-'))
    try {
      await createTaskStore(directory).append(assigned(1, 'latelier-b2:1', { material: magazine(3) }))
      expect(await readFile(join(directory, 'tasks.jsonl'), 'utf8')).toContain('book-0123456789abcdef-a3')
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
