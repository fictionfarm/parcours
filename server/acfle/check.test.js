// @vitest-environment node
// Every sentence and provider response in this file is authored for these tests.
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { blind, pageRequest, planBlind, classifyCompletion, checkedItems } from '../../scripts/content/acfle/blind.mjs'
import { digest, json, itemFingerprint, corpusFingerprint, readCorpus, readJson, writeJson, privateOutput } from '../../scripts/content/acfle/check-data.mjs'
import { applyDecisions, preserveChecks, review, buildBank } from '../../scripts/content/acfle/review.mjs'
import { extendCandidates } from '../../scripts/content/acfle/candidates.mjs'
import { duplicateMatch, findDuplicates } from '../../scripts/content/acfle/duplicates.mjs'
import { importAcfle } from '../../scripts/content/acfle/import.mjs'
import { readAcfleUnit } from './index.mjs'
import { verifiedAcfle } from './verification.mjs'

const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
const at = '2026-11-04T00:00:00Z'
const choice = { id: 'acfle:invente:1', kind: 'choice', prompt: 'Le cerf-volant est ___.', instruction: 'Choisissez.',
  blanks: 0, choices: ['violet', 'violette', 'violettes'], answers: [['violet']], correctChoiceIndex: 0,
  sourceRef: { kind: 'acfle', id: 'invente', label: 'Inventé' }, sources: [{ sourceRef: { id: 'invente' }, url: 'https://example.test/invente', h5pTitle: '', instruction: '' }],
  level: 'A1', blindCheck: { status: 'pending' } }
const blank = { ...choice, id: 'acfle:invente:2', kind: 'blank', prompt: 'Zoé est {{1}}.\nNous arrivons {{2}}.',
  blanks: 2, choices: [], answers: [['prête', 'disponible'], ["à l’heure", 'tôt']] }
const drag = { ...blank, id: 'acfle:autre:1', kind: 'drag', sourceRef: { ...choice.sourceRef, id: 'autre' }, choices: ['prête', 'tôt'], answers: [['prête'], ['tôt']] }
const dataFor = (items) => ({ items, fingerprint: corpusFingerprint(items) })
const completion = (answers, extra = {}) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ answers }) } }], usage: { prompt_tokens: 100, completion_tokens: 50 }, ...extra })
const row = (item, answer, status = 'answered') => ({ id: item.id, status, answer, reason: 'Exemple inventé.' })
const decision = (item, action, extra = {}) => ({ id: item.id, itemFingerprint: itemFingerprint(item), decision: action, reviewedBy: 'Claude', reviewedAt: at, reason: 'Test inventé.', evidence: 'Fixture locale.', ...extra })
const decisionFile = (items, decisions) => ({ schemaVersion: 1, sourceFingerprint: corpusFingerprint(items), decisions })
async function fixture(items = [choice, blank, drag]) {
  const root = await mkdtemp(join(tmpdir(), 'parcours-acfle-check-test-')); roots.push(root)
  const from = join(root, 'source', 'acfle'), to = join(root, 'blind')
  await mkdir(from, { recursive: true })
  const raw = json(items), exercisesSha256 = digest(raw)
  await writeFile(join(from, 'exercises.json'), raw)
  await writeJson(join(from, 'manifest.json'), { schemaVersion: 1, importer: 'parcours-acfle-v1', exercisesSha256, pages: [] })
  await writeJson(join(from, 'unit-map.json'), { schemaVersion: 1, status: 'approved', reviewedBy: 'Claude', reviewedAt: at, exercisesSha256,
    units: { 'latelier-a1:1': items.map((i) => i.id), 'latelier-a2:0': [items[0].id] } })
  return { root, from, to }
}

