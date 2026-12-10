// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { buildPruningList, itemUtility, materialUtility, sourceUtility, rotationCoverage, generationDue, pruningMarkdown } from '../src/learn/utility.mjs'
import { activeDecisions, itemExcluded, materialWithdrawn, pruneTask, practiceExclusions } from '../src/learn/pruning.mjs'
import { createPruningStore, prepareDecisions } from './pruning-store.mjs'
import { createLearnStore } from './learn.mjs'
import { createUtilityService } from './pruning.mjs'
import { planSession, itemStates } from '../src/v3/learn/schedule'
import { rotateReviews } from '../src/v3/learn/rotation'
import { planChunks } from '../src/v3/learn/chunks'
import { candidatesFor } from '../src/v3/learn/mainline'
import { eligibleChunks } from '../src/learn/chunks.mjs'
import { taskDone, sessionProgress } from '../src/learn/coreSession.mjs'
import { exampleState, chooseDaily } from '../src/learn/examples.mjs'
import { nextBlindListening } from './blindListening.mjs'
import { createChunkFixture } from '../scripts/phase9b/fixture.mjs'
import { createMainlineStore } from './mainline.mjs'

const roots = []
const temporary = async () => { const root = await mkdtemp(join(tmpdir(), 'parcours-phase9c-unit-')); roots.push(root); return root }
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
const at = '2026-11-06T12:00:00.000Z', now = new Date(at)
const sourceRef = { kind: 'free', id: 'authored', label: '自编夹具' }
const item = (id = 'invented-one', extra = {}) => ({ id, sourceRef, level: 'A1', point: 'invented', grammarTopic: 'invented', type: 'cloze', answer: 'bleu', accept: [], prompt: 'Un cube ___.', explanationZh: '自编', ...extra })
const answers = (rights, id = 'invented-one') => rights.map((correct, i) => ({ itemId: id, sessionId: `authored-${id}-${i}`, at: `2026-09-${String(i + 1).padStart(2, '0')}T12:00:00.000Z`, kind: 'first', correct, answer: 'bleu', ms: 1000 }))
const records = (attempts = []) => ({ attempts, flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], mainline: [], textbook: [] })
const listFor = (attempts = answers([true, true, true, true])) => buildPruningList({ items: [item()], records: records(attempts), now })
const decision = (object, action = 'retire', id = 'decision-one') => ({ id, listId: '2026-11-06', candidateId: 'authored', object, action, reason: '自编测试', at, executor: 'claude' })

