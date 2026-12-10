import { expect, it, vi } from 'vitest'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import { makeSession } from '@/learn/coreSession.mjs'
import { unitProgress } from '@/learn/mainline.mjs'
import { calculateTodayPlan } from './useTodayPlan'
import type { Chunk } from './types'

// Only purpose-authored metadata enters these cases.
vi.mock('@/learn/connecteurChunks.mjs', () => ({ CONNECTEUR_CHUNKS: [] }))
const today = '2026-11-05', at = `${today}T12:00:00`
const chunks: Chunk[] = ['smile', 'near'].map((id) => ({ id, fr: 'Avec le sourire', zh: '带着微笑', level: 'A1', source: { kind: 'textbook', bookId: 'latelier-a1', unit: '0' } }))
it('plans the authored chunks after conjugation and keeps the original task description when none are available', () => {
  const records = emptyRecords(), book = { ...fixtureBook('latelier-a1', ['0']), chunks }
  const plan = calculateTodayPlan(records, today, [book]), task = plan.tasks.find((t) => t.line === 'fluency')!
  expect(task.chunkIds).toEqual(['smile', 'near'])
  expect(task.description).toBe('变位速答 10 题 · 语块 2 个')
  expect(task.to).toContain('/fluency?mode=conjugation')
  records.fluency = chunks.map((c) => ({ kind: 'chunk', chunkId: c.id, source: c.source, answer: c.fr, right: true, inTime: true, retry: false, ms: 1000, limitMs: 6250, sessionId: 'authored', at }))
  expect(calculateTodayPlan(records, today, [book]).tasks.find((t) => t.line === 'fluency')!.description).toBe('变位速答 10 题 · 1 轮')
})
it('offers due chunks as an optional retell link count, without adding chunks to retell completion', () => {
  const records = emptyRecords(), book = { ...fixtureBook('latelier-a1', ['0']), chunks }
  const current = unitProgress(book, book.units[0], [book], records, [])
  const session = makeSession({ current, records, today, at, candidates: {} })!
  session.tasks[3] = { ...session.tasks[3], kind: 'retell', media: book.media }
  records.mainline = [session]
  records.fluency = [{ kind: 'chunk', chunkId: chunks[0].id, source: chunks[0].source, answer: 'erreur', right: false, inTime: true, retry: false, ms: 1000, limitMs: 6250, sessionId: 'earlier', at },
    { kind: 'retell', source: 'textbook', sourceId: book.id, rounds: [240, 180, 120], sessionId: 'retell', at, activityId: session.tasks[3].activityId }]
  const task = calculateTodayPlan(records, today, [book]).tasks.find((t) => t.line === 'fluency')!
  expect(task).toMatchObject({ kind: 'retell', dueChunks: 1, done: true })
  expect(task.chunkIds).toBeUndefined()
  expect(task.description).not.toContain('语块')
})
