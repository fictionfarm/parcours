// @vitest-environment node
// All bodies, examples, and model responses are authored fixtures, never ac-fle text.
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import fixtureNotes from '../../tests/fixtures/supplementalNotes.json'
import { noteMetrics, notesAt, parseNotePlacement, validateNote, validateNotesDocument } from '../../src/learn/supplementalNotes.mjs'
import { NOTE_TOPICS, selectNoteSources } from '../../scripts/content/acfle/note-topics.mjs'
import { frenchWords, longestOverlap, noteOverlap } from '../../scripts/content/acfle/note-overlap.mjs'
import { classifyNoteCompletion, draftNotes, noteRequest, planNotes, readNoteBatch, validateTopicNote } from '../../scripts/content/acfle/note-draft.mjs'
import { reviewNotes, validateFinalNotes } from '../../scripts/content/acfle/note-review.mjs'
import { digest, readJson, writeJson } from '../../scripts/content/acfle/check-data.mjs'

const clone = (value = fixtureNotes.notes[0]) => structuredClone(value)
const body = 'Zoé fabrique trois satellites miniatures avec des papiers argentés. Chaque objet imaginaire reçoit un nouveau nom avant le départ. Cette leçon entièrement inventée sert seulement à vérifier le traitement des fichiers et des réponses du modèle.'
const inventory = { pages: NOTE_TOPICS.flatMap((t) => t.sources).map((title, index) => ({ id: `invented-${index}`, title, kind: 'lesson', body, lessonFingerprint: digest(body) })) }
const selected = selectNoteSources(inventory)
const completion = (note) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(note) } }], usage: { prompt_tokens: 100, completion_tokens: 80, prompt_cache_hit_tokens: 10 } })
const roots = []
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

async function files() {
  const root = await mkdtemp(join(tmpdir(), 'parcours-notes-unit-')); roots.push(root)
  const from = join(root, 'source'), to = join(root, 'draft')
  await mkdir(join(from, 'data'), { recursive: true }); await mkdir(join(from, 'html'))
  for (const [index, page] of inventory.pages.entries()) {
    await writeJson(join(from, `data/${index}.json`), { url: `https://example.test/lesson-${index}/`, title: page.title, text: body, h5p: [] })
    await writeFile(join(from, `html/${index}.html`), `<article class="afle-lesson tag-theme-lecon-grammaire"><h1>${page.title}</h1><div class="entry-content"><p>${body}</p><h2>Exemple inventé</h2><p>Zoé prépare sa navette.</p></div></article>`)
  }
  return { root, from, to }
}
function model(request) {
  const { topic } = JSON.parse(request.messages[1].content)
  return completion(fixtureNotes.notes.find((note) => note.id === topic.id))
}
async function finalFile(f) {
  const { plan } = await readNoteBatch(f.to)
  const final = join(f.root, 'claude-final.json')
  const value = { schemaVersion: 1, batchFingerprint: plan.fingerprint, reviewer: 'Claude', entries: fixtureNotes.notes.map((note) => ({ id: note.id, reviewed: true, note: clone(note) })) }
  await writeJson(final, value)
  return { final, value }
}

describe('topic selection, request construction and saved rates', () => {
  it('resolves all 16 titles once, normalizing lesson prefix, typography and soft hyphens', () => {
    const changed = structuredClone(inventory)
    changed.pages.forEach((p) => { p.title = `Leçon : ${p.title.replace(/’/gu, "'").replace(' - ', ' -­ ')}` })
    expect(selectNoteSources(changed)).toHaveLength(9)
    expect(() => selectNoteSources({ pages: [] })).toThrow('唯一匹配')
    expect(() => selectNoteSources({ pages: [...inventory.pages, inventory.pages[0]] })).toThrow('唯一匹配')
  })
  it('sends one complete request per topic with only corresponding sources and constraints', () => {
    for (const entry of selected) {
      const request = noteRequest(entry), payload = JSON.parse(request.messages[1].content)
      expect(payload.topic).toEqual(entry.topic)
      expect(payload.sources).toEqual(entry.sources.map(({ title, body }) => ({ title, body })))
      expect(request).toMatchObject({ model: 'deepseek-flash', max_tokens: 4096, thinking: { type: 'disabled' }, response_format: { type: 'json_object' } })
      for (const text of ['自己的话', '不翻译', '全部自编', '600', '14', '3–6', '1–3', '不得要求', 'Claude']) expect(request.messages[0].content).toContain(text)
    }
    const plan = planNotes(selected)
    expect(plan.estimate).toMatchObject({ requests: 9, maximumRequests: 18, referenceLessons: 16, outputTokens: 14400, maximumOutputTokens: 36864, pricing: { checked: '2026-10-29' } })
    expect(plan.estimate.usd.peak).toBe((plan.estimate.inputTokens * .3 + 14400 * 1.2) / 1e6)
    expect(plan).toEqual(planNotes(selected))
  })
})

