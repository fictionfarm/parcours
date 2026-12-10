// @vitest-environment node
// 书库 › AI 整理 with a model picked for one run (AI 侧栏), and the Édito refusals at import and at 整理.
// Every text and file is made up for the test; the DeepSeek transport is a stand-in, nothing is sent anywhere.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAiModels } from './aiChat.mjs'
import { createClaudeConnection } from './claude.mjs'
import { createEditoGuard, EDITO_FILE_REFUSED } from './editoGuard.mjs'
import { createGenerationConnection } from './generationProvider.mjs'
import { processBook, processOverride, processPreview } from './libraryProcessing.mjs'
import { createUploadedBookRoutes, createUploadedBooks } from './uploadedBooks.mjs'

const made = [], servers = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve))
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true })
})
const temp = () => { const root = mkdtempSync(join(tmpdir(), 'parcours-library-model-')); made.push(root); return root }

const body = (n) => `Phrase ${n} : Claire marche dans la ville et regarde les passants qui rentrent chez eux le soir.`
const NOVEL = Array.from({ length: 60 }, (_, index) => body(index + 1))
NOVEL[0] = 'Le Départ de Claire'; NOVEL[1] = 'Auteur Inventé'; NOVEL[2] = 'Chapitre premier'
const GOOD = { title: 'Le Départ de Claire', author: 'Auteur Inventé', level: 'B1', levelReasonZh: '句子短。', remove: [1, 2, 3], chapters: [{ start: 3, title: 'Chapitre premier' }] }

/** DeepSeek stand-ins: the account's model list and a chat/completions that answers GOOD; every request is kept. */
function deepSeekDeps() {
  const requests = []
  const fetch = vi.fn(async (path, credential, init) => {
    requests.push(JSON.parse(init.body))
    return { json: async () => ({ choices: [{ message: { content: JSON.stringify(GOOD) }, finish_reason: 'stop' }] }) }
  })
  const listModels = async () => ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-reasoner']
  return { requests, fetch, getCredential: async () => ({ key: 'fake-key' }), listModels }
}
function libraryStore(directory, deps, extra = {}) {
  const aiModels = createAiModels({ deepseek: { getCredential: deps.getCredential, listModels: deps.listModels } })
  return createUploadedBooks({ directory, ocr: false, now: () => new Date('2026-12-04T08:00:00Z'), settings: async () => ({ generationService: 'claude' }),
    generation: { generationDeps: { getCredential: deps.getCredential, listModels: deps.listModels, fetch: deps.fetch } }, aiModels, ...extra })
}
async function importNovel(store, title = 'livre') {
  const record = { id: `book-${createHash('sha256').update(NOVEL.join('\n')).digest('hex').slice(0, 16)}`, kind: 'literature', title, author: '', format: 'txt',
    importedAt: '2026-12-04T08:00:00.000Z', textSource: 'text', paragraphs: NOVEL }
  await store.writeRecord(record)
  return record
}
async function serve(store) {
  const routes = createUploadedBookRoutes(store)
  const server = createServer(async (request, response) => { if (!await routes(request, new URL(request.url, 'http://127.0.0.1'), response)) { response.writeHead(404); response.end() } })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  return `http://127.0.0.1:${server.address().port}`
}

describe('AI 整理 with a model picked for this run', () => {
  it('checks the pick: a known service, a listed model, never the checking model', async () => {
    const store = libraryStore(temp(), deepSeekDeps())
    expect(await processOverride(store, {})).toBeUndefined()
    await expect(processOverride(store, { service: 'deepseek', model: 'deepseek-flash' })).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('两个不同的模型') })
    await expect(processOverride(store, { service: 'deepseek', model: 'deepseek-imaginaire' })).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('deepseek-imaginaire') })
    await expect(processOverride(store, { service: 'mistral', model: 'x' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(processOverride(store, { service: 'deepseek' })).rejects.toMatchObject({ statusCode: 400 })
    expect(await processOverride(store, { service: 'deepseek', model: 'deepseek-reasoner' })).toEqual({ service: 'deepseek', model: 'deepseek-reasoner' })
  })

  it('names the service and model in the preview, drafts with that model, and sends again when the model changes', async () => {
    const deps = deepSeekDeps()
    const store = libraryStore(temp(), deps)
    const book = await importNovel(store)
    const reasoner = await processOverride(store, { service: 'deepseek', model: 'deepseek-reasoner' })
    const preview = await processPreview(store, book.id, reasoner)
    expect(preview.sends).toMatchObject({ service: 'deepseek', model: 'deepseek-reasoner' })
    expect(preview.sends.text).toMatch(/^会发送给 DeepSeek 的 deepseek-reasoner：/u)
    // Without a pick: 设置's service (Claude here), as before.
    expect((await processPreview(store, book.id)).sends.text).toMatch(/^会发送给 Claude：/u)

    const first = await processBook(store, book.id, { override: reasoner })
    expect(first.processed).toMatchObject({ service: 'deepseek', model: 'deepseek-reasoner' })
    expect(deps.requests.map((request) => request.model)).toEqual(['deepseek-reasoner'])
    await processBook(store, book.id, { override: reasoner })
    expect(deps.requests).toHaveLength(1) // same model: the checked answer is in the cache
    const pro = await processOverride(store, { service: 'deepseek', model: 'deepseek-v4-pro' })
    const second = await processBook(store, book.id, { override: pro })
    expect(second.processed.model).toBe('deepseek-v4-pro')
    expect(deps.requests.map((request) => request.model)).toEqual(['deepseek-reasoner', 'deepseek-v4-pro'])
  })

  it('answers 400 over HTTP for the checking model, and accepts an empty body as before', async () => {
    const deps = deepSeekDeps()
    const store = libraryStore(temp(), deps, { settings: async () => ({ generationService: 'deepseek' }) })
    const book = await importNovel(store)
    const base = await serve(store)
    const refused = await fetch(`${base}/api/library/books/${book.id}/process`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service: 'deepseek', model: 'deepseek-flash' }) })
    expect(refused.status).toBe(400)
    expect((await refused.json()).error).toContain('两个不同的模型')
    const preview = await fetch(`${base}/api/library/books/${book.id}/process?service=deepseek&model=deepseek-v4-pro`)
    expect((await preview.json()).sends.text).toContain('DeepSeek 的 deepseek-v4-pro')
    const run = await fetch(`${base}/api/library/books/${book.id}/process`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
    const lines = (await run.text()).trim().split('\n').map((line) => JSON.parse(line))
    expect(lines.at(-1)).toMatchObject({ type: 'result', result: { processed: { service: 'deepseek', model: 'deepseek-v4-pro' } } })
  })
})