describe('page requests and offline classification', () => {
  it('sends one request per primary page, hides all keys, shuffles deterministically and maps back', () => {
    const items = [choice, blank, drag], plan = planBlind(dataFor(items))
    expect(plan.estimate).toMatchObject({ requests: 2, items: 3, pricing: { checked: '2026-10-29' } })
    expect(plan).toEqual(planBlind(dataFor(items)))
    const request = pageRequest('invente', [choice, blank]), payload = JSON.parse(request.request.messages[1].content)
    expect(payload.items[0].choices.map((o) => o.text)).not.toEqual(choice.choices)
    expect(Object.keys(payload.items[0])).toEqual(['id', 'kind', 'prompt', 'instruction', 'blanks', 'choices'])
    for (const name of ['answers', 'correctChoiceIndex', 'blindCheck', 'review', 'hints', 'originalIndex']) expect(request.request.messages[1].content).not.toContain(`"${name}"`)
    const selected = request.mappings[choice.id].find((o) => o.originalIndex === 0)
    const classified = classifyCompletion([choice, blank], request, completion([row(choice, selected.id), row(blank, ['DISPONIBLE', "  à l' heure! "])]))
    expect(classified.map((r) => r.status)).toEqual(['agree', 'agree'])
    expect(classified[0]).toMatchObject({ answer: 'violet', originalChoiceIndex: 0 })
    expect(choice.choices).toEqual(['violet', 'violette', 'violettes'])
  })
  it('compares every blank, separates accents, and gives real mismatches precedence', () => {
    const request = pageRequest('invente', [blank])
    const classify = (answer, status) => classifyCompletion([blank], request, completion([row(blank, answer, status)]))[0].status
    expect(classify(['prête', 'tôt'])).toBe('agree')
    expect(classify(['prete', 'tôt'])).toBe('accent')
    expect(classify(['prete', 'demain'])).toBe('disagree')
    expect(classify(['prête'])).toBe('unclear')
    expect(classify(['prête', 'tôt', 'extra'])).toBe('unclear')
    expect(classify(['prête', null])).toBe('unclear')
    expect(classify([], 'unclear')).toBe('unclear')
    expect(classifyCompletion([drag], pageRequest('autre', [drag]), completion([row(drag, ['prête', 'tot'])]))[0].status).toBe('accent')
  })
  it('rejects wrong options, malformed JSON, duplicate/unknown IDs, truncated and refused outputs', () => {
    const request = pageRequest('invente', [choice])
    const wrong = request.mappings[choice.id].find((o) => o.originalIndex === 1)
    expect(classifyCompletion([choice], request, completion([row(choice, wrong.id)]))[0].status).toBe('disagree')
    for (const value of [completion([row(choice, 'opt-999')]), completion([null]), completion([row(choice, 'opt-1'), row(choice, 'opt-2')]),
      completion([row({ id: 'unknown' }, 'opt-1')]), { choices: [{ finish_reason: 'length', message: { content: '{}' } }] },
      { choices: [{ finish_reason: 'stop', message: { content: 'not-json' } }] },
      { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ answers: [row(choice, 'opt-1')] }), refusal: 'refused' } }] }]) {
      expect(classifyCompletion([choice], request, value)[0].status).toBe('unclear')
    }
  })
})

