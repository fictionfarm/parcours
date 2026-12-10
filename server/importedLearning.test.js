// @vitest-environment node
// 书库 imports in the learning flow: questions, prompts, 阶梯任务 materials, 今天的阅读 routes and examples.
// Every text is authored for the tests (tests/fixtures); no real book is read and no model is called.
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bookSourceHash } from './uploadedBooks.mjs'
import { materialQuestions, prepareMaterial, submitMaterialAttempt, validateMaterialInput } from './materialQuestions.mjs'
import { materialPrompts, readMaterialPrompt } from './materialPrompts.mjs'
import { eligibleTaskReadings, recordTaskMaterialOpen, selectTaskPair, taskMaterialInput, taskMaterialLink, taskReadingCatalogue } from './taskMaterials.mjs'
import { createImportedReadingRoutes, dailyImportedMagazineArticle, importedLiteratureSummaries } from './importedReading.mjs'
import { markRemovedSources } from './examples.mjs'
import { fixtureCandidates, paragraphs, response } from '../tests/fixtures/materialQuestions.mjs'
import { promptFixture } from '../tests/fixtures/materialPrompts.mjs'

const NOVEL = 'book-1111111111111111', ISSUE = 'book-2222222222222222', SCANNED = 'book-3333333333333333', METHOD = 'book-4444444444444444'
let root, books, learn
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'parcours-imported-learning-'))
  books = join(root, 'books'); learn = join(root, 'learn')
  await mkdir(books, { recursive: true }); await mkdir(learn, { recursive: true })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

/** An imported record plus an organised result that matches its text (as libraryProcessing would write it). */
async function organise(record, result, processedAt = '2026-11-26T08:00:00.000Z') {
  const full = { title: 'Livre inventé', author: 'Autrice inventée', format: record.pages ? 'pdf' : 'txt', importedAt: '2026-11-25T08:00:00.000Z', textSource: 'text', ...record }
  if (full.pages) { full.pageCount = full.pages.length; full.paragraphs ??= full.pages.map((page) => page.text) }
  await writeFile(join(books, `${record.id}.json`), JSON.stringify(full))
  await writeFile(join(books, `${record.id}.processed.json`), JSON.stringify({ bookId: record.id, kind: record.kind, service: 'deepseek', model: 'fake', promptVersion: 'test',
    processedAt, sourceHash: bookSourceHash(full), sends: {}, attempts: 1, result }))
}
const novel = (level = 'A1', processedAt) => organise({ id: NOVEL, kind: 'literature', title: 'Les lanternes inventées', paragraphs: ['Chapitre premier', ...paragraphs] },
  { title: 'Les lanternes inventées', author: 'Autrice inventée', level, levelReasonZh: '自编。', removed: [1], chapters: [{ title: 'Chapitre premier', from: 1, to: 2 }], paragraphCount: 2 }, processedAt)
const magazine = (id = ISSUE, textSource = 'text', level = 'A1', count = 1) => organise({ id, kind: 'magazine', title: 'Revue inventée', textSource,
  pages: [{ page: 1, text: 'COUVERTURE' }, { page: 2, text: paragraphs[0] }, { page: 3, text: paragraphs[1] }] },
{ articles: Array.from({ length: count }, (_, index) => ({ id: `${id}-a${index + 1}`, title: `Article inventé ${index + 1}`, section: index ? 'COURRIER' : '', level, pages: { from: 2, to: 3 }, start: { page: 2, line: 1 },
  paragraphs, spreads: [{ page: 2, text: paragraphs[0] }, { page: 3, text: paragraphs[1] }] })), skipPages: [1], dropLines: [] })
const method = (textSource = 'text') => organise({ id: METHOD, kind: 'textbook', title: 'Méthode inventée', textSource,
  pages: [{ page: 1, text: 'Sommaire' }, { page: 2, text: paragraphs[0] }, { page: 3, text: paragraphs[1] }] },
{ level: 'A1', levelReasonZh: '自编。', sections: [{ title: 'Unité 1', pages: { from: 2, to: 3 } }], exercisePages: [], listeningPages: [] })