describe('draft and final format/length/recognition validation', () => {
  it('accepts all authored topics and leaves their text unchanged', () => {
    expect(validateNotesDocument(fixtureNotes)).toBe(fixtureNotes)
    fixtureNotes.notes.forEach((note, i) => expect(validateTopicNote(note, NOTE_TOPICS[i])).toBe(note))
    expect(noteMetrics(fixtureNotes.notes[0]).frenchSentences).toBe(5)
    expect(validateNotesDocument({ schemaVersion: 1, notes: [] }, { allowEmpty: true }).notes).toEqual([])
    expect(() => validateNotesDocument({ schemaVersion: 1, notes: [] })).toThrow()
  })
  it.each([
    (n) => { n.extra = 'raw-source' }, (n) => { n.points[0].body = body }, (n) => { n.level = 'B3' },
    (n) => { n.level = 'B1–A2' }, (n) => { n.placements = ['unit:latelier-a2:99'] }, (n) => { n.placements.push(n.placements[0]) },
    (n) => { n.title = '' }, (n) => { n.overview = '一句。第二句。' }, (n) => { n.overview = 'No Chinese.' },
    (n) => { n.points.length = 2 }, (n) => { n.points = Array.from({ length: 7 }, () => n.points[0]) },
    (n) => { n.points[0].examples = [] }, (n) => { n.points[0].examples.push(n.points[0].examples[0], n.points[0].examples[0]) },
    (n) => { n.points[0].examples[0].fr = 'Deux phrases. Une autre.' }, (n) => { n.points[0].examples[0].zh = '' },
    (n) => { n.points[0].text = '一。二。三。' }, (n) => { n.mistakes = [] }, (n) => { n.mistakes[0].reasonZh = '一。二。' },
    (n) => { n.mistakes[0].rightFr = n.mistakes[0].wrongFr }, (n) => { n.points[0].examples[0].fr = '<script>bad</script>' },
  ])('rejects malformed authored candidate %#', (mutate) => { const note = clone(); mutate(note); expect(() => validateNote(note)).toThrow() })
  it('counts Chinese explanations, translations, titles and mistake reasons together', () => {
    const note = clone()
    note.points.forEach((point) => { point.text = '自'.repeat(100) })
    for (const point of note.points) point.examples[0].zh = '编'.repeat(80)
    note.overview = '总'.repeat(20)
    expect(noteMetrics(note).chineseCharacters).toBeLessThan(600)
    note.overview += '述'.repeat(600 - noteMetrics(note).chineseCharacters)
    expect(noteMetrics(note).chineseCharacters).toBe(600); expect(validateNote(note)).toBe(note)
    note.overview += '多'; expect(() => validateNote(note)).toThrow('600')
  })
  it('counts wrong and right examples in the 14-sentence limit', () => {
    const note = clone()
    note.points = Array.from({ length: 6 }, () => ({ text: '自编要点。', examples: [{ fr: 'Mila part.', zh: '米拉离开。' }, { fr: 'Zoé reste.', zh: '佐伊留下。' }] }))
    expect(noteMetrics(note).frenchSentences).toBe(14); expect(validateNote(note)).toBe(note)
    note.mistakes.push(note.mistakes[0]); expect(() => validateNote(note)).toThrow('14句')
  })
  it('requires recognition framing and correspondence, rejects conjugation training and metadata changes', () => {
    const note = clone(fixtureNotes.notes[3])
    expect(validateNote(note)).toBe(note)
    note.points[0].text = '请写出六个人称的变位，对应过去事件。'
    expect(() => validateNote(note)).toThrow('会认就行')
    note.points[0].text = '仅需知道它表示过去事件。'
    expect(() => validateNote(note)).toThrow('会认就行')
    note.mode = 'use'; expect(() => validateTopicNote(note, NOTE_TOPICS[3])).toThrow('mode')
    expect(() => validateTopicNote(fixtureNotes.notes[0], NOTE_TOPICS[1])).toThrow('id')
  })
})

