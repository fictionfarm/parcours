import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { createLearnStore } from './learn.mjs'
import { cleanMaterialCandidates, materialCheckRequest, materialQuestions, materialQuestionsKey, matchMaterialQuote, prepareMaterial, submitMaterialAttempt, validateMaterialInput, writeMaterialCache, MATERIAL_PROMPT_VERSION } from './materialQuestions.mjs'
import { fixtureCandidates, loadFixtureMaterial, paragraphs, response } from '../tests/fixtures/materialQuestions.mjs'
vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn() }))
vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn() }))
const input = { kind: 'literature', id: 'fixture-material-literature', range: { from: 1, to: 2 } }
let directory
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'material-questions-test-')); vi.clearAllMocks() })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })
function options(changes = {}) {
  const provider = { complete: vi.fn(async () => response(fixtureCandidates())) }
  const checkProvider = { complete: vi.fn(async ({ messages }) => {
    const data = JSON.parse(messages[1].content)
    return response({ answers: data.questions.map(() => data.text ? 0 : 1) })
  }) }
  return { directory, level: 'A1', loadMaterial: loadFixtureMaterial, provider, checkProvider, ...changes }
}

describe('material boundaries and source matching', () => {
  it.each(['text', 'body', 'transcript', 'paragraphs', 'title', 'level', 'reasoningEffort', 'requestedRange'])('rejects client %s before loading or calling a model', async (key) => {
    const setup = options({ loadMaterial: vi.fn() })
    await expect(materialQuestions({ ...input, [key]: 'forbidden' }, setup)).rejects.toThrow('不能提交正文')
    expect(setup.loadMaterial).not.toHaveBeenCalled(); expect(setup.provider.complete).not.toHaveBeenCalled()
  })
  it.each([null, { ...input, range: { from: 0, to: 2 } }, { ...input, range: { from: 1, to: 6 } }, { ...input, id: '../escape' }, { kind: 'rfi', id: 'rfi' }, { kind: 'cahiers', id: 'x', range: {} }])('rejects invalid scope %#', (value) => expect(() => validateMaterialInput(value)).toThrow())
  it('rejects a client range over five paragraphs before reading or sending any source', async () => {
    const setup = options({ loadMaterial: vi.fn() })
    await expect(materialQuestions({ ...input, range: { from: 1, to: 6 } }, setup)).rejects.toThrow('最多 5 段')
    expect(setup.loadMaterial).not.toHaveBeenCalled(); expect(setup.provider.complete).not.toHaveBeenCalled()
    expect(validateMaterialInput({ ...input, range: { from: 1, to: 5 } }).range).toEqual({ from: 1, to: 5 })
  })
  it('matches only canonical Unicode, apostrophes and whitespace while restoring original offsets', () => {
    const text = '🎭 Elle\u00a0aime l’e\u0301cole.\n  Bonjour.'
    const match = matchMaterialQuote(text, "Elle aime l'école.")
    expect(text.slice(match.start, match.end)).toBe('Elle\u00a0aime l’e\u0301cole.')
    expect(matchMaterialQuote(text, 'Elle aime l’ecole.')).toBeUndefined()
    expect(matchMaterialQuote(text, 'elle aime l’école.')).toBeUndefined()
  })
  it('counts format, evidence, anchor and duplicate rejections separately', async () => {
    const material = await prepareMaterial(input, options())
    const candidates = fixtureCandidates().questions
    const audit = cleanMaterialCandidates({ questions: [null, { ...candidates[0], evidence: 'Absent.' }, { ...candidates[9], term: 'absent' }, candidates[0], candidates[0], { ...candidates[15], sentence: paragraphs[0] }] }, material, 'A1')
    expect(audit.map((row) => [row.checks.format, row.checks.evidence, row.checks.anchor])).toEqual([[false, false, false], [true, false, false], [true, true, false], [true, true, true], [true, true, false], [true, true, false]])
  })
  it('checks complete lexical anchors and level-specific vocabulary option languages', async () => {
    const material = await prepareMaterial(input, options())
    const vocabulary = fixtureCandidates().questions[9]
    expect(cleanMaterialCandidates({ questions: [{ ...vocabulary, term: 'ruban' }] }, material, 'A1')[0].checks.anchor).toBe(false)
    expect(cleanMaterialCandidates({ questions: [vocabulary] }, material, 'B1')[0].checks.format).toBe(false)
    expect(cleanMaterialCandidates(fixtureCandidates('B1'), material, 'B1').every((row) => row.checks.format)).toBe(true)
  })
  it('keeps answer and evidence out of both DeepSeek requests and source/title out of blind guessing', async () => {
    const material = await prepareMaterial(input, options())
    const questions = fixtureCandidates().questions.slice(0, 3)
    for (const blind of [false, true]) {
      const request = materialCheckRequest(questions, material, blind)
      expect(request.model).toBe('deepseek-flash')
      const data = JSON.parse(request.messages[1].content)
      expect(data.questions).toEqual(questions.map(({ question, options }) => ({ question, options })))
      expect(data).not.toHaveProperty('answer'); expect(data).not.toHaveProperty('evidence')
      expect(data.text).toBe(blind ? undefined : material.text)
      if (blind) {
        expect(Object.keys(data)).toEqual(['questions'])
        expect(JSON.stringify(request)).not.toContain(material.text)
        expect(JSON.stringify(request)).not.toContain(material.title)
      }
    }
  })
  it('limits articles at a complete sentence and hashes the entire source', async () => {
    const loadMaterial = async () => ({ title: 'Inventé', accuracy: 'original', pages: [{ page: 4, text: 'Une phrase inventée. '.repeat(700) }] })
    const material = await prepareMaterial({ kind: 'cahiers', id: 'article-invente' }, { loadMaterial })
    expect(material.text.length).toBeLessThanOrEqual(12_000); expect(material.text.endsWith('.')).toBe(true)
    expect(material.material.truncated).toBe(true)
    const changed = await prepareMaterial({ kind: 'cahiers', id: 'article-invente' }, { loadMaterial: async () => { const value = await loadMaterial(); value.pages[0].text += ' Fin.'; return value } })
    expect(changed.text).toBe(material.text); expect(changed.textHash).not.toBe(material.textHash)
  })
})

