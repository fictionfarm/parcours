// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import { createLearnStore } from './learn.mjs'

// 查两次进复习 in the learn folder: the queue file sits with the other records, so the folder's
// backup and restore carry it. Temporary folders and authored words only.
const folders = []
afterEach(async () => { await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true }))) })
async function store(now = new Date('2026-11-27T10:00:00')) {
  const directory = await mkdtemp(join(tmpdir(), 'parcours-word-reviews-'))
  folders.push(directory)
  return { directory, learn: createLearnStore(directory, { now: () => now }) }
}
const lookup = (form, context, at, paragraph) => ({ form, context, source: '读书', at, sourceRef: { kind: 'literature', id: 'texte-invente', label: 'Texte inventé', paragraph } })

it('the second lookup of a word queues it at once; the first does not', async () => {
  const { directory, learn } = await store()
  await learn.addWord({ lemma: 'fenêtre', meaningZh: '窗户', forms: [lookup('fenêtre', 'Elle ouvre la fenêtre.', '2026-11-26T08:00:00Z', 1)] })
  expect((await learn.records()).wordReviews).toEqual([])
  expect(existsSync(join(directory, 'word-reviews.jsonl'))).toBe(false)
  await learn.addWord({ lemma: 'fenêtre', meaningZh: '窗户', forms: [lookup('fenêtre', 'La fenêtre est ouverte.', '2026-11-27T08:00:00Z', 4)] })
  const [queued] = (await learn.records()).wordReviews
  expect(queued).toMatchObject({ lemma: 'fenêtre', lookups: 2, availableOn: '2026-11-27', sentence: { before: 'La ', form: 'fenêtre', after: ' est ouverte.' } })
  expect(queued.itemId).toMatch(/^w-[a-f0-9-]{36}$/u)
  // Saved as an ordinary attempt, the answer is accepted by the existing attempt store.
  await expect(learn.addAttempt({ itemId: queued.itemId, answer: 'fenêtre', correct: true, ms: 900, kind: 'first', sessionId: 's-1' })).resolves.toMatchObject({ itemId: queued.itemId })
})

it('reading the records never writes; syncing queues an old profile’s words ten a day, once', async () => {
  const { directory, learn } = await store()
  const words = Array.from({ length: 12 }, (_, n) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, kind: 'word', lemma: `mot${n}`, partOfSpeech: '', gender: '', meaningZh: `词 ${n}`,
    ipa: '', starred: false, createdAt: '2026-09-01T08:00:00Z', updatedAt: '2026-09-01T08:00:00Z',
    forms: [lookup(`mot${n}`, '', '2026-09-01T08:00:00Z', 1), lookup(`mot${n}`, '', `2026-09-02T08:${String(n).padStart(2, '0')}:00Z`, 2)] }))
  await writeFile(join(directory, 'words.json'), JSON.stringify(words))
  const before = await readFile(join(directory, 'words.json'), 'utf8')
  expect((await learn.records()).wordReviews).toEqual([])
  expect(existsSync(join(directory, 'word-reviews.jsonl'))).toBe(false)
  const queue = await learn.syncWordReviews()
  expect(queue.filter((entry) => entry.availableOn === '2026-11-27')).toHaveLength(10)
  expect(queue.filter((entry) => entry.availableOn === '2026-11-28')).toHaveLength(2)
  await learn.syncWordReviews()
  expect((await readFile(join(directory, 'word-reviews.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(12)
  expect(await readFile(join(directory, 'words.json'), 'utf8')).toBe(before)
  expect((await learn.records()).wordReviews).toHaveLength(12)
  // A deleted word drops out of the queue; its line stays in the file.
  await learn.deleteWord(words[0].id)
  expect((await learn.records()).wordReviews.map((entry) => entry.wordId)).not.toContain(words[0].id)
})

// 查词自动记录: every lookup is an event in lookups.jsonl, saved to the library or not.
async function clockStore() {
  let current = new Date('2026-11-27T10:00:00')
  const directory = await mkdtemp(join(tmpdir(), 'parcours-lookups-'))
  folders.push(directory)
  return { directory, learn: createLearnStore(directory, { now: () => current }), at: (value) => { current = new Date(value) } }
}
const event = (paragraph, form = 'charmantes') => ({ lemma: 'charmant', form, context: `Elles sont ${form}.`, partOfSpeech: '形容词', meaningZh: '迷人的',
  sourceRef: { kind: 'literature', id: 'texte-invente', label: 'Texte inventé', paragraph } })

it('records every lookup without saving the word; a repeat in the same place on the same day still counts once', async () => {
  const { directory, learn, at } = await clockStore()
  await expect(learn.addLookup(event(0))).resolves.toEqual({ lookups: 1, review: undefined })
  at('2026-11-27T10:00:05')
  await expect(learn.addLookup(event(0))).resolves.toEqual({ lookups: 1, review: undefined })
  expect((await readFile(join(directory, 'lookups.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(2)
  expect(await learn.words()).toEqual([])
  expect((await learn.records()).wordReviews).toEqual([])
})

it('the second lookup in another place files the word from its lookups and queues it as w-<word id>', async () => {
  const { learn, at } = await clockStore()
  await learn.addLookup(event(0))
  at('2026-11-27T11:00:00')
  const second = await learn.addLookup(event(3, 'charmant'))
  expect(second.lookups).toBe(2)
  const [word] = await learn.words()
  expect(word).toMatchObject({ lemma: 'charmant', meaningZh: '迷人的', partOfSpeech: '形容词' })
  expect(word.forms.map((form) => form.form)).toEqual(['charmantes', 'charmant'])
  expect(second.review).toMatchObject({ itemId: `w-${word.id}`, lemma: 'charmant', lookups: 2, availableOn: '2026-11-27' })
  expect((await learn.records()).wordReviews).toEqual([expect.objectContaining({ wordId: word.id })])
})

it('the same place on another day is a second lookup, also for a word saved earlier', async () => {
  const { learn, at } = await clockStore()
  await learn.addWord({ lemma: 'charmant', meaningZh: '迷人的', forms: [{ form: 'charmantes', context: 'Elles sont charmantes.', source: 'Texte inventé', at: '2026-11-27T10:00:00',
    sourceRef: { kind: 'literature', id: 'texte-invente', label: 'Texte inventé', paragraph: 0 } }] })
  // The save itself and the lookup that led to it are one lookup.
  await expect(learn.addLookup(event(0))).resolves.toMatchObject({ lookups: 1, review: undefined })
  at('2026-11-28T09:00:00')
  const next = await learn.addLookup(event(0))
  expect(next).toMatchObject({ lookups: 2, review: { lemma: 'charmant', availableOn: '2026-11-28' } })
  expect(await learn.words()).toHaveLength(1)
})

it('refuses a lookup without a lemma or form', async () => {
  const { learn } = await clockStore()
  await expect(learn.addLookup({ lemma: '', form: 'x' })).rejects.toMatchObject({ statusCode: 400 })
  await expect(learn.addLookup({ lemma: 'x' })).rejects.toMatchObject({ statusCode: 400 })
})
