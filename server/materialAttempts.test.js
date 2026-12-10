import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createMaterialAttemptsStore, validateMaterialAttempt } from './materialAttempts.mjs'
import { createLearnStore } from './learn.mjs'
let directory, store
const sample = { id: 'session:q1', sessionId: 'session', groupId: 'group', questionId: 'q1', questionType: 'comprehension',
  material: { kind: 'literature', id: 'invented', label: '自编文本', range: { unit: 'paragraph', from: 1, to: 2 } },
  level: 'A1', grading: 'auto', accuracy: 'original', answer: '0', correct: true }
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'material-attempts-test-')); store = createMaterialAttemptsStore(directory) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })
it.each([{ accuracy: 'ocr' }, { questionType: 'rewrite' }, { correct: undefined }, { level: 'C2' }, { answer: '' }, { material: { ...sample.material, range: { unit: 'paragraph', from: -1, to: 2 } } }, { grading: 'self', correct: undefined }, { grading: 'self', selfAssessment: 'understood' }])('rejects incompatible record shape %#', (changes) => expect(() => validateMaterialAttempt({ ...sample, ...changes })).toThrow())
it('reads old profiles with no material file as an empty collection', async () => {
  expect((await createLearnStore(directory).records()).materialAttempts).toEqual([])
  expect(await readdir(directory)).toEqual([])
})
it('appends automatic and self-assessed records to a single jsonl and reopens them', async () => {
  const record = await store.addMaterialAttempt(sample)
  const next = await store.addMaterialAttempt({ ...sample, id: 'session:q2', questionId: 'q2', grading: 'self', correct: undefined, selfAssessment: 'again', questionType: 'rewrite' })
  expect(await readdir(directory)).toEqual(['material-attempts.jsonl'])
  expect((await readFile(join(directory, 'material-attempts.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)).toEqual([record, next])
  expect((await createLearnStore(directory).records()).materialAttempts).toEqual([record, next])
})
it('skips broken JSON, invalid shapes and dates without hiding material or other learning records', async () => {
  const saved = await store.addMaterialAttempt(sample)
  const path = join(directory, 'material-attempts.jsonl')
  await appendFile(path, 'null\n{}\n{"broken"\n' + JSON.stringify({ ...saved, id: 'invalid-time', at: 'bad date' }) + '\n')
  await appendFile(path, JSON.stringify({ ...saved, id: 'invalid-ocr', accuracy: 'ocr' }) + '\n')
  // A duplicate or a conflicting duplicate does not mask the first persisted answer.
  await appendFile(path, JSON.stringify({ ...saved, answer: '2', correct: false }) + '\n')
  const second = await store.addMaterialAttempt({ ...sample, id: 'session:q2', questionId: 'q2' })
  await writeFile(join(directory, 'attempts.jsonl'), JSON.stringify({ itemId: 'fixture-grammar', correct: true }) + '\n')
  const records = await createLearnStore(directory).records()
  expect(records.materialAttempts).toEqual([saved, second])
  expect(records.attempts).toEqual([{ itemId: 'fixture-grammar', correct: true }])
})
it('separates a truncated final line before appending and remains retry-idempotent', async () => {
  const path = join(directory, 'material-attempts.jsonl')
  await writeFile(path, '{truncated')
  expect(await store.materialAttempts()).toEqual([])
  const saved = await store.addMaterialAttempt(sample)
  expect(await store.addMaterialAttempt(sample)).toEqual(saved)
  expect(await store.materialAttempts()).toEqual([saved])
  expect((await readFile(path, 'utf8')).split('\n')).toEqual(['{truncated', JSON.stringify(saved), ''])
})
it('serializes concurrent writers and rejects conflicting retries without changing the file', async () => {
  await Promise.all([store.addMaterialAttempt(sample), createMaterialAttemptsStore(directory).addMaterialAttempt(sample), store.addMaterialAttempt({ ...sample, id: 'session:q2', questionId: 'q2' })])
  expect(await store.materialAttempts()).toHaveLength(2)
  const before = await readFile(join(directory, 'material-attempts.jsonl'), 'utf8')
  await expect(store.addMaterialAttempt({ ...sample, answer: '1', correct: false })).rejects.toThrow('不同')
  expect(await readFile(join(directory, 'material-attempts.jsonl'), 'utf8')).toBe(before)
})
it('isolates material I/O failures from learn records but fails writes for a later flush retry', async () => {
  const path = join(directory, 'material-attempts.jsonl')
  await mkdir(path)
  await writeFile(join(directory, 'attempts.jsonl'), JSON.stringify({ itemId: 'fixture-grammar', correct: true }) + '\n')
  const records = await createLearnStore(directory).records()
  expect(records.materialAttempts).toEqual([])
  expect(records.attempts).toEqual([{ itemId: 'fixture-grammar', correct: true }])
  await expect(store.addMaterialAttempt(sample)).rejects.toThrow()
  await rm(path, { recursive: true })
  const saved = await store.addMaterialAttempt(sample)
  expect(await store.materialAttempts()).toEqual([saved])
})