function options(changes = {}) {
  const provider = { complete: vi.fn(async () => response(fixtureCandidates())) }
  const checkProvider = { complete: vi.fn(async ({ messages }) => {
    const data = JSON.parse(messages[1].content)
    return response({ answers: data.questions.map(() => data.text ? 0 : 1) })
  }) }
  return { directory: learn, booksDirectory: books, level: 'A1', provider, checkProvider, ...changes }
}

describe('出题 from imported books', () => {
  it('reads organised literature by its organised paragraphs and never reuses questions after organising again', async () => {
    await novel()
    const input = { kind: 'literature', id: NOVEL, range: { from: 1, to: 2 } }
    const setup = options()
    const result = await materialQuestions(input, setup)
    expect(result).toMatchObject({ status: 'ready', accuracy: 'original', material: { kind: 'literature', id: NOVEL, label: 'Les lanternes inventées', range: { unit: 'paragraph', from: 1, to: 2 } } })
    expect(result.questions.filter((q) => q.kind !== 'rewrite').every((q) => q.grading === 'auto')).toBe(true)
    // The heading the organisation removed is not sent.
    expect(setup.provider.complete.mock.calls[0][0].messages[1].content).not.toContain('Chapitre premier')
    expect(await materialQuestions(input, { ...setup, cacheOnly: true })).toMatchObject({ cached: true, groupId: result.groupId })
    // The raw import has three paragraphs; the organised book has two.
    await expect(prepareMaterial({ ...input, range: { from: 2, to: 3 } }, setup)).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('整理后的段落') })
    await novel('A1', '2026-11-27T08:00:00.000Z')
    expect(await materialQuestions(input, { ...setup, cacheOnly: true })).toMatchObject({ status: 'empty' })
  })
  it('answers 404 in Chinese for a book deleted or not organised, before any model call', async () => {
    await novel()
    const setup = options()
    await rm(join(books, `${NOVEL}.processed.json`))
    await expect(materialQuestions({ kind: 'literature', id: NOVEL, range: { from: 1, to: 2 } }, setup)).rejects.toMatchObject({ statusCode: 404, message: expect.stringContaining('还没有 AI 整理') })
    await rm(join(books, `${NOVEL}.json`))
    await expect(materialQuestions({ kind: 'literature', id: NOVEL, range: { from: 1, to: 2 } }, setup)).rejects.toMatchObject({ statusCode: 404, message: '这本书已不在书库里。' })
    await expect(materialQuestions({ kind: 'magazine', id: `${ISSUE}-a1` }, setup)).rejects.toMatchObject({ statusCode: 404, message: '这本书已不在书库里。' })
    await expect(materialQuestions({ kind: 'textbook', id: METHOD, pages: [2] }, setup)).rejects.toMatchObject({ statusCode: 404 })
    expect(setup.provider.complete).not.toHaveBeenCalled()
  })
  it('accepts a magazine article only by kind and id, whole', () => {
    expect(validateMaterialInput({ kind: 'magazine', id: `${ISSUE}-a2` })).toEqual({ kind: 'magazine', id: `${ISSUE}-a2`, refresh: false })
    for (const bad of [{ kind: 'magazine', id: ISSUE }, { kind: 'magazine', id: 'article-aaaaaaaaaaaaaa' }, { kind: 'magazine', id: `${ISSUE}-a1`, range: { from: 1, to: 2 } },
      { kind: 'magazine', id: `${ISSUE}-a1`, text: 'Texte' }, { kind: 'magazine', id: `${ISSUE}-a1`, title: 'Titre' }, { kind: 'textbook', id: 'book-xyz', pages: [1] }]) expect(() => validateMaterialInput(bad)).toThrow()
  })
  it('grades an OCR magazine by self-assessment and records an attempt on it', async () => {
    await magazine(SCANNED, 'ocr')
    const result = await materialQuestions({ kind: 'magazine', id: `${SCANNED}-a1` }, options())
    expect(result).toMatchObject({ status: 'ready', accuracy: 'ocr', material: { kind: 'magazine', id: `${SCANNED}-a1`, range: { unit: 'character' } } })
    expect(result.questions.every((q) => q.grading === 'self')).toBe(true)
    const question = result.questions[0]
    const attempt = await submitMaterialAttempt({ groupId: result.groupId, questionId: question.id, sessionId: 's-1', answer: '0', selfAssessment: 'understood' }, { directory: learn, booksDirectory: books })
    expect(attempt).toMatchObject({ material: { kind: 'magazine', id: `${SCANNED}-a1` }, grading: 'self', selfAssessment: 'understood' })
  })
  it('grades a text-layer magazine automatically', async () => {
    await magazine()
    const result = await materialQuestions({ kind: 'magazine', id: `${ISSUE}-a1` }, options())
    expect(result.questions.filter((q) => q.kind !== 'rewrite').every((q) => q.grading === 'auto')).toBe(true)
  })
  it('reads 1–2 pages of an imported textbook within its page count; an OCR one is self-assessed throughout', async () => {
    await method()
    const text = await materialQuestions({ kind: 'textbook', id: METHOD, pages: [2, 3] }, options())
    expect(text).toMatchObject({ status: 'ready', accuracy: 'original', material: { kind: 'textbook', id: METHOD, pages: [2, 3], range: { unit: 'page', from: 2, to: 3 } } })
    expect(text.questions.filter((q) => q.kind !== 'rewrite').every((q) => q.grading === 'auto')).toBe(true)
    await expect(prepareMaterial({ kind: 'textbook', id: METHOD, pages: [3, 4] }, options())).rejects.toMatchObject({ statusCode: 400 })
    expect(() => validateMaterialInput({ kind: 'textbook', id: METHOD, pages: [2, 4] })).toThrow()
    await method('ocr')
    const scanned = await materialQuestions({ kind: 'textbook', id: METHOD, pages: [2, 3] }, options())
    expect(scanned.accuracy).toBe('ocr')
    expect(scanned.questions.every((q) => q.grading === 'self')).toBe(true)
  })
})

