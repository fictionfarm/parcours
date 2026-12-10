import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { materialPrompts, cleanMaterialPrompts, readMaterialPrompt, MATERIAL_PROMPTS_VERSION, sentenceCount } from './materialPrompts.mjs'
import { materialQuestionsKey, prepareMaterial, writeMaterialCache } from './materialQuestions.mjs'
import { createCodexConnection } from './codex.mjs'
import { createLearnStore, validateWriting, validateSpeaking } from './learn.mjs'
import { response } from '../tests/fixtures/materialQuestions.mjs'
import { loadPhase8bMaterial, promptFixture, rfiPageUrl } from '../tests/fixtures/materialPrompts.mjs'
vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn() }))
let directory
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'material-prompts-test-')); vi.clearAllMocks() })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })
const input = { kind: 'literature', id: 'invented', range: { from: 1, to: 2 } }
const setup = (overrides = {}) => ({ directory, level: 'A1', loadMaterial: loadPhase8bMaterial, provider: { complete: vi.fn(async () => response(promptFixture())) }, ...overrides })
it.each([input, { kind: 'cahiers', id: 'article-a' }, { kind: 'rfi', pageUrl: rfiPageUrl }])('caches and reads two verified prompts for $kind without sending on cache lookup', async (input) => {
  const options = setup()
  expect(await materialPrompts(input, { ...options, cacheOnly: true })).toMatchObject({ status: 'empty' })
  expect(options.provider.complete).not.toHaveBeenCalled()
  const result = await materialPrompts(input, options)
  expect(result.prompts.map((prompt) => prompt.kind)).toEqual(['writing', 'speaking'])
  expect(result.prompts[0].words).toBe(40)
  expect(result.prompts[0].sourceRef.kind).toBe(input.kind === 'cahiers' ? 'magazine' : input.kind)
  // 第 1 段 is paragraph 0 in a SourceRef and in the reader's ?paragraph=, as a selection there is.
  if (input.kind === 'literature') expect(result.prompts[0].positions[0].paragraph).toBe(1)
  if (input.kind === 'literature') expect(result.prompts[0].sourceRef.paragraph).toBe(0)
  if (input.kind === 'literature') expect(result.returnTo).toBe('/library/literature/invented?paragraph=0')
  if (input.kind === 'cahiers') expect(result.prompts[0].sourceRef.page).toBe(2)
  const cached = await materialPrompts(input, { ...options, cacheOnly: true })
  expect(cached).toMatchObject({ groupId: result.groupId, cached: true })
  expect(options.provider.complete).toHaveBeenCalledTimes(1)
  const prompt = await readMaterialPrompt(result.prompts[1].id, { directory })
  expect(prompt).toMatchObject({ kind: 'speaking', evidence: promptFixture().prompts[1].evidence, returnTo: result.returnTo,
    siblingPromptId: result.prompts[0].id })
  expect(await readMaterialPrompt(result.prompts[0].id, { directory })).toMatchObject({ siblingPromptId: result.prompts[1].id })
  expect(prompt).not.toHaveProperty('text'); expect(prompt).not.toHaveProperty('audit')
  expect((await readdir(join(directory, 'private-bank/material-prompts'))).some((name) => name.endsWith('.tmp'))).toBe(false)
  const fresh = await materialPrompts({ ...input, refresh: true }, options)
  expect(fresh.groupId).not.toBe(result.groupId)
  expect(await readMaterialPrompt(result.prompts[0].id, { directory })).toMatchObject({ id: result.prompts[0].id, siblingPromptId: result.prompts[1].id })
})
it('uses saved effort and the fixed Codex model, without a checking-model request', async () => {
  await createLearnStore(directory).saveSettings({ reasoningEffort: 'medium', generationService: 'codex' })
  const provider = setup().provider
  vi.mocked(createCodexConnection).mockResolvedValue(provider)
  const checkProvider = { complete: vi.fn() }
  await materialPrompts(input, setup({ provider: undefined, checkProvider }))
  expect(createCodexConnection).toHaveBeenCalledWith('medium', undefined)
  expect(provider.complete.mock.calls[0][0].model).toBe('gpt-6-astra')
  expect(provider.complete.mock.calls[0][0].messages[0].content).toContain('40 词')
  expect(checkProvider.complete).not.toHaveBeenCalled()
})
it('rejects client source text before reading a material or invoking a model', async () => {
  const options = setup({ loadMaterial: vi.fn() })
  await expect(materialPrompts({ ...input, text: 'Do not send this.' }, options)).rejects.toThrow('不能提交正文')
  expect(options.loadMaterial).not.toHaveBeenCalled(); expect(options.provider.complete).not.toHaveBeenCalled()
})
it('uses only body evidence for OCR prompts and retains no automatic grading fields', async () => {
  const options = setup()
  const result = await materialPrompts({ kind: 'cahiers', id: 'article-b' }, options)
  expect(result.accuracy).toBe('ocr')
  expect(result.prompts.every((prompt) => prompt.grading === undefined && prompt.answer === undefined)).toBe(true)
  const material = await prepareMaterial({ kind: 'cahiers', id: 'article-b' }, { loadMaterial: async () => ({ title: 'Inventé', accuracy: 'ocr', pages: [{ page: 1, text: 'Rédacteur en chef : Camille Exemple.' }] }) })
  const raw = promptFixture(); raw.prompts.forEach((prompt) => { prompt.evidence = ['Camille Exemple.'] })
  expect(cleanMaterialPrompts(raw, material, 'A1').every((row) => row.checks.evidence && !row.checks.body && !row.checks.selected)).toBe(true)
})
it.each([1, 2])('drops %i mismatching evidence prompts without manufacturing replacements', async (count) => {
  const raw = promptFixture()
  for (let i = 0; i < count; i++) raw.prompts[i].evidence = ['Cette phrase est absente.']
  const result = await materialPrompts(input, setup({ provider: { complete: async () => response(raw) } }))
  expect(result.prompts).toHaveLength(2 - count)
  expect(result.status).toBe(count === 2 ? 'insufficient' : 'ready')
  expect(result.audit.filter((row) => !row.checks.evidence)).toHaveLength(count)
  if (count === 1) expect((await readMaterialPrompt(result.prompts[0].id, { directory })).siblingPromptId).toBeUndefined()
  if (count === 2) await expect(readdir(join(directory, 'private-bank/material-prompts'))).rejects.toMatchObject({ code: 'ENOENT' })
})
it('enforces sentence, language, angle, length and kind bounds, with exact quote positions', async () => {
  const material = await prepareMaterial(input, setup())
  const raw = promptFixture()
  const valid = cleanMaterialPrompts(raw, material, 'B2')
  expect(valid[0].prompt.words).toBe(250)
  for (const row of valid) for (const [i, position] of row.prompt.positions.entries()) expect(material.text.slice(position.start, position.end)).toBe(row.prompt.evidence[i])
  for (const fields of [{ kind: 'quiz' }, { questionFr: '只有中文' }, { questionFr: 'x'.repeat(2001) }, { explanationZh: 'French only' },
    { anglesZh: [] }, { anglesZh: ['一个', '两个'] }, { evidence: [] }, { evidence: ['Un fragment'] }, { evidence: ['Il part. Elle reste. Ils attendent. Tout finit.'] }]) {
    expect(cleanMaterialPrompts({ prompts: [{ ...raw.prompts[0], ...fields }] }, material, 'A1')[0].checks.format).toBe(false)
  }
  expect(cleanMaterialPrompts({ prompts: [raw.prompts[0], raw.prompts[0]] }, material, 'A1')[1].checks.format).toBe(false)
})
it('includes version, material, actual range, text hash and level in cache keys and invalidates stale caches', async () => {
  const options = setup()
  const result = await materialPrompts(input, options)
  const material = await prepareMaterial(input, options)
  expect(MATERIAL_PROMPTS_VERSION).toBe('material-prompts-v2')
  expect(result.cacheKey).toBe(materialQuestionsKey(material, 'A1', MATERIAL_PROMPTS_VERSION))
  expect(result.cacheKey).not.toBe(materialQuestionsKey(material, 'A1', 'material-prompts-v1'))
  for (const changed of [{ ...options, level: 'A2' }, { ...options, loadMaterial: async (input) => { const source = await loadPhase8bMaterial(input); return { ...source, paragraphs: source.paragraphs.map((text) => text + ' Fin ajoutée.') } } }]) {
    expect((await materialPrompts(input, { ...changed, cacheOnly: true })).status).toBe('empty')
  }
  const path = join(directory, 'private-bank/material-prompts', `${result.cacheKey}.json`)
  await writeMaterialCache(path, { ...result, promptVersion: 'material-prompts-v1' })
  expect((await materialPrompts(input, { ...options, cacheOnly: true })).status).toBe('empty')
  expect(options.provider.complete).toHaveBeenCalledTimes(1)
})
it('fails closed for missing, corrupt, old or unverified item cache; item reads are local only', async () => {
  const result = await materialPrompts(input, setup())
  const id = result.prompts[0].id
  const path = join(directory, 'private-bank/material-prompts/groups', `${result.groupId}.json`)
  for (const value of [{ ...result, promptVersion: 'material-prompts-v1' }, { ...result, prompts: [{ ...result.prompts[0], checks: {} }] },
    { ...result, material: undefined }, { ...result, returnTo: 'https://example.com' }, {}]) {
    await writeMaterialCache(path, value)
    await expect(readMaterialPrompt(id, { directory })).rejects.toThrow('回到材料重新出题')
  }
  await rm(path)
  await expect(readMaterialPrompt(id, { directory })).rejects.toThrow('回到材料重新出题')
  await expect(readMaterialPrompt('../../secrets', { directory })).rejects.toThrow('编号无效')
})
it('reads a group saved with 1-based paragraph links as 0-based, without asking for new prompts', async () => {
  const options = setup()
  const result = await materialPrompts(input, options)
  const legacy = { ...result, returnTo: '/library/literature/invented?paragraph=1',
    prompts: result.prompts.map((prompt) => ({ ...prompt, sourceRef: { ...prompt.sourceRef, paragraph: prompt.positions[0].paragraph } })) }
  await writeMaterialCache(join(directory, 'private-bank/material-prompts/groups', `${result.groupId}.json`), legacy)
  await writeMaterialCache(join(directory, 'private-bank/material-prompts', `${result.cacheKey}.json`), legacy)
  const cached = await materialPrompts(input, { ...options, cacheOnly: true })
  expect(cached).toMatchObject({ groupId: result.groupId, cached: true, returnTo: '/library/literature/invented?paragraph=0' })
  expect(cached.prompts.map((prompt) => prompt.sourceRef.paragraph)).toEqual(result.prompts.map((prompt) => prompt.sourceRef.paragraph))
  expect(await readMaterialPrompt(result.prompts[0].id, { directory })).toMatchObject({ returnTo: '/library/literature/invented?paragraph=0', sourceRef: result.prompts[0].sourceRef })
  expect(options.provider.complete).toHaveBeenCalledTimes(1)
})
it.each(['writing', 'speaking'])('omits a missing or invalid sibling when reading a valid %s prompt', async (kind) => {
  const options = setup()
  const result = await materialPrompts(input, options)
  const prompt = result.prompts.find((item) => item.kind === kind)
  const sibling = result.prompts.find((item) => item.kind !== kind)
  const path = join(directory, 'private-bank/material-prompts/groups', `${result.groupId}.json`)
  for (const prompts of [[prompt], [prompt, { ...sibling, checks: {} }], [prompt, { ...sibling, id: `${sibling.id}-other-group` }]]) {
    await writeMaterialCache(path, { ...result, prompts })
    expect((await readMaterialPrompt(prompt.id, { directory })).siblingPromptId).toBeUndefined()
  }
  expect(options.provider.complete).toHaveBeenCalledTimes(1)
})
it('serializes concurrent requests, cancels before saving and preserves the previous cache on failure', async () => {
  const options = setup()
  const [first, second] = await Promise.all([materialPrompts(input, options), materialPrompts(input, options)])
  expect(first.groupId).toBe(second.groupId); expect(options.provider.complete).toHaveBeenCalledTimes(1)
  const controller = new AbortController()
  options.provider.complete.mockImplementation(async () => { controller.abort(); return response(promptFixture()) })
  await expect(materialPrompts({ ...input, refresh: true }, { ...options, signal: controller.signal })).rejects.toThrow()
  const saved = JSON.parse(await readFile(join(directory, 'private-bank/material-prompts', `${first.cacheKey}.json`), 'utf8'))
  expect(saved.groupId).toBe(first.groupId)
})
it('retains old writing modes and saves material writing/speaking provenance without mainline context', async () => {
  const result = await materialPrompts(input, setup())
  const structure = { problematique: false, arguments: 1, exemples: true, connecteurs: [], conclusion: false, adviceZh: '继续练习。' }
  const base = { kind: 'piece', mode: 'material', sujetId: result.prompts[0].id, text: 'Mon texte.', words: 2, seconds: 1, provider: 'codex', corrections: [], structure, sessionId: 'writing-test', sourceRef: result.prompts[0].sourceRef }
  for (const mode of ['daily', 'exam', 'material']) expect(validateWriting({ ...base, mode }).mode).toBe(mode)
  const speaking = { kind: 'debate', documentId: result.prompts[1].id, transcript: 'Mon avis.', seconds: 0, recognized: null, structure: null, followUps: [], sessionId: 'speaking-test', sourceRef: result.prompts[1].sourceRef }
  expect(validateSpeaking(speaking).sourceRef).toEqual(speaking.sourceRef)
  const store = createLearnStore(directory)
  await store.addWriting(base); await store.addSpeaking(speaking)
  const records = await store.records()
  expect(records.writing[0]).toMatchObject(base); expect(records.speaking[0]).toMatchObject(speaking)
  expect(records.mainline).toEqual([]); expect(records.attempts).toEqual([])
})

it('does not end an evidence sentence at an upper-case abbreviation such as « M. »', () => {
  expect(sentenceCount('Là-dessus, M. Seguin emporta la chèvre dans une étable toute noire.')).toBe(1)
  expect(sentenceCount('MM. Dupont et Durand arrivent. Ils repartent.')).toBe(2)
  expect(sentenceCount('Une phrase. Deux phrases ! Trois ?')).toBe(3)
})