describe('resume, raw output and protected output', () => {
  it('requires a dry-run, never calls a provider in dry-run, and rescores saved raw output offline', async () => {
    const f = await fixture([choice]), complete = vi.fn(async (body) => {
      const payload = JSON.parse(body.messages[1].content)
      return completion([row(choice, payload.items[0].choices.find((o) => o.text === 'violet').id)])
    })
    await expect(blind({ ...f, run: true, complete })).rejects.toThrow('dry-run')
    await blind({ ...f, complete }); expect(complete).not.toHaveBeenCalled()
    await blind({ ...f, run: true, complete }); await blind({ ...f, run: true, complete })
    expect(complete).toHaveBeenCalledTimes(1)
    const state = await readJson(join(f.to, 'results.json'))
    expect(state.results[0].completion.choices[0].message.content).toContain('answers')
    const checked = await checkedItems(await readCorpus(f.from), f.to)
    expect(checked[0].blindCheck).toMatchObject({ status: 'agree', answer: 'violet', model: 'deepseek-flash', batch: state.fingerprint, itemFingerprint: itemFingerprint(choice) })
    expect(planBlind(dataFor(checked)).estimate.requests).toBe(0)
    await writeJson(join(f.to, 'results.json'), { ...state, results: [...state.results, state.results[0]] })
    await expect(checkedItems(await readCorpus(f.from), f.to)).rejects.toThrow('无效')
  })
  it('does not repeat an interrupted or failed paid request and continues other pages', async () => {
    const f = await fixture(), plan = planBlind(await readCorpus(f.from)), complete = vi.fn(async () => completion([]))
    await blind(f)
    await writeJson(join(f.to, 'results.json'), { schemaVersion: 1, sourceFingerprint: plan.sourceFingerprint, fingerprint: plan.fingerprint,
      results: [{ page: plan.requests[0].page, status: 'in-flight', at }] })
    await blind({ ...f, run: true, complete }); expect(complete).toHaveBeenCalledTimes(1)
    const state = await readJson(join(f.to, 'results.json'))
    expect(state.results[0]).toMatchObject({ status: 'unclear', reason: 'interrupted-request-not-repeated' })
    const other = await fixture([choice]), failed = vi.fn(async () => { throw new Error('secret-provider-exception') })
    await blind(other)
    await expect(blind({ ...other, run: true, complete: failed })).rejects.toThrow('进度已保存')
    await blind({ ...other, run: true, complete: failed }); expect(failed).toHaveBeenCalledTimes(1)
    expect(await readFile(join(other.to, 'results.json'), 'utf8')).not.toContain('secret-provider-exception')
  })
  it('rejects concurrent writers, tampered mappings, protected paths and reused batches with changed questions', async () => {
    const f = await fixture([choice])
    await blind(f)
    await writeFile(join(f.to, '.blind.lock'), 'fixture')
    await expect(blind(f)).rejects.toMatchObject({ code: 'EEXIST' })
    await rm(join(f.to, '.blind.lock'))
    const request = pageRequest('invente', [choice])
    await blind({ ...f, run: true, complete: async () => completion([row(choice, request.mappings[choice.id][0].id)]) })
    const saved = await readJson(join(f.to, 'plan.json')); saved.requests[0].mappings[choice.id].reverse()
    await writeJson(join(f.to, 'plan.json'), saved)
    await expect(checkedItems(await readCorpus(f.from), f.to)).rejects.toThrow('选项映射')
    for (const path of [join(f.root, 'private-data/out'), join(f.root, 'Parcours-Trial/out'), join(f.from, 'out'), process.cwd()]) {
      await expect(privateOutput(path, [f.from])).rejects.toThrow()
    }
    const raw = json([{ ...choice, prompt: 'Nouvelle question inventée.' }])
    await writeFile(join(f.from, 'exercises.json'), raw)
    await writeJson(join(f.from, 'manifest.json'), { exercisesSha256: digest(raw) })
    await expect(blind(f)).rejects.toThrow('输入变化')
  })
})