describe('仿写和口语题 from imported books', () => {
  const setup = () => ({ directory: learn, booksDirectory: books, level: 'A1', provider: { complete: vi.fn(async () => response(promptFixture())) } })
  it.each([
    ['literature', { kind: 'literature', id: NOVEL, range: { from: 1, to: 2 } }, `/library/literature/${NOVEL}?paragraph=0`, 'literature'],
    ['magazine', { kind: 'magazine', id: `${ISSUE}-a1` }, `/library/magazines/${ISSUE}-a1`, 'magazine'],
  ])('makes writing and speaking prompts from an imported %s', async (_name, input, returnTo, kind) => {
    await novel(); await magazine()
    const result = await materialPrompts(input, setup())
    expect(result).toMatchObject({ status: 'ready', returnTo })
    expect(result.prompts.map((p) => p.sourceRef.kind)).toEqual([kind, kind])
    expect(await readMaterialPrompt(result.prompts[0].id, { directory: learn })).toMatchObject({ returnTo, material: { kind: input.kind, id: input.id } })
  })
  it('keeps textbook pages to reading questions', async () => {
    await method()
    await expect(materialPrompts({ kind: 'textbook', id: METHOD, pages: [2] }, setup())).rejects.toThrow('只提供阅读练习题')
  })
})