describe('literature context window', () => {
  const invented = (count, length = 200) => Array.from({ length: count }, (_, index) => `Paragraphe inventé ${index + 1}. `.padEnd(length, 'x'))
  const source = (paragraphs) => ({ title: 'Texte inventé', accuracy: 'original', paragraphs })
  it.each([
    [{ from: 8, to: 9 }, { from: 4, to: 9 }],
    [{ from: 2, to: 3 }, { from: 1, to: 6 }],
    [{ from: 1, to: 2 }, { from: 1, to: 6 }],
  ])('extends %j backward first, then forward only at the start', async (range, expected) => {
    const paragraphs = invented(12)
    const material = await prepareMaterial({ ...input, range }, { loadMaterial: async () => source(paragraphs) })
    expect(material.material.range).toEqual({ unit: 'paragraph', ...expected })
    expect(material.input.range).toEqual(range)
    expect(material.text).toBe(paragraphs.slice(expected.from - 1, expected.to).join('\n\n'))
    expect(material.text.length).toBeGreaterThanOrEqual(1200)
    expect(material.text.length).toBeLessThanOrEqual(3000)
    expect(material.locations.map((chunk) => chunk.paragraph)).toEqual(Array.from({ length: 6 }, (_, i) => expected.from + i))
    for (const chunk of material.locations) expect(material.text.slice(chunk.start, chunk.end)).toBe(chunk.text)
  })
  it('does not expand a section already at the minimum and stops when the document ends', async () => {
    const complete = invented(5, 599)
    const material = await prepareMaterial({ ...input, range: { from: 2, to: 3 } }, { loadMaterial: async () => source(complete) })
    expect(material.text.length).toBe(1200)
    expect(material.material.range).toEqual({ unit: 'paragraph', from: 2, to: 3 })
    const short = await prepareMaterial(input, { loadMaterial: async () => source(complete.slice(0, 2).map((p) => p.slice(0, 20))) })
    expect(short.text.length).toBe(42)
    expect(short.material.truncated).toBe(false)
    await expect(prepareMaterial({ ...input, range: { from: 2, to: 3 } }, { loadMaterial: async () => source(complete.slice(0, 2)) })).rejects.toThrow('超出')
  })
  it.each(['before', 'after'])('caps a long added paragraph %s at 3,000 characters while keeping the requested section', async (direction) => {
    const current = 'La section courante inventée.'
    const long = 'Une longue phrase inventée. '.repeat(150)
    const paragraphs = direction === 'before' ? [long, current] : [current, long]
    const range = direction === 'before' ? { from: 2, to: 2 } : { from: 1, to: 1 }
    const material = await prepareMaterial({ ...input, range }, { loadMaterial: async () => source(paragraphs) })
    expect(material.text).toHaveLength(3000)
    expect(material.text).toContain(current)
    expect(material.text).toBe(direction === 'before' ? paragraphs.join('\n\n').slice(-3000) : paragraphs.join('\n\n').slice(0, 3000))
    expect(material.material).toMatchObject({ range: { from: 1, to: 2 }, truncated: true })
    const audit = cleanMaterialCandidates({ questions: [{ ...fixtureCandidates().questions[0], evidence: current }] }, material, 'A1')
    expect(audit[0].question.position.paragraph).toBe(range.from)
    const position = audit[0].question.position
    expect(material.text.slice(position.start, position.end)).toBe(current)
  })
  it('caps an oversized original section and reports only paragraphs actually used', async () => {
    const material = await prepareMaterial({ ...input, range: { from: 1, to: 4 } }, { loadMaterial: async () => source(invented(6, 1000)) })
    expect(material.text).toHaveLength(3000)
    expect(material.material).toMatchObject({ range: { from: 1, to: 3 }, truncated: true })
    expect(material.locations.map((chunk) => chunk.paragraph)).toEqual([1, 2, 3])
  })
  it('trims the added forward paragraph when backward context was exhausted first', async () => {
    const paragraphs = ['Avant la section.', 'La section courante.', 'Longue suite inventée. '.repeat(200)]
    const material = await prepareMaterial({ ...input, range: { from: 2, to: 2 } }, { loadMaterial: async () => source(paragraphs) })
    expect(material.text).toBe(paragraphs.join('\n\n').slice(0, 3000))
    expect(material.text).toContain(paragraphs[1])
    expect(material.material.range).toEqual({ unit: 'paragraph', from: 1, to: 3 })
  })
  it('uses the actual excerpt in the cache key even when opposite expansion directions cover the same paragraphs', async () => {
    const paragraphs = ['Début court.', 'Long milieu. '.repeat(210), 'Fin courte. '.repeat(40)]
    const loadMaterial = async () => source(paragraphs)
    const prefix = await prepareMaterial({ ...input, range: { from: 2, to: 3 } }, { loadMaterial })
    const suffix = await prepareMaterial({ ...input, range: { from: 3, to: 3 } }, { loadMaterial })
    expect(prefix.text).not.toBe(suffix.text)
    expect(prefix.material.range).toEqual(suffix.material.range)
    expect(materialQuestionsKey(prefix, 'A1')).not.toBe(materialQuestionsKey(suffix, 'A1'))
  })
})

