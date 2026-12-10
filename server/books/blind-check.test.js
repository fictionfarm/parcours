// @vitest-environment node
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import { normalizeAnswer, acceptableAnswers, compareAnswer, sampleExercises, blindRequest, classifyResult, runBlindBatch, usageSummary } from '../../scripts/content/books/blind-check.mjs'

const roots = []
async function temp() { const r = await mkdtemp(join(tmpdir(), 'books-blind-')); roots.push(r); return r }
afterEach(async () => { for (const r of roots.splice(0)) await rm(r, { recursive: true, force: true }) })
function exercise(n = 1, chapter = 1) {
  return { id: `q${n}`, kind: 'fill-blank', page: n, number: 1, layout: { image: 'q.png' }, pairing: { answerIds: ['secret-key'] }, answerImages: ['a.png'],
    raw: 'ANSWER_MUST_NEVER_BE_SENT', itemAlignment: { status: 'items-aligned', chapter: { number: chapter }, instruction: 'Complétez.',
      items: [{ n: 1, text: 'Je vais à ___.' }], context: [{ text: 'Choisissez une ville.' }], choices: [{ text: 'Nice, Lille' }], examples: [{ text: 'Tu vas à Metz.' }],
      units: [{ id: '1', item: 1, mode: 'item', answer: 'KEY_NOT_IN_THE_PROMPT' }] } }
}
const completion = (answers, extra = {}) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ status: 'answered', answers }) } }], usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 10 }, ...extra })

