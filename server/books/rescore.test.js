// @vitest-environment node
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import { compareAnswer, classifyAnswerType, resultSummary } from '../../scripts/content/books/answer-rules.mjs'
import { blindRequest, classifyResult, disagreementsMarkdown, refreshResults, sampleExercises } from '../../scripts/content/books/blind-check.mjs'
import { rescoreState, runRescore } from '../../scripts/content/books/rescore.mjs'

const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
const exercise = (instruction = 'Complétez.', answers = ['été', 'hiver']) => ({ id: 'authored:q1', kind: 'fill-blank', page: 1, number: 1,
  itemAlignment: { status: 'items-aligned', instruction, context: [{ text: 'Une année.' }], choices: [], examples: [],
    items: answers.map((_, i) => ({ n: i + 1, text: 'La saison : ___.' })),
    units: answers.map((answer, i) => ({ id: String(i + 1), item: i + 1, mode: 'item', answer })) } })
const completion = (answers) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ status: 'answered', answers }) } }] })

it('anchors ellipsis fragments in order, retaining accents and word boundaries', () => {
  for (const [expected, actual] of [
    ["... n'est pas prêt.", "Il n'est pas prêt."],
    ["… ne m'énerve pas facilement.", "Non, je ne m'énerve pas facilement."],
    ['... chaque ... tous les ...', 'Chaque soir, tous les amis arrivent.'],
    ['Il ... prêt.', 'Il est prêt.'],
  ]) expect(compareAnswer(expected, actual).status).toBe('agree')
  expect(compareAnswer('… prêt.', 'Il est pret.').status).toBe('close-accent')
  for (const actual of ['tous les amis, chaque soir', 'chaque soir', 'chaquement tous les']) expect(compareAnswer('... chaque ... tous les ...', actual).status).toBe('disagree')
  expect(compareAnswer('… sur la table.', 'dans la table').status).toBe('disagree')
  expect(compareAnswer('…', 'inventé').status).toBe('unclear')
})

it('compares choice letter sets regardless of order without reading prose as labels', () => {
  for (const [expected, actual] of [['c', 'c. Il est calme.'], ['a, d', 'd, a'], ['a, d', 'd, a. Deux choix.'], ['a, d', 'd. Lyon ; a. Paris'], ['a, d', 'd. Lyon\na. Paris'], ['c', 'C) Oui']]) {
    expect(compareAnswer(expected, actual, { kind: 'match' }).status).toBe('agree')
  }
  for (const actual of ['a', 'a, d, e', 'a, d. Paris ; e. Nice', 'Paris a du charme.', 'c. Autre choix']) expect(compareAnswer('a, d', actual, { kind: 'choose' }).status).toBe('disagree')
  expect(compareAnswer('a', 'a. Paris', { kind: 'fill-blank' }).status).toBe('disagree')
  expect(compareAnswer('F.', 'Faux', { instruction: 'Vrai ou faux ?' }).status).toBe('agree')
  expect(compareAnswer('F', 'Faux').status).toBe('disagree')
})

it('accepts spaced slash and explicit ou variants across OCR line breaks', () => {
  expect(compareAnswer('Il vient. /\n Elle part.', 'elle part').status).toBe('agree')
  expect(compareAnswer('Il est gentil (ou :\n aimable).', 'Il est aimable').status).toBe('agree')
  expect(compareAnswer('L’été. (ou :\n Le printemps. /\n L’hiver.)', "L'hiver").status).toBe('agree')
  expect(compareAnswer('Il aime\nla neige.', 'Il aime la neige').status).toBe('agree')
  expect(compareAnswer('été /\n hiver', 'ete').status).toBe('close-accent')
  expect(compareAnswer('ici/là', 'là').status).toBe('disagree')
})