describe('contiguous originality checks with authored source only', () => {
  it('normalizes French elisions, case, accents, hyphens and punctuation', () => {
    expect(frenchWords("L’ÉCOLE, d'été; bleu-vert")).toEqual(['l', 'ecole', 'd', 'ete', 'bleu', 'vert'])
    expect(longestOverlap(['a', 'b', 'c'], ['a', 'x', 'b', 'c'])).toBe(2)
  })
  it('rejects eight French words and accepts seven; checks every field including the wrong sentence', () => {
    const note = clone(), source = [{ id: 'self-authored', body: 'un deux trois quatre cinq six sept huit neuf' }]
    note.points[0].examples[0].fr = 'Un deux trois quatre cinq six sept.'
    expect(noteOverlap(note, source)).toMatchObject({ frenchWords: 7, passed: true })
    note.mistakes[0].wrongFr = 'UN deux trois quatre cinq six sept huit.'
    expect(noteOverlap(note, source)).toMatchObject({ frenchWords: 8, passed: false })
    note.mistakes[0].wrongFr = 'Mot inventé.'
    note.points[0].text = '观察 un deux trois quatre cinq six sept huit 的形式。'
    expect(noteOverlap(note, source).passed).toBe(false)
  })
  it('rejects fifteen Chinese characters, accepts fourteen and does not join source pages', () => {
    const note = clone(), source = [{ id: 'self-authored', body: '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳' }]
    note.overview = '甲乙丙丁戊己庚辛壬癸子丑寅卯。'
    expect(noteOverlap(note, source)).toMatchObject({ chineseCharacters: 14, passed: true })
    note.overview = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰。'
    expect(noteOverlap(note, source)).toMatchObject({ chineseCharacters: 15, passed: false })
    expect(noteOverlap(note, [{ id: 'a', body: '甲乙丙丁戊己庚辛' }, { id: 'b', body: '壬癸子丑寅卯辰' }]).passed).toBe(true)
  })
  it('does not treat a reordered word bag as a contiguous match', () => {
    const note = clone(); note.points[0].examples[0].fr = 'Huit sept six cinq quatre trois deux un.'
    expect(noteOverlap(note, [{ id: 'a', body: 'un deux trois quatre cinq six sept huit' }])).toMatchObject({ frenchWords: 1, passed: true })
  })
  it('classifies malformed, truncated and duplicated outputs without making network requests', () => {
    expect(classifyNoteCompletion(completion(fixtureNotes.notes[0]), selected[0]).status).toBe('drafted')
    for (const output of [null, { choices: [{ finish_reason: 'length' }] }, { choices: [{ finish_reason: 'stop', message: { content: '{' } }] }, completion({ bad: true })]) expect(classifyNoteCompletion(output, selected[0]).status).toBe('invalid')
    const note = clone(); note.points[0].examples[0].fr = 'Zoé fabrique trois satellites miniatures avec des papiers argentés.'
    expect(classifyNoteCompletion(completion(note), selected[0])).toMatchObject({ status: 'overlap', overlap: { frenchWords: 9 } })
  })
})

describe('placement keys and exact matching', () => {
  it.each([
    ['unit:latelier-a1:2', ['noun-gender']], ['unit:latelier-b1:0', ['noun-gender']],
    ['unit:latelier-b1:2', ['adjective-agreement']], ['unit:latelier-b1:3', ['spoken-shortening']],
    ['tense:present', ['present-stems']], ['tense:passe-simple', ['literary-tenses']], ['verbs', ['present-stems']],
    ['literature', ['literary-tenses']], ['writing:A2', ['accents']], ['speaking:mainline-latelier-a1-8-speak', ['telephone']],
    ['exam:B2:po', ['present-document', 'debate-expressions']], ['exam:B2:pe', ['debate-expressions']],
    ['writing:A1', []], ['writing:B2', []], ['exam:B1:po', []], ['exam:B2:ce', []], ['unit:latelier-b1:1', []],
  ])('matches %s without level/section/unit leakage', (key, ids) => {
    expect(parseNotePlacement(key)).toHaveProperty('kind')
    expect(notesAt(fixtureNotes.notes, key).map((note) => note.id)).toEqual(ids)
  })
  it.each(['unit:latelier-a1:02', 'unit:latelier-a2:9', 'unit:latelier-b2:0', 'unit:unknown:2', 'exam:B2:PO', 'writing:A2:extra', 'tense:unknown', 'speaking:bad:topic', 'settings'])('rejects unknown key %s', (key) => {
    expect(() => parseNotePlacement(key)).toThrow(); expect(notesAt(fixtureNotes.notes, key)).toEqual([])
  })
})