describe('generation, checking, cache and scoring', () => {
  it('keeps 3+2+1, records all steps, reads cache without models and requires explicit refresh', async () => {
    const setup = options({ onProgress: vi.fn() })
    const result = await materialQuestions(input, setup)
    expect(result.questions.map((q) => q.kind)).toEqual(['comprehension', 'comprehension', 'comprehension', 'vocabulary', 'vocabulary', 'rewrite'])
    expect(result.counts).toMatchObject({ received: 18, retained: 6, surplus: 12, answerRejected: 0, blindRejected: 0 })
    expect(setup.onProgress.mock.calls.map(([p]) => p.stage)).toEqual(['preparing', 'drafting', 'checking', 'filtering', 'saving'])
    expect(await materialQuestions(input, setup)).toMatchObject({ groupId: result.groupId, cached: true })
    expect(setup.provider.complete).toHaveBeenCalledTimes(1); expect(setup.checkProvider.complete).toHaveBeenCalledTimes(2)
    expect((await materialQuestions({ ...input, refresh: true }, setup)).groupId).not.toBe(result.groupId)
    expect(setup.provider.complete).toHaveBeenCalledTimes(2)
    const files = await readdir(join(directory, 'private-bank/material-questions'))
    expect(files.some((file) => file.endsWith('.tmp'))).toBe(false)
  })
  it('cache-only does not call either provider on a miss or invalid cache', async () => {
    const setup = options({ cacheOnly: true })
    expect(await materialQuestions(input, setup)).toMatchObject({ status: 'empty' })
    expect(setup.provider.complete).not.toHaveBeenCalled(); expect(setup.checkProvider.complete).not.toHaveBeenCalled()
  })
  it.each(['material-questions-v1', 'material-questions-v2', 'material-questions-v3'])('does not reuse %s caches or grade old groups after the prompt version upgrade', async (version) => {
    const setup = options()
    const result = await materialQuestions(input, setup)
    const material = await prepareMaterial(input, setup)
    const oldKey = materialQuestionsKey(material, 'A1', version)
    const old = { ...result, cacheKey: oldKey, promptVersion: version }
    delete old.requestedRange
    const folder = join(directory, 'private-bank/material-questions')
    await writeMaterialCache(join(folder, `${oldKey}.json`), old)
    await writeMaterialCache(join(folder, 'groups', `${result.groupId}.json`), old)
    await rm(join(folder, `${result.cacheKey}.json`))
    expect(await materialQuestions(input, { ...setup, cacheOnly: true })).toMatchObject({ status: 'empty' })
    expect(setup.provider.complete).toHaveBeenCalledTimes(1)
    await expect(submitMaterialAttempt({ groupId: result.groupId, questionId: result.questions[0].id, sessionId: 'old-cache', answer: '0' }, setup)).rejects.toThrow('核对状态')
    const next = await materialQuestions(input, setup)
    expect(MATERIAL_PROMPT_VERSION).toBe('material-questions-v4')
    expect(next.promptVersion).toBe(MATERIAL_PROMPT_VERSION)
    expect(next.groupId).not.toBe(old.groupId)
    expect(setup.provider.complete).toHaveBeenCalledTimes(2)
  })
  it.each(['original', 'ocr'])('rejects masthead/credits even under an editorial title (%s)', async (accuracy) => {
    const lines = ['Rédacteur en chef : Camille Exemple.', 'Abonnement annuel : 42 euros.', 'Imprimé en France.',
      'Dépôt légal : janvier 2026.', 'Scénario : Camille Exemple.', 'Filmographie : Film inventé.']
    const setup = options({ loadMaterial: async () => ({ title: 'Éditorial inventé', accuracy, pages: [{ page: 2, text: lines.join('\n') }] }) })
    setup.provider.complete.mockResolvedValue(response({ questions: lines.map((line, index) => ({ ...fixtureCandidates().questions[0], question: `Question ${index} ?`, evidence: line })) }))
    const result = await materialQuestions({ kind: 'cahiers', id: 'article-invente' }, setup)
    expect(result).toMatchObject({ status: 'insufficient', questions: [], counts: { contentRejected: 6, retained: 0 } })
    expect(result.audit.every((row) => row.checks.evidence && !row.checks.body)).toBe(true)
    expect(setup.checkProvider.complete).not.toHaveBeenCalled()
  })
  it('keeps narrative body eligible alongside a masthead and disallows quoting just its value', async () => {
    const source = 'Rédacteur en chef : Camille Exemple.\n' + paragraphs.join('\n\n')
    const setup = options({ loadMaterial: async () => ({ title: 'Éditorial inventé', accuracy: 'original', pages: [{ page: 2, text: source }] }) })
    const drafted = fixtureCandidates()
    drafted.questions[0] = { ...drafted.questions[0], evidence: 'Camille Exemple.' }
    setup.provider.complete.mockResolvedValue(response(drafted))
    const result = await materialQuestions({ kind: 'cahiers', id: 'article-invente' }, setup)
    expect(result).toMatchObject({ status: 'ready', counts: { contentRejected: 1, retained: 6 } })
    expect(result.questions[0].position.start).toBe(source.indexOf(result.questions[0].evidence))
  })
  it('takes saved effort and fixed models through the normal provider entry points', async () => {
    const setup = options()
    await createLearnStore(directory).saveSettings({ reasoningEffort: 'medium', generationService: 'codex' })
    vi.mocked(createCodexConnection).mockResolvedValue(setup.provider)
    vi.mocked(createReadingConnection).mockResolvedValue(setup.checkProvider)
    await materialQuestions(input, { ...setup, provider: undefined, checkProvider: undefined })
    expect(createCodexConnection).toHaveBeenCalledWith('medium', undefined, { answerTimeoutMs: undefined })
    expect(setup.provider.complete.mock.calls[0][0].model).toBe('gpt-6-astra')
    expect(createReadingConnection).toHaveBeenCalledWith(undefined, { thinking: 'disabled' })
  })
  it('drafts on the DeepSeek drafting model when chosen and checks on flash, never opening Codex', async () => {
    const setup = options()
    await createLearnStore(directory).saveSettings({ generationService: 'deepseek' })
    const fetch = vi.fn(async () => ({ json: async () => response(fixtureCandidates()) }))
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash', 'deepseek-reasoner'], fetch }
    const result = await materialQuestions(input, { ...setup, provider: undefined, generationDeps })
    expect(result.status).toBe('ready')
    expect(createCodexConnection).not.toHaveBeenCalled()
    expect(JSON.parse(fetch.mock.calls[0][2].body).model).toBe('deepseek-reasoner')
    expect(setup.checkProvider.complete.mock.calls.map(([request]) => request.model)).toEqual(['deepseek-flash', 'deepseek-flash'])
    const single = { ...generationDeps, listModels: async () => ['deepseek-flash'] }
    await expect(materialQuestions({ ...input, refresh: true }, { ...setup, provider: undefined, generationDeps: single })).rejects.toThrow('两个不同模型')
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('drops disagreement and blind hits, retaining a smaller set instead of backfilling', async () => {
    const setup = options()
    setup.checkProvider.complete.mockImplementation(async ({ messages }) => {
      const data = JSON.parse(messages[1].content)
      return response({ answers: data.questions.map((_, i) => data.text ? i < 9 ? 0 : -1 : i < 7 ? 0 : 1) })
    })
    const result = await materialQuestions(input, setup)
    expect(result.counts).toMatchObject({ answerRejected: 6, blindRejected: 7, retained: 3 })
    expect(result.questions.filter((q) => q.grading === 'auto')).toHaveLength(2)
  })
  it('rejects every forced blind guess that lands on the key, as in blind listening', async () => {
    const setup = options()
    setup.checkProvider.complete.mockImplementation(async ({ messages }) => {
      const data = JSON.parse(messages[1].content)
      return response({ answers: data.questions.map((_, index) => data.text ? 0 : index % 3) })
    })
    const result = await materialQuestions(input, setup)
    // Fixture keys are all 0: blind indices 0, 3, 6 (comprehension) hit them. Word-meaning questions are not guessed.
    expect(result.counts).toMatchObject({ blindRejected: 3, retained: 6 })
    expect(result.audit.slice(0, 3).map((row) => ({ blind: row.answers.blind, check: row.checks.blind }))).toEqual([
      { blind: 0, check: 'rejected' }, { blind: 1, check: 'passed' }, { blind: 2, check: 'passed' },
    ])
    expect(result.audit[1].checks.selected).toBe(true)
    const [request, , schema] = setup.checkProvider.complete.mock.calls[1]
    expect(schema.properties.answers.items).toEqual({ type: 'integer', minimum: 0, maximum: 2 })
    expect(request.messages[0].content).not.toMatch(/sure|把握/u)
  })
  it.each([null, -1, 3, 0.5, '0', { answer: 0 }])('fails closed for an invalid blind answer %j', async (guess) => {
    const audit = []
    const setup = options({ onAudit: (rows) => audit.push(...rows) })
    setup.checkProvider.complete.mockImplementation(async ({ messages }) => {
      const data = JSON.parse(messages[1].content)
      return response({ answers: data.questions.map(() => data.text ? 0 : guess) })
    })
    await expect(materialQuestions(input, setup)).rejects.toThrow('盲猜过滤没有完成')
    expect(audit[0].checks).toMatchObject({ answer: 'passed', blind: 'failed', selected: false })
    await expect(readdir(join(directory, 'private-bank/material-questions'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('returns an uncached retry message if fewer than two checked choices survive', async () => {
    const setup = options({ checkProvider: { complete: vi.fn(async ({ messages }) => {
      const data = JSON.parse(messages[1].content)
      // The answer check disagrees with every key (all 0): nothing is left, word-meaning questions included.
      return response({ answers: data.questions.map(() => data.text ? 1 : 0) })
    }) } })
    const result = await materialQuestions(input, setup)
    expect(result).toMatchObject({ status: 'insufficient', questions: [], counts: { answerRejected: 15 } })
    expect(result.message).toContain('可以重试')
    await expect(readdir(join(directory, 'private-bank/material-questions'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('retains verified OCR choices for self-assessment and never auto-grades them', async () => {
    const setup = options()
    const result = await materialQuestions({ kind: 'cahiers', id: 'article-b' }, setup)
    expect(result.status).toBe('ready'); expect(result.questions.every((q) => q.grading === 'self')).toBe(true)
    const submission = { groupId: result.groupId, questionId: result.questions[0].id, sessionId: 'test-ocr', answer: '0' }
    await expect(submitMaterialAttempt(submission, setup)).rejects.toThrow()
    const saved = await submitMaterialAttempt({ ...submission, selfAssessment: 'again' }, setup)
    expect(saved.selfAssessment).toBe('again'); expect(saved).not.toHaveProperty('correct')
  })
  it('keys include version, id, kind, range, text hash, accuracy and level', async () => {
    const material = await prepareMaterial(input, options())
    const base = materialQuestionsKey(material, 'A1')
    expect(materialQuestionsKey(material, 'A2')).not.toBe(base)
    expect(materialQuestionsKey(material, 'A1', 'next')).not.toBe(base)
    for (const changed of [{ ...material, textHash: 'different' }, { ...material, accuracy: 'ocr' }, ...['id', 'kind', 'range'].map((field) => ({ ...material, material: { ...material.material, [field]: 'different' } }))]) expect(materialQuestionsKey(changed, 'A1')).not.toBe(base)
  })
  it('writes atomically, leaves the old cache on cancellation and removes temporary files', async () => {
    const path = join(directory, 'cache.json')
    await writeMaterialCache(path, { previous: true })
    const controller = new AbortController(); controller.abort()
    await expect(writeMaterialCache(path, { previous: false }, controller.signal)).rejects.toThrow()
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ previous: true })
    expect(await readdir(directory)).toEqual(['cache.json'])
  })
  it('serializes simultaneous generation and never caches provider failures', async () => {
    const setup = options()
    const [first, second] = await Promise.all([materialQuestions(input, setup), materialQuestions(input, setup)])
    expect(first.groupId).toBe(second.groupId); expect(setup.provider.complete).toHaveBeenCalledTimes(1)
    setup.checkProvider.complete.mockRejectedValue(new Error('private request content'))
    await expect(materialQuestions({ ...input, refresh: true }, setup)).rejects.toThrow('答案核对没有完成')
    expect((await materialQuestions(input, setup)).groupId).toBe(first.groupId)
  })
  it('does not surface source-bearing provider errors or cache an aborted generation', async () => {
    const setup = options()
    await createLearnStore(directory).saveSettings({ generationService: 'codex' })
    setup.provider.complete.mockRejectedValue(new Error('private source excerpt must stay private'))
    await expect(materialQuestions(input, setup)).rejects.toThrow('Codex 没有返回完整')
    const controller = new AbortController()
    setup.provider.complete.mockImplementation(async () => { controller.abort(); return response(fixtureCandidates()) })
    await expect(materialQuestions(input, { ...setup, signal: controller.signal })).rejects.toThrow()
    expect(setup.checkProvider.complete).not.toHaveBeenCalled()
    await expect(readdir(join(directory, 'private-bank/material-questions'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('grades persisted groups on the server, is retry-idempotent, and isolates mainline records', async () => {
    const setup = options(), result = await materialQuestions(input, setup)
    const submission = { groupId: result.groupId, questionId: result.questions[0].id, sessionId: 'session-test', answer: '1' }
    const saved = await submitMaterialAttempt(submission, setup)
    expect(saved).toMatchObject({ correct: false, grading: 'auto', material: { range: { from: 1, to: 2 } } })
    expect(await submitMaterialAttempt(submission, setup)).toEqual(saved)
    await expect(submitMaterialAttempt({ ...submission, correct: true }, setup)).rejects.toThrow()
    const records = await createLearnStore(directory).records()
    expect(records.materialAttempts).toEqual([saved]); expect(records.attempts).toEqual([]); expect(records.mainline).toEqual([])
    const cachedPath = join(directory, 'private-bank/material-questions/groups', `${result.groupId}.json`)
    result.questions[0].checks.answer = 'rejected'; await writeFile(cachedPath, JSON.stringify(result))
    await expect(submitMaterialAttempt(submission, setup)).rejects.toThrow('核对状态')
  })
  it('grades expanded ranges over five paragraphs using the saved original request and reuses their cache', async () => {
    const source = { title: 'Longue histoire inventée', accuracy: 'original', paragraphs: [...paragraphs, ...Array.from({ length: 12 }, (_, i) => `Suite inventée ${i}. `.padEnd(100, 'x'))] }
    const loadMaterial = vi.fn(async () => source)
    const setup = options({ loadMaterial })
    const request = { ...input, range: { from: 7, to: 8 } }
    const result = await materialQuestions(request, setup)
    expect(result.requestedRange).toEqual(request.range)
    expect(result.material.range.to - result.material.range.from).toBeGreaterThanOrEqual(5)
    expect(result.material.range).not.toEqual({ unit: 'paragraph', ...request.range })
    const material = await prepareMaterial(request, setup)
    expect(result.cacheKey).toBe(materialQuestionsKey(material, 'A1'))
    expect(materialQuestionsKey({ ...material, material: { ...material.material, range: { unit: 'paragraph', ...request.range } } }, 'A1')).not.toBe(result.cacheKey)
    expect(await materialQuestions(request, { ...setup, cacheOnly: true })).toMatchObject({ cached: true, groupId: result.groupId, material: result.material })
    expect(setup.provider.complete).toHaveBeenCalledTimes(1)
    const submission = { groupId: result.groupId, questionId: result.questions[0].id, sessionId: 'expanded', answer: '0' }
    const saved = await submitMaterialAttempt(submission, setup)
    expect(saved).toMatchObject({ correct: true, material: { range: result.material.range } })
    expect(loadMaterial).toHaveBeenLastCalledWith(expect.objectContaining({ range: request.range }))
    expect((await createLearnStore(directory).records()).materialAttempts).toEqual([saved])
    source.paragraphs[0] += ' Modification inventée.'
    await expect(submitMaterialAttempt(submission, setup)).rejects.toThrow('核对状态')
  })
})