it('normalizes case, composed accents, apostrophes, whitespace and terminal punctuation without deleting meaning', () => {
  expect(normalizeAnswer('  J’ AIme\n L’ e\u0301te\u0301. ')).toBe("j'aime l'été")
  expect(compareAnswer("J’aime l’été.", "j'aime l'été").status).toBe('agree')
  expect(compareAnswer('à côté', 'a cote').status).toBe('close-accent')
  expect(compareAnswer('il est là', "il n'est pas là").status).toBe('disagree')
})
it('accepts full, inline and spaced slash alternatives', () => {
  expect(acceptableAnswers('Il vient de Lille. (ou : Il vient de Nice.)')).toEqual(['Il vient de Lille.', 'Il vient de Nice.'])
  expect(compareAnswer('Il vient de Lille. (ou : Il vient de Nice.)', 'IL VIENT DE NICE').status).toBe('agree')
  expect(compareAnswer('Il est gentil (ou : aimable).', 'Il est aimable.').status).toBe('agree')
  expect(compareAnswer('ici / là', 'là').status).toBe('agree')
})
it('does not send keys, answer IDs, comparison metadata or raw exercise objects', () => {
  const request = blindRequest(exercise()), text = JSON.stringify(request)
  for (const secret of ['KEY_NOT_IN_THE_PROMPT', 'ANSWER_MUST_NEVER_BE_SENT', 'secret-key', 'itemAlignment', 'pairing']) expect(text).not.toContain(secret)
  expect(request.model).toBe('deepseek-flash'); expect(request.thinking.type).toBe('disabled')
  expect(JSON.parse(request.messages[1].content)).toMatchObject({ examples: ['Tu vas à Metz.'], responses: [{ id: '1', item: 1, mode: 'item' }] })
})
it('samples evenly across chapters and pages, excludes partial/free exercises and reports shortfalls', () => {
  const es = Array.from({ length: 100 }, (_, i) => exercise(i + 1, Math.floor(i / 10) + 1))
  const r = sampleExercises(es, 50)
  expect(r.selected).toHaveLength(50); expect(new Set(r.selected.map((e) => e.id)).size).toBe(50)
  expect(r.chapters.every((c) => c.selected === 5)).toBe(true)
  expect(r.selected.some((e) => e.page > 95)).toBe(true)
  expect(sampleExercises(es, 3).chapters.filter((c) => c.selected).map((c) => c.chapter)).toEqual(['chapter-2', 'chapter-6', 'chapter-9'])
  es[0].kind = 'free'; es[1].itemAlignment.status = 'items-partial'
  expect(sampleExercises(es.slice(0, 4)).shortfall).toBe(48)
  expect(() => sampleExercises(es, 0)).toThrow(); expect(sampleExercises([]).selected).toEqual([])
})
it('classifies each answer and keeps accent-only differences out of agree', () => {
  const e = exercise(); e.itemAlignment.units[0].answer = 'été'
  expect(classifyResult(e, completion([{ id: '1', answer: 'ÉTÉ.' }])).status).toBe('agree')
  expect(classifyResult(e, completion([{ id: '1', answer: 'ete' }]))).toMatchObject({ status: 'close-accent', closeAccents: ['1'] })
  expect(classifyResult(e, completion([{ id: '1', answer: 'hiver' }])).comparisons[0].status).toBe('disagree')
  for (const answers of [[], [{ id: '2', answer: 'été' }], [{ id: '1', answer: '' }], [{ id: '1', answer: 'été' }, { id: '1', answer: 'été' }]]) expect(classifyResult(e, completion(answers)).status).toBe('unclear')
  expect(classifyResult(e, completion([], { choices: [{ finish_reason: 'length' }] })).status).toBe('unclear')
  expect(classifyResult(e, completion([], { choices: [{ finish_reason: 'stop', message: { refusal: 'refused' } }] })).status).toBe('unclear')
  expect(classifyResult({ ...e, kind: 'free' }, completion([])).reason).toBe('free-expression')
  expect(classifyResult(e, completion([], { choices: [{ finish_reason: 'stop', message: { content: '{invalid' } }] })).reason).toBe('invalid-json')
})
it('records costs only from reported usage and explicitly marks unknown requests', () => {
  const u = usageSummary([{ usage: { input: 1000, output: 200, cachedInput: 100 } }, { usage: null }])
  expect(u).toMatchObject({ requests: 2, inputTokens: 1000, outputTokens: 200, missingUsage: 1, httpAttempts: null })
  expect(u.estimateUsd.peak).toBeCloseTo((900 * 0.3 + 100 * 0.006 + 200 * 1.2) / 1_000_000)
})
it('persists a batch, resumes without extra calls, and writes all reviewer evidence for a disagreement', async () => {
  const r = await temp(), out = join(r, 'out'); await mkdir(out)
  await writeFile(join(r, 'q.png'), 'authored'); await writeFile(join(r, 'a.png'), 'authored')
  const complete = vi.fn(async () => completion([{ id: '1', answer: 'Nice' }]))
  const params = { book: 'gp-intermediaire', exercises: [exercise()], directory: r, output: out, complete }
  const state = await runBlindBatch(params)
  expect(state).toMatchObject({ complete: true, statistics: { closedItems: { disagree: 1 } }, usage: { requests: 1, inputTokens: 100, outputTokens: 20 } })
  await runBlindBatch(params); expect(complete).toHaveBeenCalledTimes(1)
  const md = await readFile(join(out, 'disagreements.md'), 'utf8')
  for (const value of ['q.png', 'a.png', 'Complétez.', 'KEY_NOT_IN_THE_PROMPT', 'Nice']) expect(md).toContain(value)
  params.exercises[0].itemAlignment.units[0].answer = 'changed'
  await expect(runBlindBatch(params)).rejects.toThrow('已有盲做批次')
})
it('saves failures without sensitive error text, and never automatically resends an interrupted request', async () => {
  const r = await temp(), out = join(r, 'out'); await mkdir(out)
  await writeFile(join(r, 'q.png'), 'authored'); await writeFile(join(r, 'a.png'), 'authored')
  const complete = vi.fn(async () => { throw new Error('SECRET_PROVIDER_HEADER') })
  const params = { book: 'vp-a2b1', exercises: [exercise()], directory: r, output: out, complete }
  await expect(runBlindBatch(params)).rejects.toThrow('已保存进度')
  const path = join(out, 'blind-check.json'), saved = await readFile(path, 'utf8'); expect(saved).not.toContain('SECRET_PROVIDER_HEADER')
  const state = JSON.parse(saved); state.results[0].status = 'in-flight'; await writeFile(path, JSON.stringify(state))
  const resumed = await runBlindBatch(params)
  expect(complete).toHaveBeenCalledTimes(1); expect(resumed.results[0].reason).toBe('interrupted-request-usage-unknown')
  expect(resumed.usage.missingUsage).toBe(1)
})