it('classifies open instructions, alternative models, explicit examples and long answers in one place', () => {
  for (const instruction of ['Répondez librement.', 'Créez des phrases.', 'Imaginez un dialogue.']) expect(classifyAnswerType(exercise(instruction)).answerType).toBe('open')
  expect(classifyAnswerType(exercise('Transformez selon le modèle.', ['été / hiver'])).answerType).toBe('open')
  expect(classifyAnswerType(exercise('Transformez selon le modèle.', ['Il vient.']))).toMatchObject({ answerType: 'closed' })
  expect(classifyAnswerType(exercise('Complétez.', ['Exemples : il vient.']))).toMatchObject({ answerType: 'open', answerTypeReasons: ['example-answer-key'] })
  expect(classifyAnswerType(exercise('Que pouvez-vous répondre ?', ['Oui. / Non.'])).answerType).toBe('open')
  const twelve = 'un deux trois quatre cinq six sept huit neuf dix onze douze'
  expect(classifyAnswerType(exercise('Complétez.', [twelve])).answerType).toBe('closed')
  expect(classifyAnswerType(exercise('Complétez.', [twelve + ' treize']))).toMatchObject({ answerType: 'open', longestAnswerWords: 13 })
  expect(classifyAnswerType(exercise('Choisissez.', [twelve + ' / ici']))).toMatchObject({ answerType: 'closed' })
  expect(classifyAnswerType({ instruction: 'Complétez.', page: 2, number: 1 }, [{ page: 2, number: 1, raw: 'Réponses possibles : oui.' }]).answerType).toBe('open')
  // A whole unsplit key is not evidence that any one subquestion exceeds 12 words.
  expect(classifyAnswerType({ instruction: 'Complétez.', page: 2, number: 1 }, [{ page: 2, number: 1, raw: twelve + ' treize' }]).answerType).toBe('closed')
  const multi = exercise(); multi.itemAlignment.units = [{ id: '1:b1', item: 1, answer: twelve }, { id: '1:b2', item: 1, answer: 'treize' }]
  expect(classifyAnswerType(multi).answerType).toBe('open')
})

it('keeps good items when siblings are missing, duplicated, accent-only or wrong; groups blanks per item', () => {
  const e = exercise('Complétez.', ['été', 'hiver', 'mai', 'juin', 'juillet'])
  const r = classifyResult(e, completion([{ id: '1', answer: 'été' }, { id: '2', answer: 'automne' }, { id: '3', answer: 'mai' }, { id: '3', answer: 'mai' }, { id: '5', answer: 'juillet' }]))
  expect(r.items.map((i) => [i.status, i.candidate])).toEqual([['agree', true], ['disagree', false], ['unclear', false], ['unclear', false], ['agree', true]])
  const multi = exercise(); multi.itemAlignment.units = [
    { id: '1:b1', item: 1, blank: 1, answer: 'été' }, { id: '1:b2', item: 1, blank: 2, answer: 'hiver' }, { id: '2', item: 2, answer: 'mai' }]
  const grouped = classifyResult(multi, completion([{ id: '1:b1', answer: 'été' }, { id: '1:b2', answer: 'automne' }, { id: '2', answer: 'mai' }]))
  expect(grouped.items.map((i) => i.status)).toEqual(['disagree', 'agree'])
  const open = classifyResult(exercise('Imaginez.', ['mai']), completion([{ id: '1', answer: 'mai' }]))
  expect(open.items[0].candidate).toBe(false)
  const accent = classifyResult(exercise('Complétez.', ['été']), completion([{ id: '1', answer: 'ete' }]))
  expect(resultSummary([grouped, open, accent])).toMatchObject({ exercises: { open: 1 }, closedItems: { total: 3, agree: 1, 'close-accent': 1, disagree: 1, agreeRate: 1 / 3 }, candidates: 1 })
})

it('samples only closed aligned exercises, excludes earlier batches, and reports a real shortfall', () => {
  const es = Array.from({ length: 130 }, (_, i) => ({ ...exercise(), id: `q${i}`, page: i + 1 }))
  es[0].itemAlignment.instruction = 'Créez.'
  const sampled = sampleExercises(es, 100, { excludeIds: es.slice(1, 51).map((e) => e.id) })
  expect(sampled.selected).toHaveLength(79); expect(sampled.shortfall).toBe(21)
  expect(sampled.selected.every((e) => Number(e.id.slice(1)) > 50)).toBe(true)
  expect(sampleExercises([exercise()], 100, { answers: [{ page: 1, number: 1, raw: 'Exemples : été, hiver.' }] }).selected).toEqual([])
})

function oldState() {
  const e = exercise('Complétez.', ['… été.', 'hiver'])
  const question = JSON.parse(blindRequest(e).messages[1].content)
  return { version: 1, book: 'gp-intermediaire', batch: 'first', sampling: { selected: [e.id] }, complete: true,
    usage: { requests: 1, inputTokens: 42 }, results: [{ exerciseId: e.id, question, expected: e.itemAlignment.units,
      images: ['/read-only/pages/1.png'], status: 'disagree', modelText: completion([{ id: '1', answer: 'été' }, { id: '2', answer: 'automne' }]).choices[0].message.content,
      comparisons: e.itemAlignment.units.map((u) => ({ id: u.id, item: u.item, expected: u.answer, status: 'disagree' })) }] }
}

