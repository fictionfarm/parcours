// @vitest-environment node
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWordsStore } from './words.mjs'
import { organizeFrhelperBatch } from './frhelperOrganize.mjs'
import { validateWordInput, validateWordRecord } from '../src/learn/words.mjs'

const examples = JSON.parse(readFileSync(new URL('../tests/fixtures/frhelper-review2.json', import.meta.url), 'utf8'))
const at = '2026-10-23T00:00:00.000Z'
const directories = []
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'parcours-frhelper-test-'))
  directories.push(directory)
  return { directory, store: createWordsStore(directory) }
}
afterEach(async () => { await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })
const csv = (rows) => '#,单词,星标,音标,释义\n' + rows.map((row, index) => [String(index + 1), row.word, row.starred ? '★' : '', row.ipa ? `[${row.ipa}]` : '', row.definition]
  .map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\n')
const generated = (row) => examples.find((entry) => entry.row.word === row.word)?.result ?? {
  word: row.word, kind: 'word', lemma: row.word, partOfSpeech: '阳性名词', gender: 'm', meaningZh: '测试物', alsoVerbFormOf: null,
}
const organize = (modify = (items) => items) => vi.fn((rows, options) => organizeFrhelperBatch(rows, { ...options, provider: {
  complete: async () => ({ choices: [{ message: { content: JSON.stringify({ items: modify(rows.map(generated)) }) } }] }),
} }))
const sampleRows = (length) => Array.from({ length }, (_, index) => ({ word: `mot-${index}`, definition: 'n. m. 测试物', ipa: '', starred: false }))
const legacy = (row, changes) => validateWordRecord({ ...validateWordInput({ lemma: row.word, ipa: row.ipa, starred: row.starred,
  forms: [{ form: row.word, context: '', source: 'frhelper', at }], frhelper: { definition: row.definition } }), id: `old-${row.word}`, createdAt: at, updatedAt: at, ...changes })

describe('batched import and legacy repair', () => {
  it('roundtrips all five reviewed examples, keeps nouns/adjectives independent and keeps Chinese kind with a French lemma', async () => {
    const { directory, store } = await fixture()
    const result = await store.importFrhelper(csv(examples.map((entry) => entry.row)), { organize: organize() })
    expect(result).toMatchObject({ added: 5, merged: 0, skipped: 0, fallback: 0, completedBatches: [1], failedBatches: [] })
    const words = await createWordsStore(directory).words()
    for (const { row, result: organized } of examples) {
      const entry = words.find((word) => word.forms.some((form) => form.form === row.word))
      const { word, ...expected } = organized
      expect(entry).toMatchObject(expected)
      expect(entry.frhelper.imports[0]).toMatchObject({ word, quality: 'ai' })
    }
    expect(words.some((word) => word.lemma === 'courir')).toBe(false)
  })
  it('repairs the five old parser mistakes and preserves previously edited values', async () => {
    const { directory, store } = await fixture()
    const changes = [
      { lemma: 'courir', partOfSpeech: 'n. m.', gender: 'm', meaningZh: '课程' },
      { lemma: 'étudier', partOfSpeech: '', gender: '', meaningZh: 'étudié,' },
      { lemma: 'bondir', partOfSpeech: '', gender: '', meaningZh: '我手动写的意思' },
      { lemma: 'tandis que', partOfSpeech: 'loc.', gender: '', meaningZh: 'conj.' },
      { lemma: '本科', kind: 'zh', partOfSpeech: '', gender: '', meaningZh: 'běn' },
    ]
    await writeFile(join(directory, 'words.json'), JSON.stringify(examples.map(({ row }, index) => legacy(row, changes[index]))))
    const report = await store.importFrhelper(csv(examples.map((entry) => entry.row)), { organize: organize() })
    expect(report).toMatchObject({ added: 0, merged: 5, skipped: 0 })
    const words = await store.words()
    expect(words.map((word) => word.lemma).sort()).toEqual(examples.map((entry) => entry.result.lemma).sort())
    expect(words.find((word) => word.lemma === 'cours')).toMatchObject({ partOfSpeech: '阳性名词', gender: 'm', meaningZh: '课程；水流' })
    expect(words.find((word) => word.lemma === 'étudié').meaningZh).toBe('深思熟虑的；刻意的')
    expect(words.find((word) => word.lemma === 'bondissant')).toMatchObject({ meaningZh: '我手动写的意思', editedFields: ['meaningZh'] })
    expect(words.find((word) => word.kind === 'zh')).toMatchObject({ lemma: 'études de licence', meaningZh: '本科' })
    await store.importFrhelper(csv(examples.map((entry) => entry.row)), { organize: organize() })
    expect(await store.words()).toHaveLength(5)
  })
  it.each([false, true])('splits a noun without losing other forms, definitions or reading contexts (reverse order: %s)', async (reverse) => {
    const { directory, store } = await fixture()
    const original = legacy(examples[0].row, { lemma: 'courir', partOfSpeech: 'n. m.', gender: 'm', meaningZh: '课程' })
    original.forms.push({ form: 'couru', context: '', source: 'frhelper', at }, { form: 'courons', context: 'Nous courons dans le parc.', source: 'Un récit', at })
    await writeFile(join(directory, 'words.json'), JSON.stringify([original]))
    const couru = { word: 'couru', definition: '动词变位提示：couru可能是动词courir的变位形式', ipa: 'kuʁy', starred: false }
    const organizer = organize((items) => items.map((entry) => entry.word === 'couru' ? { ...entry, lemma: 'courir', partOfSpeech: '动词', gender: '', meaningZh: '奔跑', alsoVerbFormOf: 'courir' } : entry))
    const rows = [examples[0].row, couru]
    await store.importFrhelper(csv(reverse ? rows.reverse() : rows), { organize: organizer })
    const words = await store.words()
    expect(words).toHaveLength(2)
    expect(words.find((word) => word.lemma === 'cours')).toMatchObject({ meaningZh: '课程；水流', alsoVerbFormOf: 'courir' })
    const verb = words.find((word) => word.lemma === 'courir')
    expect(verb).toMatchObject({ partOfSpeech: '动词', gender: '', meaningZh: '奔跑', ipa: 'kuʁy', frhelper: { definition: couru.definition } })
    expect(verb.forms.map((form) => form.form)).toEqual(['couru', 'courons'])
    expect(verb.forms[1].context).toBe('Nous courons dans le parc.')
  })
  it('records manual edits, including clearing a field and changing the lemma, across restart and retry', async () => {
    const { directory, store } = await fixture()
    const source = csv([examples[0].row])
    await store.importFrhelper(source, { organize: organize() })
    const word = (await store.words())[0]
    await store.patchWord(word.id, { lemma: 'cours personnel', partOfSpeech: '我的词性', gender: '', meaningZh: '', starred: false })
    const reopened = createWordsStore(directory)
    await reopened.importFrhelper(source, { organize: organize() })
    expect((await reopened.words())[0]).toMatchObject({ lemma: 'cours personnel', partOfSpeech: '我的词性', gender: '', meaningZh: '', starred: false })
    expect(await reopened.words()).toHaveLength(1)
  })
  it('keeps an earlier reading entry and does not copy its meaning into a newly split noun', async () => {
    const { directory, store } = await fixture()
    const original = legacy(examples[0].row, { lemma: 'courir', partOfSpeech: '动词', gender: '', meaningZh: '奔跑' })
    original.forms.unshift({ form: 'courons', context: 'Nous courons.', source: 'Un récit', at })
    await writeFile(join(directory, 'words.json'), JSON.stringify([original]))
    await store.importFrhelper(csv([examples[0].row]), { organize: organize() })
    const words = await store.words()
    expect(words.find((word) => word.lemma === 'courir')).toMatchObject({ partOfSpeech: '动词', meaningZh: '奔跑' })
    expect(words.find((word) => word.lemma === 'cours')).toMatchObject({ partOfSpeech: '阳性名词', meaningZh: '课程；水流' })
  })
  it('preserves an uncertain blank in a legacy reading-first entry', async () => {
    const { directory, store } = await fixture()
    const row = { word: 'couru', definition: '动词变位提示：couru可能是动词courir的变位形式', ipa: '', starred: false }
    const original = legacy(row, { lemma: 'courir', partOfSpeech: '动词', meaningZh: '' })
    original.forms.unshift({ form: 'courons', context: 'Nous courons.', source: 'Livre', at })
    await writeFile(join(directory, 'words.json'), JSON.stringify([original]))
    await store.importFrhelper(csv([row]), { organize: organize((items) => items.map((entry) => ({ ...entry, lemma: 'courir', partOfSpeech: '动词', gender: '', meaningZh: '奔跑' }))) })
    expect((await store.words())[0].meaningZh).toBe('')
  })
  it('leaves both entries intact if a split would discard conflicting manual edits', async () => {
    const { directory, store } = await fixture()
    const old = legacy(examples[0].row, { lemma: 'courir', partOfSpeech: 'n. m.', gender: 'm', meaningZh: '课程' })
    await writeFile(join(directory, 'words.json'), JSON.stringify([old]))
    await store.patchWord(old.id, { meaningZh: '我修改的第一份意思' })
    await store.addWord({ lemma: 'cours', meaningZh: '另一份意思', forms: [{ form: 'cours', context: 'Un cours.', source: 'Livre', at }] })
    const before = await store.words()
    const report = await store.importFrhelper(csv([examples[0].row]), { organize: organize() })
    expect(report).toMatchObject({ skipped: 1, failedBatches: [{ batch: 1, count: 1 }] })
    expect(await store.words()).toEqual(before)
  })
  it('uses 40-item batches, saves conservative fallbacks on failure, reports progress and retries only failed batches', async () => {
    const { store } = await fixture()
    const source = csv(sampleRows(41))
    const provider = organize()
    provider.mockRejectedValueOnce(new Error('network failure'))
    const progress = []
    const first = await store.importFrhelper(source, { organize: provider, onProgress: (event) => progress.push(event) })
    expect(provider.mock.calls.map(([rows]) => rows.length)).toEqual([40, 1])
    expect(first).toMatchObject({ added: 41, fallback: 40, totalBatches: 2, completedBatches: [1, 2], failedBatches: [{ batch: 1, count: 40 }] })
    expect(progress.filter((event) => event.phase === 'saved').map((event) => event.batch)).toEqual([1, 2])
    expect((await store.words()).filter((word) => !word.meaningZh)).toHaveLength(40)
    const retry = organize()
    expect(await store.importFrhelper(source, { organize: retry, batches: [1] })).toMatchObject({ added: 0, merged: 40, fallback: 0, failedBatches: [] })
    expect(retry).toHaveBeenCalledOnce()
    expect(await store.words()).toHaveLength(41)
    expect((await store.words()).every((word) => word.meaningZh === '测试物')).toBe(true)
  })
  it('falls back only invalid entries and never downgrades a previously successful AI result', async () => {
    const { store } = await fixture()
    const source = csv(examples.map((entry) => entry.row))
    const report = await store.importFrhelper(source, { organize: organize((items) => items.map((entry, index) => index === 2 ? { ...entry, lemma: '' } : entry)) })
    expect(report.fallback).toBe(1)
    const words = await store.words()
    expect(words.find((word) => word.lemma === 'bondissant')).toMatchObject({ meaningZh: '', partOfSpeech: '' })
    expect(words.find((word) => word.lemma === 'cours').meaningZh).toBe('课程；水流')
    await store.importFrhelper(source, { organize: async () => { throw new Error('unavailable') } })
    expect((await store.words()).find((word) => word.lemma === 'cours').meaningZh).toBe('课程；水流')
  })
  it('persists a verb lemma with an empty meaning without falling back or scheduling a retry', async () => {
    const { directory, store } = await fixture()
    const row = { word: 'sais', definition: '动词变位提示：sais可能是动词savoir的变位形式（自编测试）', ipa: '', starred: false }
    const report = await store.importFrhelper(csv([row]), { organize: organize((items) => items.map((entry) => ({ ...entry,
      lemma: 'savoir', partOfSpeech: '动词', gender: '', meaningZh: '', alsoVerbFormOf: 'savoir',
    }))) })
    expect(report).toMatchObject({ added: 1, fallback: 0, completedBatches: [1], failedBatches: [] })
    const [word] = await createWordsStore(directory).words()
    expect(word).toMatchObject({ lemma: 'savoir', partOfSpeech: '动词', meaningZh: '', alsoVerbFormOf: 'savoir' })
    expect(word.forms.map((form) => form.form)).toEqual(['sais'])
    expect(word.frhelper.imports[0]).toMatchObject({ word: 'sais', quality: 'ai', values: { lemma: 'savoir', meaningZh: '' } })
  })
  it('cancels an in-flight batch without writing its fallback, keeps completed batches and resumes idempotently', async () => {
    const { directory, store } = await fixture()
    const controller = new AbortController()
    const source = csv(sampleRows(41))
    const provider = organize()
    let started
    const waiting = new Promise((resolve) => { started = resolve })
    provider.mockImplementationOnce(organize()).mockImplementationOnce((_rows, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }); started()
    }))
    const pending = store.importFrhelper(source, { organize: provider, signal: controller.signal })
    await waiting
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(await createWordsStore(directory).words()).toHaveLength(40)
    await store.importFrhelper(source, { organize: organize(), batches: [2] })
    expect(await store.words()).toHaveLength(41)
    const saved = await readFile(join(directory, 'words.json'), 'utf8')
    expect(saved).not.toContain('network failure')
    await expect(store.importFrhelper(source, { organize: provider, batches: [3] })).rejects.toThrow('批次无效')
  })
})