describe('private dry-run, bounded rewriting, offline review and final handoff', () => {
  it('dry-runs without a completion, preserves sources, stores 9 requests and generates pending review', async () => {
    const f = await files(), complete = vi.fn(), before = await readFile(join(f.from, 'html/0.html'))
    const result = await draftNotes({ ...f, complete })
    expect(result.estimate.requests).toBe(9); expect(complete).not.toHaveBeenCalled()
    expect(await readFile(join(f.from, 'html/0.html'))).toEqual(before)
    const review = await reviewNotes({ results: f.to, to: join(f.root, 'review') })
    expect(review.statuses.every((row) => row.status === 'pending' && row.overlap === null)).toBe(true)
    expect(await readFile(join(f.root, 'review/review.md'), 'utf8')).not.toContain(body)
    const template = await readJson(join(f.root, 'review/claude-final.template.json'))
    expect(template.entries.every((row) => !row.reviewed && row.note === null)).toBe(true)
    await expect(validateFinalNotes({ results: f.to, final: join(f.root, 'review/claude-final.template.json') })).rejects.toThrow('Claude')
  })
  it('retries a copied candidate once, preserves both raw responses and resumes without another charge', async () => {
    const f = await files(); await draftNotes(f)
    const bad = clone(); bad.points[0].examples[0].fr = 'Zoé fabrique trois satellites miniatures avec des papiers argentés.'
    const complete = vi.fn(model).mockResolvedValueOnce(completion(bad))
    const result = await draftNotes({ ...f, run: true, complete })
    expect(complete).toHaveBeenCalledTimes(10)
    expect(complete.mock.calls[1][0].messages.at(-1).content).toContain('唯一一次重写')
    expect(result.usage).toMatchObject({ httpAttempts: 10, missingUsage: 0, inputTokens: 1000, outputTokens: 800 })
    const batch = await readNoteBatch(f.to)
    expect(batch.rows[0].attempts.map((row) => row.status)).toEqual(['overlap', 'drafted'])
    expect(batch.state.results[0].completion).toEqual(completion(bad))
    await draftNotes({ ...f, run: true, complete }); expect(complete).toHaveBeenCalledTimes(10)
    await reviewNotes({ results: f.to, to: join(f.root, 'review') })
    expect(await readFile(join(f.root, 'review/review.md'), 'utf8')).toContain('最大法语连续词数')
  })
  it('caps each failed topic at two requests and keeps failures for manual review', async () => {
    const f = await files(); await draftNotes(f)
    const complete = vi.fn(() => completion({ invalid: true }))
    await draftNotes({ ...f, run: true, complete })
    expect(complete).toHaveBeenCalledTimes(18)
    await draftNotes({ ...f, run: true, complete }); expect(complete).toHaveBeenCalledTimes(18)
    expect((await readNoteBatch(f.to)).rows.every((row) => row.status === 'invalid')).toBe(true)
  })
  it('never resends an unclear/interrupted attempt or invents its cost', async () => {
    const f = await files(); await draftNotes(f)
    await expect(draftNotes({ ...f, run: true, complete: vi.fn().mockRejectedValue(new Error('offline')) })).rejects.toThrow('进度已保存')
    const state = await readJson(join(f.to, 'results.json'))
    state.results[0].status = 'in-flight'; await writeJson(join(f.to, 'results.json'), state)
    const complete = vi.fn(model)
    const result = await draftNotes({ ...f, run: true, complete })
    expect(complete).toHaveBeenCalledTimes(8)
    expect(result.usage.missingUsage).toBe(1)
    expect((await readNoteBatch(f.to)).rows[0].status).toBe('unclear')
  })
  it('requires a dry-run, refuses repository outputs and rejects changed source inputs', async () => {
    const f = await files()
    await expect(draftNotes({ ...f, run: true, complete: vi.fn() })).rejects.toThrow('dry-run')
    await expect(draftNotes({ from: f.from, to: fileURLToPath(new URL('../../tmp/forbidden-note-output', import.meta.url)) })).rejects.toThrow('Git')
    await draftNotes(f)
    await writeFile(join(f.from, 'html/0.html'), (await readFile(join(f.from, 'html/0.html'), 'utf8')).replace('Zoé', 'Nora'))
    await expect(draftNotes(f)).rejects.toThrow('材料或协议变化')
  })
  it('validates Claude edits without rewriting content, requires all approvals and checks final originality', async () => {
    const f = await files(); await draftNotes(f)
    const { final, value } = await finalFile(f)
    value.entries[0].note.overview = '这是审核者逐字修订后的自编说明。'
    await writeJson(final, value)
    const before = await readFile(final, 'utf8'), result = await validateFinalNotes({ results: f.to, final })
    expect(result.document.notes[0].overview).toBe(value.entries[0].note.overview)
    expect(await readFile(final, 'utf8')).toBe(before)
    value.entries[1].reviewed = false; await writeJson(final, value)
    await expect(validateFinalNotes({ results: f.to, final })).rejects.toThrow('未审核')
    value.entries[1].reviewed = true
    value.entries[0].note.points[0].examples[0].fr = 'Zoé fabrique trois satellites miniatures avec des papiers argentés.'
    await writeJson(final, value); await expect(validateFinalNotes({ results: f.to, final })).rejects.toThrow('查重')
    value.entries.pop(); await writeJson(final, value); await expect(validateFinalNotes({ results: f.to, final })).rejects.toThrow('全部9')
  })
})