describe('phase9c utility boundaries, privacy and first-answer accounting', () => {
  it('requires four all-correct firsts AND at least a 16-day scheduled interval', () => {
    expect(listFor().candidates[0].category).toBe('retire')
    expect(listFor().items[0]).toMatchObject({ firsts: 4, accuracy: 1, streak: 4, intervalDays: 16, dueOn: '2026-09-20', explanationRequested: null })
    expect(listFor(answers([true, true, true])).candidates).toEqual([])
    expect(listFor(answers([false, true, true, true, true])).candidates).toEqual([])
    const rotated = answers([true, true, true, true]).map((a, i) => i < 2 ? a : { ...a, rotation: { forItemId: 'invented-owner' } })
    expect(listFor(rotated).items[0]).toMatchObject({ firsts: 4, intervalDays: 3 })
    expect(listFor(rotated).candidates).toEqual([])
  })
  it('ignores retries and duplicate first submissions; rotation stats belong to the actual item', () => {
    const attempts = [...answers([true, false]), { ...answers([true])[0], correct: false, at: '2026-09-10T12:00:00.000Z' },
      { ...answers([true])[0], kind: 'retry', sessionId: 'retry-only' },
      { ...answers([true], 'invented-two')[0], rotation: { forItemId: 'invented-one' } }]
    const stats = itemUtility({ attempts, items: [item(), item('invented-two')] })
    expect(stats[0]).toMatchObject({ firsts: 2, correct: 1, wrong: 1 })
    expect(stats[1]).toMatchObject({ firsts: 1, correct: 1, scheduleOwnerId: 'invented-one' })
    expect(sourceUtility(stats)).toEqual([{ key: '["free","authored"]', source: { kind: 'free', id: 'authored' }, items: 2, firsts: 3, correct: 2, accuracy: 2 / 3 }])
  })
  it('uses at least three wrong firsts and a STRICTLY below 40% rate; a flag is sufficient', () => {
    expect(listFor(answers([false, false, true])).candidates).toEqual([])
    expect(listFor(answers([false, false, false, true, true])).candidates).toEqual([])
    expect(listFor(answers([false, false, false, true])).candidates[0]).toMatchObject({ category: 'repair', evidence: { wrong: 3, accuracy: 0.25 } })
    const flagged = buildPruningList({ items: [item()], records: { ...records(), flags: [{ itemId: item().id, at, note: '自编备注', answer: 'DO-NOT-COPY-ANSWER' }] }, now })
    expect(flagged.candidates[0]).toMatchObject({ category: 'repair', evidence: { firsts: 0, flags: [{ at, note: '自编备注' }], explanationRequested: null } })
    expect(JSON.stringify(flagged) + pruningMarkdown(flagged)).not.toMatch(/DO-NOT-COPY|Un cube|bleu/)
  })
  it('covers chunks with timing and example self-recalls without exporting content', () => {
    const id = `ex-${'a'.repeat(64)}`, base = { exampleId: id, itemId: id, sourceRef, at, sessionId: 'collect' }
    const examples = [{ ...base, type: 'collect', text: 'Une phrase inventée.', anchor: 'Une phrase inventée.', style: 'highlight' }, { ...base, type: 'favorite' },
      ...answers([true, true, true, true], id).map((a) => ({ ...base, sessionId: a.sessionId, at: a.at, type: 'review', result: 'remembered' }))]
    const stats = itemUtility({ chunks: [{ id: 'chunk-invented', source: { kind: 'connecteur', group: 'authored' } }], examples,
      fluency: [{ kind: 'chunk', chunkId: 'chunk-invented', source: { kind: 'connecteur', group: 'authored' }, at, sessionId: 'chunk-test', retry: false, right: true, inTime: false }] })
    expect(stats.find((s) => s.object.kind === 'chunk')).toMatchObject({ firsts: 1, correct: 0, wrong: 1 })
    expect(stats.find((s) => s.object.kind === 'example')).toMatchObject({ firsts: 4, correct: 4, assessment: 'self-reported' })
    expect(JSON.stringify(stats)).not.toContain('Une phrase')
  })
  it('uses exactly 56 elapsed days, explicit levels and a zero recorded-use count', () => {
    const reached = new Date(now.getTime() - 56 * 86400000).toISOString()
    const base = { ...records(), mainline: [{ type: 'session-started', level: 'A1', at: reached }] }
    const materials = [{ kind: 'literature', id: 'invented-reading', level: 'A1' }, { kind: 'book', id: 'invented-unknown' }, { kind: 'exam', id: 'invented-high', level: 'A2' }]
    const generate = (r) => buildPruningList({ materials, records: r, now }).candidates
    expect(generate(base).map((c) => c.object.id)).toEqual(['invented-reading'])
    expect(generate({ ...base, mainline: [{ ...base.mainline[0], at: new Date(Date.parse(reached) + 1).toISOString() }] })).toEqual([])
    expect(generate({ ...base, reading: [{ docId: 'invented-reading', from: 1, to: 2, at, sessionId: 'opened' }] })).toEqual([])
    expect(generate(records())).toEqual([])
    const manual = { ...records(), textbook: [{ type: 'page-view', at: reached, sourceRef: { kind: 'textbook', id: 'latelier-b2', page: 2 } }] }
    expect(materialUtility(materials, manual, now)[0].currentLevel).toBeNull()
    expect(generate({ ...base, currentLevel: 'A1', mainline: [...base.mainline, { type: 'session-started', at: reached, level: 'A2' }] }).map((c) => c.object.id)).toEqual(['invented-reading'])
  })
  it('aggregates usage and complete evidence, leaving unknown completion as null', () => {
    const usage = materialUtility([{ kind: 'literature', id: 'invented-reading', paragraphs: 2 }, { kind: 'magazine', id: 'invented-magazine' }], {
      reading: [{ docId: 'invented-reading', from: 1, to: 1, sessionId: 'one', at }, { docId: 'invented-reading', from: 2, to: 2, sessionId: 'two', at }],
      materialAttempts: [{ material: { kind: 'cahiers', id: 'invented-magazine' }, sessionId: 'q', at }, { material: { kind: 'cahiers', id: 'invented-magazine' }, sessionId: 'q', at }],
    }, now)
    expect(usage[0]).toMatchObject({ opened: 2, completed: 1, lastAt: at })
    expect(usage[1]).toMatchObject({ opened: 1, completed: null })
  })
  it('an article/track counts as use of its issue/book and cannot yield an unused parent candidate', () => {
    const reachedAt = new Date(now.getTime() - 60 * 86400000).toISOString()
    const list = buildPruningList({ now, materials: [
      { kind: 'magazine', id: 'invented-issue', level: 'A1' }, { kind: 'magazine', id: 'invented-article', parentId: 'invented-issue', level: 'A1' },
      { kind: 'textbook', id: 'invented-book', level: 'A1' }, { kind: 'audio', id: 'invented-book:track', parentId: 'invented-book', level: 'A1' },
    ], records: { mainline: [{ type: 'session-started', level: 'A1', at: reachedAt }, { type: 'listened', sourceRef: { id: 'invented-book', media: 'track' }, at, sessionId: 'audio' }],
      materialAttempts: [{ material: { kind: 'cahiers', id: 'invented-article' }, at, sessionId: 'article' }] } })
    expect(list.candidates).toEqual([])
    expect(list.materials.map((m) => m.opened)).toEqual([1, 1, 1, 1])
  })
  it('reports unit coverage with level and mapping constraints', () => {
    const pool = [item(), item('invented-choice', { type: 'choice', options: ['bleu', 'vert'] }), item('invented-only', { grammarTopic: 'only', type: 'form' }), item('invented-high', { grammarTopic: 'only', level: 'B2' }), item('invented-unmapped', { grammarTopic: undefined, point: 'missing' })]
    const [unit] = rotationCoverage([{ bookId: 'authored', unit: '0', level: 'A1', items: pool.filter((i) => i.level === 'A1') }], pool)
    expect(unit.points.find((p) => p.topic === 'invented')).toMatchObject({ canRotate: true, types: ['choice', 'cloze'] })
    expect(unit.points.find((p) => p.topic === 'only')).toMatchObject({ canRotate: false, reason: '同主题只有一种题型' })
    expect(unit.points.find((p) => p.topic === 'missing').reason).toBe('缺少已审核的同主题映射')
  })
})