it('rescores saved modelText instead of old comparisons and preserves refusal/truncation and missing returns', () => {
  const previous = oldState(), state = rescoreState(previous)
  expect(state.statistics.closedItems).toMatchObject({ total: 2, agree: 1, disagree: 1 })
  expect(state.rescore.comparison.before.closedItems.agree).toBe(0)
  expect(state.usage).toEqual(previous.usage)
  const typed = rescoreState(previous, { answerTypes: [{ exerciseId: previous.results[0].exerciseId,
    answerType: 'open', answerTypeReasons: ['example-answer-key'], longestAnswerWords: 1 }] })
  expect(typed.statistics.closedItems.total).toBe(0)
  expect(typed.items.every((i) => i.candidate === false)).toBe(true)
  previous.results[0].reason = 'model-refusal-or-incomplete'
  expect(rescoreState(previous).statistics.closedItems.unclear).toBe(2)
  previous.results[0].reason = undefined; previous.results[0].modelText = null
  expect(rescoreState(previous).statistics.closedItems.unclear).toBe(2)
  previous.results[0].modelText = JSON.stringify({ status: 'answered', answers: { filter: 'invalid' } })
  expect(rescoreState(previous).statistics.closedItems.unclear).toBe(2)
})

it('writes only closed disagree items to disagreements, retaining full context and image paths', () => {
  const state = rescoreState(oldState()), open = structuredClone(state.results[0])
  open.exerciseId = 'open-hidden'; open.answerType = 'open'
  state.results.push(open); refreshResults(state)
  const md = disagreementsMarkdown(state)
  expect(md).toContain('小题 2'); expect(md).not.toContain('小题 1'); expect(md).not.toContain('open-hidden')
  expect(md).toContain('Une année.'); expect(md).toContain('/read-only/pages/1.png')
})

it('rescore reads old files without calling complete/fetch, leaves the source byte-identical, and verifies output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'books-rescore-')); roots.push(root)
  const fromContent = join(root, 'source'), fromResults = join(root, 'review3-results'), to = join(root, 'output'), book = 'gp-intermediaire'
  const directory = join(fromContent, 'books', book), batch = join(fromResults, 'books', '.blind-check', book, 'first')
  await mkdir(directory, { recursive: true }); await mkdir(batch, { recursive: true })
  const path = join(batch, 'blind-check.json'), old = JSON.stringify({ ...oldState(), version: 2, fingerprint: 'old-request-fingerprint' })
  await writeFile(path, old); await writeFile(join(directory, 'exercises.json'), JSON.stringify([exercise()]))
  await writeFile(join(directory, 'answers.json'), JSON.stringify([{ page: 1, number: 1, raw: 'Exemples : été, hiver.' }]))
  const complete = vi.fn(() => { throw new Error('Network must not run') })
  const network = vi.spyOn(globalThis, 'fetch').mockImplementation(complete)
  try {
    const result = await runRescore({ fromContent, fromResults, to, book, complete })
    expect(result[0].newRequests).toBe(0)
    await runRescore({ fromContent, fromResults, to, book, complete })
    expect(complete).not.toHaveBeenCalled()
  } finally { network.mockRestore() }
  expect(await readFile(path, 'utf8')).toBe(old)
  const out = join(to, 'books', '.blind-check', book, 'first')
  const state = JSON.parse(await readFile(join(out, 'blind-check.json'), 'utf8'))
  expect(state.fingerprint).toBe('old-request-fingerprint')
  expect(state.rescore.sourceVersion).toBe(2)
  expect(state.results[0].modelText).toBe(JSON.parse(old).results[0].modelText)
  expect(state.items[0]).toMatchObject({ candidate: false, answerType: 'open', status: 'agree', question: { instruction: 'Complétez.' } })
  expect(state.openExercises[0].reasons).toContain('example-answer-key')
  expect(await readFile(join(out, 'summary.md'), 'utf8')).toContain('本次新请求：0')
  await expect(runRescore({ fromContent, fromResults, to: fromContent, book, complete })).rejects.toThrow('不能相互包含')
  await expect(runRescore({ fromContent, fromResults, to: fromResults, book, complete })).rejects.toThrow('不能相互包含')
})