describe('independent decisions and reviewed bank', () => {
  it('validates decisions, binds source answers, applies corrected keys and omits before blind approval', () => {
    const items = [choice, blank, drag]
    const file = decisionFile(items, [decision(choice, 'correct', { answers: [['violette']] }), decision(blank, 'agree'), decision(drag, 'omit')])
    const checked = applyDecisions(items, file)
    expect(checked[0]).toMatchObject({ answers: [['violette']], sourceAnswers: [['violet']], correctChoiceIndex: 1 })
    expect(itemFingerprint(checked[0])).toBe(itemFingerprint(choice))
    expect(checked.map(verifiedAcfle)).toEqual([true, true, false])
    for (const bad of [ { ...file, sourceFingerprint: 'old' }, { ...file, decisions: [...file.decisions, file.decisions[0]] },
      decisionFile(items, [decision(choice, 'correct', { answers: [['invented-invalid-option']] })]),
      decisionFile(items, [decision(blank, 'correct', { answers: [['prête']] })]),
      decisionFile(items, [decision(blank, 'agree', { evidence: '' })]),
      decisionFile(items, [decision(blank, 'agree', { itemFingerprint: 'old' })]),
      decisionFile(items, [decision(blank, 'agree', { reviewedBy: 'model' })]),
      decisionFile(items, [decision(drag, 'correct', { answers: [['autre'], ['tôt']] })]) ]) {
      expect(() => applyDecisions(items, bad)).toThrow()
    }
    expect(verifiedAcfle({ ...choice, blindCheck: { status: 'agree' }, review: file.decisions[2] })).toBe(false)
  })
  it('writes review fields, preserves A1/A2 mapping/order and only serves verified items after build', async () => {
    const f = await fixture(), request = pageRequest('invente', [choice, blank])
    await blind(f)
    await blind({ ...f, run: true, complete: async (body) => {
      const payload = JSON.parse(body.messages[1].content)
      return payload.items[0].id === drag.id ? completion([row(drag, [], 'unclear')])
        : completion([row(choice, request.mappings[choice.id].find((o) => o.originalIndex === 0).id), row(blank, ['prete', 'tôt'])])
    } })
    const reviewRoot = join(f.root, 'review')
    await review({ from: f.from, results: f.to, to: reviewRoot })
    const audit = await readJson(join(reviewRoot, 'review.json'))
    expect(audit.counts).toMatchObject({ agree: 1, accent: 1, unclear: 1 })
    expect(audit.items.find((i) => i.id === blank.id)).toMatchObject({ prompt: blank.prompt, expected: blank.answers, choices: [], model: { status: 'accent' }, sources: blank.sources })
    const decisions = join(f.root, 'decisions.json')
    await writeJson(decisions, decisionFile([choice, blank, drag], [decision(blank, 'agree'), decision(drag, 'omit')]))
    const to = join(f.root, 'built')
    const result = await buildBank({ from: f.from, results: f.to, decisions, to })
    expect(result.eligible).toBe(2)
    const built = await readCorpus(result.output), before = await readCorpus(f.from)
    const rescored = await checkedItems(built, f.to)
    expect(rescored.map((item) => item.blindCheck.status)).toEqual(built.items.map((item) => item.blindCheck.status))
    expect(built.map.units).toEqual(before.map.units)
    expect(built.map.reviewedAt).toBe(before.map.reviewedAt)
    expect((await readAcfleUnit(to, 'latelier-a1:1')).map((i) => i.id)).toEqual([choice.id, blank.id])
    expect(await readFile(join(f.from, 'exercises.json'), 'utf8')).toBe(before.raw)
    await expect(buildBank({ from: f.from, results: f.to, to })).rejects.toThrow()
  })
  it('retains paid results and decisions only for identical IDs and question fingerprints', () => {
    const checked = applyDecisions([choice, blank], decisionFile([choice, blank], [decision(choice, 'correct', { answers: [['violette']] })]))
    checked[1].blindCheck = { status: 'disagree', itemFingerprint: itemFingerprint(blank), at, batch: 'fixture', answer: ['autre', 'tôt'] }
    const kept = preserveChecks([choice, blank], checked)
    expect(kept.statistics).toEqual({ blind: 1, reviews: 1 })
    expect(kept.items[0].answers).toEqual([['violette']])
    expect(planBlind(dataFor(kept.items)).estimate.requests).toBe(0)
    for (const change of [{ prompt: 'Texte changé.' }, { instruction: 'Instruction changée.' }, { choices: ['violet', 'vert'] }, { answers: [['violette']] }, { id: 'acfle:invente:9' }]) {
      expect(preserveChecks([{ ...choice, ...change }], checked).statistics.reviews).toBe(0)
    }
  })
  it('reimports from raw fixtures into new output while preserving reviewed corrections and mappings', async () => {
    const f = await fixture([choice]), source = join(f.root, 'raw')
    await mkdir(join(source, 'data'), { recursive: true })
    await writeJson(join(source, 'data/invente.json'), { url: 'https://example.test/invente/', title: 'Les adjectifs', h5p: [{ library: 'H5P.SingleChoiceSet 1.0', content: { text: 'Choisissez.', choices: [{ question: choice.prompt, answers: choice.choices }] } }] })
    const imported = await importAcfle({ from: source, to: join(f.root, 'imported') })
    const original = await readCorpus(imported.directory)
    const map = { ...((await readCorpus(f.from)).map), exercisesSha256: original.manifest.exercisesSha256 }
    await writeJson(join(imported.directory, 'unit-map.json'), map)
    const decisions = join(f.root, 'correction.json')
    await writeJson(decisions, decisionFile(original.items, [decision(original.items[0], 'correct', { answers: [['violette']] })]))
    const built = await buildBank({ from: imported.directory, decisions, to: join(f.root, 'checked') })
    // A separately saved Claude file also survives if it has not yet been
    // embedded in exercises.json by a previous build.
    const builtManifest = await readJson(join(built.output, 'manifest.json'))
    await writeFile(join(built.output, 'exercises.json'), original.raw)
    await writeJson(join(built.output, 'manifest.json'), { ...builtManifest, exercisesSha256: digest(original.raw) })
    await writeJson(join(built.output, 'unit-map.json'), map)
    const next = await importAcfle({ from: source, to: join(f.root, 'next'), preserveFrom: built.output })
    const saved = await readCorpus(next.directory)
    expect(saved.items[0].answers).toEqual([['violette']])
    expect(saved.items[0].sourceAnswers).toEqual([['violet']])
    expect(saved.map.units).toEqual(map.units)
    expect(saved.map.exercisesSha256).toBe(saved.manifest.exercisesSha256)
    expect(planBlind(saved).estimate.requests).toBe(0)
    const again = await importAcfle({ from: source, to: join(f.root, 'next') })
    expect((await readCorpus(again.directory)).items).toEqual(saved.items)
  })
})