describe('generation connections on a chosen model', () => {
  it('drafts on the chosen Claude model and checks each call against it', async () => {
    const stream = vi.fn(() => ({ finalMessage: async () => ({ model: 'claude-sonnet-4-5', stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] }) }))
    const deps = { readKey: async () => 'fake-claude-key-0123456789', createClient: () => ({ messages: { stream } }) }
    const { connection, model } = await createGenerationConnection({ service: 'claude', model: 'claude-sonnet-4-5', effort: 'high' }, { claude: deps })
    expect(model).toBe('claude-sonnet-4-5')
    await connection.complete({ model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'x' }] })
    // An older model takes neither adaptive thinking nor effort: neither is sent.
    expect(stream.mock.calls[0][0]).toMatchObject({ model: 'claude-sonnet-4-5' })
    expect(stream.mock.calls[0][0]).not.toHaveProperty('thinking')
    expect(stream.mock.calls[0][0]).not.toHaveProperty('output_config')
    await expect(connection.complete({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow('claude-sonnet-4-5')
    const fixed = await createClaudeConnection({ effort: 'high' }, deps)
    await fixed.complete({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'x' }] })
    expect(stream.mock.calls[1][0]).toMatchObject({ model: 'claude-opus-5-5', thinking: { type: 'adaptive' }, output_config: { effort: 'high' } })
  })

  it('passes the chosen model to Codex and keeps the old call without one', async () => {
    const createCodexConnection = vi.fn(async () => ({ model: 'x', complete: async () => ({}) }))
    expect((await createGenerationConnection({ service: 'codex', model: 'gpt-test', effort: 'low', codexOptions: { answerTimeoutMs: 5 } }, { createCodexConnection })).model).toBe('gpt-test')
    expect(createCodexConnection.mock.calls[0][2]).toEqual({ answerTimeoutMs: 5, model: 'gpt-test' })
    await createGenerationConnection({ service: 'codex', effort: 'low' }, { createCodexConnection })
    expect(createCodexConnection.mock.calls[1]).toHaveLength(2)
    await expect(createGenerationConnection({ service: 'deepseek', model: 'deepseek-flash' }, {})).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('Édito is refused by 书库', () => {
  function setupEdito() {
    const root = temp()
    const library = join(root, 'Edito B2')
    mkdirSync(library)
    const fake = Buffer.from('Un faux texte de manuel, inventé pour ce test, qui tient lieu de fichier.\n\nDeuxième paragraphe inventé.\n')
    writeFileSync(join(library, 'faux.txt'), fake)
    const editoGuard = createEditoGuard({ editoRoots: () => [library] })
    return { root, fake, editoGuard }
  }

  it('at import: by file name or by identical content, with nothing stored', async () => {
    const { root, fake, editoGuard } = setupEdito()
    const directory = join(root, 'books')
    const store = libraryStore(directory, deepSeekDeps(), { editoGuard })
    await expect(store.importBook(Buffer.from('Un roman inventé.\n\nAvec deux paragraphes.\n'), 'Édito B2 corrigés.txt')).rejects.toMatchObject({ statusCode: 400, message: EDITO_FILE_REFUSED })
    await expect(store.importBook(Buffer.from(fake), 'notes.txt')).rejects.toMatchObject({ statusCode: 400, message: EDITO_FILE_REFUSED })
    expect(readdirSync(root)).not.toContain('books')
    const base = await serve(store)
    const response = await fetch(`${base}/api/library/books`, { method: 'POST', headers: { 'X-Parcours-File-Name': encodeURIComponent('EDITO.txt') }, body: 'Un texte.' })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: EDITO_FILE_REFUSED })
  })

  it('at 整理: a book imported before the check is refused by its title or recorded hash, before anything is sent', async () => {
    const { root, fake, editoGuard } = setupEdito()
    const deps = deepSeekDeps()
    const store = libraryStore(join(root, 'books'), deps, { editoGuard })
    const named = await importNovel(store, 'Édito B2 · leçon')
    await expect(processPreview(store, named.id)).rejects.toMatchObject({ statusCode: 400, message: EDITO_FILE_REFUSED })
    await expect(processBook(store, named.id)).rejects.toMatchObject({ statusCode: 400 })
    await store.writeRecord({ ...named, title: 'livre', source: { fileName: 'notes.txt', sha256: createHash('sha256').update(fake).digest('hex'), bytes: fake.length } })
    const base = await serve(store)
    const response = await fetch(`${base}/api/library/books/${named.id}/process`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
    expect(response.status).toBe(400)
    expect(deps.fetch).not.toHaveBeenCalled()
  })
})