describe('phase9c append-only lists, CLI and decisions', () => {
  it('first generation needs answers; the next is due at exactly 14 days', async () => {
    const root = await temporary(), store = createPruningStore(root), build = vi.fn(() => listFor())
    expect(await store.generate(build, { hasAnswers: false, now })).toEqual({ generated: false, list: null })
    expect(await readdir(root)).toEqual([])
    expect((await store.generate(build, { now })).generated).toBe(true)
    const old = await readFile(join(root, 'pruning/lists/2026-11-06.json'), 'utf8')
    expect(generationDue(listFor(), true, new Date(now.getTime() + 14 * 86400000 - 1))).toBe(false)
    expect(generationDue(listFor(), true, new Date(now.getTime() + 14 * 86400000))).toBe(true)
    await store.generate(build, { now })
    expect(build).toHaveBeenCalledTimes(1)
    expect(await readFile(join(root, 'pruning/lists/2026-11-06.json'), 'utf8')).toBe(old)
    expect(await readFile(join(root, 'pruning/lists/2026-11-06.md'), 'utf8')).toContain('来源统计')
    await rm(join(root, 'pruning/lists/2026-11-06.md'))
    await store.generate(build, { now })
    expect(build).toHaveBeenCalledTimes(1)
    expect(await readFile(join(root, 'pruning/lists/2026-11-06.md'), 'utf8')).toContain('来源统计')
  })
  it('rejects unknown candidates/category mismatches before any append; preview never writes', async () => {
    const root = await temporary(), store = createPruningStore(root), list = listFor()
    await store.generate(() => list, { now })
    const input = [{ candidateId: list.candidates[0].id, action: 'retire', reason: '自编理由' }]
    await store.decide(list.id, input)
    expect(await store.decisions()).toEqual([])
    expect(await readdir(join(root, 'pruning'))).toEqual(['lists'])
    await expect(store.decide(list.id, [...input, { candidateId: 'missing', action: 'retire', reason: 'test' }], { apply: true })).rejects.toThrow('不在')
    expect(() => prepareDecisions(list, [{ ...input[0], action: 'withdraw' }])).toThrow('不符')
    expect(await store.decisions()).toEqual([])
    const [saved] = await store.decide(list.id, input, { apply: true })
    const before = await readFile(join(root, 'pruning/decisions.jsonl'), 'utf8')
    await store.decide(list.id, input, { apply: true })
    expect(await readFile(join(root, 'pruning/decisions.jsonl'), 'utf8')).toBe(before)
    await store.undo(saved.id, { apply: true, executor: 'learner' })
    expect((await readFile(join(root, 'pruning/decisions.jsonl'), 'utf8')).startsWith(before)).toBe(true)
    expect(activeDecisions(await store.decisions())).toEqual([])
    expect((await store.decisions()).at(-1)).toMatchObject({ action: 'undo', undoOf: saved.id, executor: 'learner' })
  })
  it('runs the real CLI against an authored isolated profile, with --apply as the write boundary', async () => {
    const root = await temporary(), content = join(root, 'content'), learn = join(root, 'learn')
    await createChunkFixture(content, learn)
    const raw = answers([true, true, true, true]).map((row) => JSON.stringify(row)).join('\n') + '\n'
    await writeFile(join(learn, 'attempts.jsonl'), raw)
    const run = (...args) => promisify(execFile)(process.execPath, ['scripts/phase9c/pruning.mjs', ...args, '--learn', learn], { cwd: process.cwd() })
    const result = await run('generate', '--content', content)
    const listId = JSON.parse(result.stdout).listId, store = createPruningStore(learn), list = await store.readList(listId)
    const candidate = list.candidates.find((c) => c.object.id === 'invented-one')
    const input = join(root, 'decisions.json')
    await writeFile(input, JSON.stringify({ candidateId: candidate.id, action: 'retire', reason: '自编命令测试' }))
    expect((await run('decide', '--list', listId, '--input', input)).stdout).toContain('"apply": false')
    expect(await store.decisions()).toEqual([])
    await run('decide', '--list', listId, '--input', input, '--apply')
    expect(await store.decisions()).toHaveLength(1)
    expect(await readFile(join(learn, 'attempts.jsonl'), 'utf8')).toBe(raw)
    expect(JSON.stringify(list)).not.toContain('Un cube')
  })
  it('old profiles work without a pruning directory and service generation makes no AI call', async () => {
    const root = await temporary(), content = join(root, 'content'); await mkdir(content)
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network forbidden'))
    expect((await createLearnStore(root).records()).pruning).toEqual([])
    expect((await createUtilityService({ directory: root, content }).generate()).list).toBeNull()
    expect(await readdir(root)).toEqual(['content'])
    await mkdir(join(content, 'books/abc-delf-b2'), { recursive: true })
    await writeFile(join(content, 'books/abc-delf-b2/manifest.json'), JSON.stringify({ id: 'abc-delf-b2', level: 'B2', sourceRef: { kind: 'book', id: 'abc-delf-b2', label: '自编备考书夹具' } }))
    await writeFile(join(root, 'attempts.jsonl'), answers([true, true, true, true]).map((row) => JSON.stringify(row)).join('\n') + '\n')
    const generated = (await createUtilityService({ directory: root, content, bank: [item()] }).generate({ now })).list
    expect(generated.candidates).toHaveLength(1)
    expect(generated.materials.find((m) => m.object.id === 'abc-delf-b2')).toMatchObject({ level: 'B2', opened: 0, completed: null })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('phase9c effects and undo across learning routes', () => {
  it.each(['retire', 'remove'])('%s excludes reviews, mainline candidates, rotations and chunks; undo restores each', (action) => {
    const own = item(), alternate = item('invented-choice', { type: 'choice', options: ['bleu', 'vert'] }), attempts = answers([true])
    const chunk = { id: 'chunk-invented', fr: 'tout va bien', zh: '一切顺利', level: 'A1', source: { kind: 'connecteur', group: 'authored' } }
    const ds = [decision({ kind: 'grammar', id: own.id }, action), decision({ kind: 'chunk', id: chunk.id }, action, 'decision-chunk')]
    const scope = { bookId: 'latelier-a1', unit: '0', level: 'A1' }
    const exercise = { ...own, sourceRef: { kind: 'textbook', id: scope.bookId, unit: '0', label: '自编' }, exerciseKind: 'grammar' }
    const current = { ...scope, exercises: [exercise], focusTarget: 1, exercisesDone: 0, title: '自编' }
    const plans = (pruning) => {
      const r = { ...records(attempts), pruning }
      return {
        review: planSession({ bank: [own], points: [], states: itemStates(attempts), flagged: new Set(), today: '2026-11-06', size: 10, source: { kind: 'today' }, decisions: pruning }).items.map((i) => i.id),
        rotation: rotateReviews({ pool: [own, alternate], reviewIds: [own.id], itemIds: [], attempts, flagged: new Set(), today: '2026-11-06', level: 'A1', decisions: pruning }).reviewIds,
        mainline: candidatesFor(current, r, '2026-11-06', 'core', [chunk]).itemIds,
        chunk: planChunks({ chunks: [chunk], records: [], today: '2026-11-06', scope: { ...scope, decisions: pruning } }).items.map((i) => i.id),
        serverChunk: eligibleChunks([chunk], { ...scope, decisions: pruning }).map((i) => i.id),
      }
    }
    expect(plans(ds)).toEqual({ review: [], rotation: [], mainline: [], chunk: [], serverChunk: [] })
    const undone = [...ds, ...ds.map((d, i) => ({ ...d, id: `undo-${i}`, undoOf: d.id, action: 'undo', executor: 'learner' }))]
    expect(plans(undone)).toEqual(plans([]))
    const blockedReplacement = decision({ kind: 'grammar', id: alternate.id }, action)
    expect(rotateReviews({ pool: [own, alternate], reviewIds: [own.id], itemIds: [], attempts, flagged: new Set(), today: '2026-11-06', level: 'A1', decisions: [blockedReplacement] }).reviewIds).toEqual([own.id])
  })
  it('filters frozen tasks without rewriting them or stranding an empty grammar task', () => {
    const task = { kind: 'grammar', line: 'focus', activityId: 'authored', sourceRef, pages: [], media: [], itemIds: [], reviewIds: ['invented-choice'], rotations: { 'invented-choice': { forItemId: 'invented-one' } } }
    const ds = [decision({ kind: 'grammar', id: 'invented-one' })]
    expect(pruneTask(task, ds).reviewIds).toEqual([])
    expect(task.reviewIds).toEqual(['invented-choice'])
    expect(taskDone(task, { pruning: ds })).toBe(true)
    expect(sessionProgress({ tasks: [task], sourceRef }, { pruning: ds }).complete).toBe(true)
    expect(pruneTask(task, []).reviewIds).toEqual(['invented-choice'])
  })
  it('keep clears a flag, revise keeps flagged items out, and the latest non-undone decision controls the same object', () => {
    const object = { kind: 'grammar', id: 'invented-one' }, first = decision(object), next = decision(object, 'keep', 'decision-two')
    expect(itemExcluded([first, next], object.id)).toBe(false)
    expect(itemExcluded([decision(object, 'revise')], object.id)).toBe(false)
    expect(itemExcluded([first, next, { ...next, id: 'undo-two', action: 'undo', undoOf: next.id }], object.id)).toBe(true)
    const keep = decision(object, 'keep')
    expect(practiceExclusions([object.id], [keep]).has(object.id)).toBe(false)
    expect(planSession({ bank: [item()], points: [], states: new Map(), flagged: new Set([object.id]), today: '2026-11-06', size: 10, source: { kind: 'today' }, decisions: [keep] }).items.map((i) => i.id)).toEqual([object.id])
    expect(practiceExclusions([object.id], [keep, { ...keep, id: 'undo-keep', action: 'undo', undoOf: keep.id }]).has(object.id)).toBe(true)
    // A flagged item marked for revision stays out until it is fixed; an unflagged one stays in.
    const revise = decision(object, 'revise')
    expect(practiceExclusions([object.id], [revise]).has(object.id)).toBe(true)
    expect(practiceExclusions([], [revise]).has(object.id)).toBe(false)
  })
  it('withdraws frozen textbook/audio recommendations while leaving catalogue data unchanged for manual opening', () => {
    const material = { id: 'authored-track', kind: 'audio' }
    const task = { kind: 'textbook', line: 'input', activityId: 'authored', bookId: 'latelier-a1', pages: [{ page: 2 }], media: [material], reviewIds: [], itemIds: [] }
    const ds = [decision({ kind: 'audio', id: 'latelier-a1:authored-track' }, 'withdraw')]
    expect(pruneTask(task, ds).media).toEqual([])
    expect(task.media).toEqual([material])
    expect(pruneTask(task, []).media).toEqual([material])
    expect(pruneTask(task, [decision({ kind: 'textbook', id: 'latelier-a1' }, 'withdraw')]).kind).toBe('input-complete')
  })
  it('withdrawn RFI is skipped by recommendations but explicit manual access still works', async () => {
    const ds = [decision({ kind: 'rfi', id: 'rfi-mots-actualite' }, 'withdraw')]
    const fetchFeed = vi.fn(async () => [{ id: 'authored-episode', title: '自编', pageUrl: 'https://francaisfacile.rfi.fr/fr/authored', audioUrl: 'https://example.test/authored.mp3' }])
    const options = { decisions: ds, fetchFeed, fetchTranscript: async () => 'Texte inventé pour ce test.' }
    expect((await nextBlindListening([], undefined, options)).source.id).not.toBe('rfi-mots-actualite')
    expect((await nextBlindListening([], 'rfi-mots-actualite', { ...options, manual: true })).source.id).toBe('rfi-mots-actualite')
    expect(materialWithdrawn([...ds, { ...ds[0], id: 'undo-rfi', undoOf: ds[0].id, action: 'undo' }], 'rfi', 'rfi-mots-actualite')).toBe(false)
  })
  it('example recall and daily choices exclude marked entries, retaining the manual library row', () => {
    const id = `ex-${'b'.repeat(64)}`, base = { exampleId: id, itemId: id, sourceRef, at, sessionId: 'authored' }
    const events = [{ ...base, type: 'collect', text: 'Je fabrique un cube.', anchor: 'Je fabrique un cube.', style: 'highlight' }, { ...base, type: 'favorite' }]
    const ds = [decision({ kind: 'example', id })], state = exampleState(events, ds)
    expect(state.examples).toHaveLength(1)
    expect(state.examples[0].pruned).toBe(true)
    expect(chooseDaily(state, '2026-11-07')).toBeUndefined()
    expect(chooseDaily(exampleState(events), '2026-11-07').exampleId).toBe(id)
  })
  it('server rejects a blocked candidate from a stale client plan', async () => {
    const root = await temporary(), content = join(root, 'content'), learn = join(root, 'learn')
    await createChunkFixture(content, learn)
    const store = createPruningStore(learn), list = listFor()
    await store.generate(() => list, { now })
    await store.decide(list.id, [{ candidateId: list.candidates[0].id, action: 'retire', reason: '自编' }], { apply: true })
    const server = createMainlineStore({ directory: learn, content, bank: [item()] })
    await expect(server.start({ sourceRef: { kind: 'textbook', id: 'latelier-a1', unit: '0', label: '自编' }, candidates: { reviewIds: ['invented-one'] } })).rejects.toThrow('已不再出现')
  })
})