describe('duplicate and unit candidates', () => {
  it('finds exact/near duplicates, preserves accents, and avoids equal-answer or word-order false matches', () => {
    const a = { prompt: 'Le ballon rouge de Zoé est {{1}} dans ce jardin.', answers: [['caché']] }
    expect(duplicateMatch(a, { ...a, prompt: '1. LE BALLON ROUGE DE ZOÉ EST ___ DANS CE JARDIN !' })?.kind).toBe('exact-prompt')
    expect(duplicateMatch(a, { ...a, prompt: 'Le ballon rouge de Zoé est ___, dans ce jardin.' })?.kind).toBe('same-answer-near-prompt')
    expect(duplicateMatch(a, { ...a, prompt: 'Le vélo est ___ dans la rue.' })).toBeNull()
    expect(duplicateMatch(a, { ...a, prompt: 'Le ballon rouge de Zoe est ___ dans ce jardin.', answers: [['cache']] })).toBeNull()
    expect(duplicateMatch(a, { ...a, prompt: 'Dans ce jardin est ___ le ballon rouge de Zoé.' })).toBeNull()
    const report = findDuplicates([blank], [{ id: 'invented-bank', source: 'grammar', prompt: 'Zoé est ___.', answers: [['prête']], checked: true, provenance: 1 }])
    expect(report.counts.pairs).toBe(1)
    expect(report.pairs[0].suggestedKeep).toMatchObject({ source: 'grammar', id: 'invented-bank' })
    expect(report.pairs[0].status).toBe('candidate')
    expect(blank.blindCheck.status).toBe('pending')
  })
  it('extends B1/B2 by named grammar evidence and retains all A1/A2 fields verbatim', () => {
    const pages = [{ slug: 'invente', title: 'Le gérondif', level: 'B1' }, { slug: 'autre', title: 'Vocabulaire inventé', level: 'B2' }]
    const items = [choice, { ...drag, sources: [{ sourceRef: { id: 'autre' }, instruction: '', h5pTitle: '' }], prompt: 'La cause est {{1}}.' }]
    const legacy = { book: 'latelier-a1', pages: [{ approved: true }], a2Reviewed: { units: [1, 2] }, counts: { 'latelier-a1:0': 9 } }
    const grammars = ['b1', 'b2'].map((level) => ({ book: `latelier-${level}`, units: { 1: { title: 'Inventé', grammar: ['Le participe présent et le gérondif'], verbs: [] }, 2: { title: 'Autre', grammar: ['La cause'], verbs: [] } } }))
    const result = extendCandidates(legacy, pages, items, grammars)
    const { additionalBooks, ...preserved } = result
    expect(preserved).toEqual(legacy)
    for (const level of ['b1', 'b2']) {
      expect(additionalBooks[`latelier-${level}`].counts).toEqual({ [`latelier-${level}:1`]: 1, [`latelier-${level}:2`]: 0 })
      expect(additionalBooks[`latelier-${level}`].pages[0].candidates[0]).toMatchObject({ status: 'candidate', exerciseIds: [choice.id] })
      expect(additionalBooks[`latelier-${level}`].pages[1].unmatchedReason).toBeTruthy()
    }
  })
})
