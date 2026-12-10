// Authored fixtures only; the sentinel and realpath guard prevent profile resets elsewhere.
import { readFile, writeFile, rm, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { createChunkFixture, resetChunkLearning, authoredChunks } from '../phase9b/fixture.mjs'
import { chunkLimitMs } from '../../src/learn/chunks.mjs'
export const pruningChunkId = `textbook:latelier-a1:${authoredChunks[0].id}`
export async function createPruningFixture(content, learn) {
  await createChunkFixture(content, learn)
  await writeFile(join(learn, '.phase9c-fixture'), 'authored-only\n')
  await resetPruningFixture(learn)
}
export async function resetPruningFixture(learn) {
  if (!(await realpath(learn)).startsWith((await realpath(tmpdir())) + sep) || await readFile(join(learn, '.phase9c-fixture'), 'utf8') !== 'authored-only\n') throw new Error('只能重置本次临时自编档案')
  await resetChunkLearning(learn)
  await rm(join(learn, 'pruning'), { recursive: true, force: true })
  const records = [50, 40, 30, 20].map((days) => ({ kind: 'chunk', at: new Date(Date.now() - days * 86400000).toISOString(), sessionId: `phase9c-authored-${days}`,
    chunkId: pruningChunkId, source: { kind: 'textbook', bookId: 'latelier-a1', unit: '0', page: 2 },
    answer: authoredChunks[0].fr, right: true, inTime: true, retry: false, ms: 1000, limitMs: chunkLimitMs(authoredChunks[0].fr) }))
  await writeFile(join(learn, 'fluency.jsonl'), records.map((row) => JSON.stringify(row)).join('\n') + '\n')
}