describe('阶梯任务 materials from imported books', () => {
  const stage = { level: 'B1' }
  const empty = async () => { const dir = join(root, 'no-literature'); await mkdir(dir, { recursive: true }); return dir }
  it('lists organised literature sections and magazine articles at the stage level, and only when 书库 is named', async () => {
    await novel('B1'); await magazine(ISSUE, 'text', 'B1', 2); await magazine(SCANNED, 'ocr', 'B1')
    const literatureRoot = await empty()
    expect(await taskReadingCatalogue({ stage, literatureRoot, magazineIndex: { issues: [] } })).toEqual([])
    const catalogue = await taskReadingCatalogue({ stage, literatureRoot, magazineIndex: { issues: [] }, booksDirectory: books })
    expect(catalogue.map((m) => [m.kind, m.id])).toEqual([['magazine', `${ISSUE}-a1`], ['magazine', `${ISSUE}-a2`], ['magazine', `${SCANNED}-a1`], ['literature', NOVEL]])
    expect(catalogue.find((m) => m.kind === 'literature')).toMatchObject({ range: { from: 1, to: 2 }, textSource: 'text' })
    // Articles are filtered by level later (eligibleTaskReadings), as for Cahiers; literature is chosen by level here.
    expect((await taskReadingCatalogue({ stage: { level: 'B2' }, literatureRoot, magazineIndex: { issues: [] }, booksDirectory: books })).filter((m) => m.kind === 'literature')).toEqual([])
    const context = { stage, records: { reading: [], materialAttempts: [], pruning: [] }, events: [], usage: [] }
    // OCR issues stay out, like scanned Cahiers.
    expect(eligibleTaskReadings(catalogue, context).map((m) => m.id)).not.toContain(`${SCANNED}-a1`)
    const pair = selectTaskPair(catalogue, context)
    // B1 prefers a « courrier » section first, as for Cahiers.
    expect(pair).toMatchObject({ pairing: 'same-issue', materials: [{ kind: 'magazine', id: `${ISSUE}-a2`, issueId: ISSUE, section: 'COURRIER' }, { kind: 'magazine', id: `${ISSUE}-a1` }] })
    expect(taskMaterialInput(pair.materials[0])).toEqual({ kind: 'magazine', id: `${ISSUE}-a2` })
    expect(taskMaterialLink(pair.materials[0])).toBe(`/library/magazines/${ISSUE}-a2`)
    expect(taskMaterialLink({ kind: 'literature', id: NOVEL, range: { from: 1, to: 2 } })).toBe(`/library/literature/${NOVEL}?from=1&to=2`)
  })
  it('counts an opened article, a read section and a withdrawn book as no longer unseen', async () => {
    await novel('B1'); await magazine(ISSUE, 'text', 'B1', 2)
    const catalogue = await taskReadingCatalogue({ stage, literatureRoot: await empty(), magazineIndex: { issues: [] }, booksDirectory: books })
    await recordTaskMaterialOpen(learn, `${ISSUE}-a1`, new Date('2026-11-26T09:00:00Z'))
    const usage = (await readFile(join(learn, 'material-usage.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    expect(usage).toEqual([expect.objectContaining({ type: 'opened', kind: 'magazine', id: `${ISSUE}-a1` })])
    const records = { reading: [{ docId: NOVEL, from: 1, to: 2 }], materialAttempts: [], pruning: [] }
    expect(eligibleTaskReadings(catalogue, { stage, records, events: [], usage }).map((m) => m.id)).toEqual([`${ISSUE}-a2`])
    const withdrawn = { ...records, pruning: [{ id: 'd1', action: 'withdraw', object: { kind: 'magazine', id: ISSUE } }] }
    expect(eligibleTaskReadings(catalogue, { stage, records: withdrawn, events: [], usage: [] }).map((m) => m.id)).toEqual([])
  })
})

describe('今天的阅读 routes for imported books', () => {
  const routes = (decisions = []) => createImportedReadingRoutes({ learnDirectory: () => learn, decisions: async () => decisions, booksDirectory: books })
  const get = (handler, path) => handler({ method: 'GET' }, new URL(`http://localhost${path}`))
  it('lists organised literature without its text', async () => {
    expect(await importedLiteratureSummaries({ directory: books })).toEqual([])
    await novel('B1')
    const { status, payload } = await get(routes(), '/api/library/imported/literature')
    expect(status).toBe(200)
    expect(payload.books).toEqual([{ id: NOVEL, title: 'Les lanternes inventées', author: 'Autrice inventée', format: 'txt', level: 'B1', textSource: 'text', processedAt: '2026-11-26T08:00:00.000Z', paragraphCount: 2,
      chapters: [{ title: 'Chapitre premier', from: 1, to: 2 }] }])
    expect(JSON.stringify(payload)).not.toContain(paragraphs[0])
  })
  it('rotates a daily imported article, skips withdrawn issues, and records an open only when not a preview', async () => {
    await expect(dailyImportedMagazineArticle('2026-11-26', [], { directory: books })).rejects.toMatchObject({ statusCode: 404 })
    await magazine(ISSUE, 'text', 'B1', 2)
    const days = await Promise.all(['2026-11-26', '2026-11-27'].map((date) => dailyImportedMagazineArticle(date, [], { directory: books })))
    expect(new Set(days.map((day) => day.article.id)).size).toBe(2)
    expect(days[0].link).toBe(`/library/magazines/${days[0].article.id}`)
    const preview = await get(routes(), '/api/library/imported/magazines/daily?date=2026-11-26&preview=1')
    expect(preview.status).toBe(200)
    await expect(readFile(join(learn, 'material-usage.jsonl'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    await get(routes(), '/api/library/imported/magazines/daily?date=2026-11-26')
    expect(await readFile(join(learn, 'material-usage.jsonl'), 'utf8')).toContain(preview.payload.article.id)
    const withdrawn = await get(routes([{ id: 'd1', action: 'withdraw', object: { kind: 'magazine', id: ISSUE } }]), '/api/library/imported/magazines/daily?date=2026-11-26')
    expect(withdrawn).toMatchObject({ status: 404, payload: { error: expect.stringContaining('杂志文章') } })
    expect(await get(routes(), '/api/library/imported/magazines/daily?date=today')).toMatchObject({ status: 400 })
  })
  it('opens an imported article (recording it for 阶梯任务) and answers 404 once the book is deleted', async () => {
    await magazine()
    const opened = await get(routes(), `/api/library/imported/magazines/article?id=${ISSUE}-a1`)
    expect(opened).toMatchObject({ status: 200, payload: { article: { id: `${ISSUE}-a1` } } })
    expect(await readFile(join(learn, 'material-usage.jsonl'), 'utf8')).toContain(`${ISSUE}-a1`)
    await rm(join(books, `${ISSUE}.json`))
    expect(await get(routes(), `/api/library/imported/magazines/article?id=${ISSUE}-a1`)).toEqual({ status: 404, payload: { error: '这本书已不在书库里。' } })
    expect(await get(routes(), '/api/library/imported/elsewhere')).toMatchObject({ status: 404 })
    expect(await get(routes(), '/api/library/other')).toBeUndefined()
  })
})

describe('例句 from a deleted book', () => {
  it('keeps the example and its label, marked as from a removed book', async () => {
    await novel()
    const example = (id) => ({ exampleId: `ex-${id}`, sourceRef: { kind: 'literature', id, label: 'Les lanternes inventées', paragraph: 1 } })
    const state = { examples: [example(NOVEL), example('daudet-chevre'), { ...example(`${ISSUE}-a1`), sourceRef: { kind: 'magazine', id: `${ISSUE}-a1`, label: 'Article inventé 1' } }], daily: {} }
    const marked = await markRemovedSources(state, books)
    expect(marked.examples.map((item) => Boolean(item.sourceRemoved))).toEqual([false, false, true])
    await rm(join(books, `${NOVEL}.json`))
    const later = await markRemovedSources(state, books)
    expect(later.examples[0]).toMatchObject({ sourceRemoved: true, sourceRef: { label: 'Les lanternes inventées' } })
    expect(later.examples[1].sourceRemoved).toBeUndefined()
  })
})
