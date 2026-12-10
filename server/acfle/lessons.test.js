// @vitest-environment node
// All teaching text, metadata and completions below are invented fixtures.
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { classifyPage, extractStructure, inventoryDocument, inventoryMarkdown } from '../../scripts/content/acfle/lesson-inventory.mjs'
import { baselineDocument, readInventory } from '../../scripts/content/acfle/lesson-data.mjs'
import { classifyDraftCompletion, draftLessons, lessonRequest, planLessons, readDrafts, validateDraft } from '../../scripts/content/acfle/lesson-draft.mjs'
import { decisionsTemplate, reviewDocument, reviewLessons, reviewMarkdown, validateDecisions, validateReview } from '../../scripts/content/acfle/lesson-review.mjs'
import { lessons } from '../../scripts/content/acfle/lessons.mjs'
import { readJson, writeJson } from '../../scripts/content/acfle/check-data.mjs'

const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
const at = '2026-11-04T01:00:00Z'
const page = { url: 'https://example.test/cours-invente/', title: 'Cours inventé sur les pronoms', text: 'Texte de secours inventé.', h5p: [] }
const explanation = 'Dans ce cours fictif, nous observons les pronoms à partir de phrases nouvelles. Le personnage choisit un objet puis le reprend dans une seconde phrase. Cette activité inventée permet de repérer la place du pronom.'
const html = `<nav>Niveau C2 menu-secret</nav><article class="afle-lesson tag-theme-lecon-grammaire"><h1>${page.title}</h1><div class="entry-content">
  <div class="afle-lesson-header"><span class="afle-badge-level">A2</span></div><p>Niveaux A2 et B1.</p><p>${explanation}</p>
  <h2>Une reprise inventée</h2><div class="afle-regle"><p>Repérer le groupe repris.</p></div>
  <ul><li>Observer le groupe.</li><li>Reprendre ce groupe.</li></ul>
  <div class="afle-exemple"><span class="afle-exemple-label">Exemple</span><div class="afle-exemple-content"><p></p><ul><li><p>Lina observe une comète.</p></li><li>Elle la dessine.<br>Elle la montre.</li></ul></div></div>
  <aside>Niveau C2 sidebar-secret</aside><script>script-secret</script></div><footer>footer-secret</footer></article>`
const grammars = ['a1', 'a2', 'b1', 'b2'].map((level) => ({ book: `latelier-${level}`, units: { 1: { title: 'Unité inventée', grammar: ['Les pronoms inventés'], verbs: [] } } }))
const books = ['gp-intermediaire', 'vp-a2b1', 'vp-b2c1'].map((book) => ({ book, chapters: [{ number: 1, title: 'Chapitre inventé' }, { number: 'index', title: 'Index fictif' }] }))
const baseline = baselineDocument(grammars, books)
const lesson = classifyPage(page, html)
const inventory = inventoryDocument([lesson], [], 0)
const makeDraft = (extra = {}) => ({ id: lesson.id, category: 'better', unitIds: ['latelier-a2:1'], chapterIds: ['gp-intermediaire:1'],
  reason: '该自编例子提示一个可补充的观察步骤，需查教材正文确认。', summary: '先找被替代的名词组，再观察代词与动词的位置。', ...extra })
const completion = (value = makeDraft()) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 100, completion_tokens: 80, prompt_cache_hit_tokens: 20 } })

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'parcours-acfle-lessons-test-')); roots.push(root)
  const from = join(root, 'source'), toc = join(root, 'toc'), grammar = join(root, 'grammar'), to = join(root, 'batch')
  for (const dir of [join(from, 'data'), join(from, 'html'), toc, grammar]) await mkdir(dir, { recursive: true })
  await writeJson(join(from, 'data/lesson.json'), page)
  await writeFile(join(from, 'html/lesson.html'), html)
  await writeJson(join(from, 'data/website.json'), { ...page, url: 'https://example.test/contact/', title: 'Contact' })
  await writeJson(join(from, 'data/h5p.json'), { ...page, url: 'https://example.test/practice/', h5p: [{ library: 'H5P.Blanks' }] })
  for (const [i, value] of grammars.entries()) await writeJson(join(grammar, `units-grammar${['', '-a2', '-b1', '-b2'][i]}.json`), value)
  for (const value of books) await writeJson(join(toc, `${value.book}.json`), value)
  return { root, from, toc, grammar, to }
}

describe('lesson inventory using invented pages', () => {
  it('isolates article content, explicit levels and the teaching structure', () => {
    expect(lesson).toMatchObject({ kind: 'lesson', level: 'A2/B1', topic: '语法', sourceType: 'lesson-tag',
      structure: { ruleBlocks: 1, listItems: 2, pointCount: 3, exampleCount: 3, exampleBlocks: 1 } })
    expect(lesson.structure.headings).toEqual([{ depth: 2, text: 'Une reprise inventée' }])
    for (const secret of ['menu-secret', 'sidebar-secret', 'script-secret', 'footer-secret']) expect(lesson.body).not.toContain(secret)
    expect(lesson.characterCount).toBe([...lesson.body.replace(/\s/gu, '')].length)
    expect(classifyPage(page, html)).toEqual(lesson)
  })
  it.each([
    ['https://example.test/', 'Accueil'], ['https://example.test/category/cours/', 'Cours'],
    ['https://example.test/examens/delf/b2/', 'B2'], ['https://example.test/legal/', 'Politique de confidentialité'],
    ['https://example.test/contact/', 'Formulaire de contact'], ['https://example.test/donation/', 'Compte Donateur'],
  ])('gives website paths/services priority over long structured text for %s', (url, title) => {
    expect(classifyPage({ ...page, url, title }, html).kind).toBe('website')
  })
  it('includes teaching tools, preserves unmarked levels, and skips H5P pages', () => {
    const tool = html.replace('afle-lesson tag-theme-lecon-grammaire', 'afle-outils tag-theme-outil-lexique').replace('Cours inventé sur les pronoms', 'Lexique inventé')
    expect(classifyPage({ ...page, title: 'Lexique inventé' }, tool)).toMatchObject({ kind: 'lesson', topic: '词汇', sourceType: 'tool-tag' })
    const unmarked = html.replace('<span class="afle-badge-level">A2</span>', '').replace('Niveaux A2 et B1.', '')
    expect(classifyPage(page, unmarked).level).toBeNull()
    expect(() => classifyPage({ ...page, h5p: [{}] }, html)).toThrow('H5P')
    expect(classifyPage({ ...page, text: explanation + '\nUne seconde ligne inventée.' })).toMatchObject({ kind: 'lesson', flags: expect.arrayContaining(['body-from-json-text']) })
    expect(classifyPage({ ...page, text: '' })).toMatchObject({ kind: 'website', flags: expect.arrayContaining(['classification-needs-review']) })
  })
  it.each([['phonetique', '其他'], ['argumentation', '写作口语方法'], ['communication', '表达'], ['lexique', '词汇'], ['grammaire', '语法']])('maps teaching tag %s', (tag, topic) => {
    expect(classifyPage({ ...page, title: 'Ressource inventée', url: 'https://example.test/invente/' }, html.replace('tag-theme-lecon-grammaire', `tag-theme-outil-${tag}`)).topic).toBe(topic)
  })
  it('counts table examples and definition items without nested duplication', () => {
    const root = JSDOM.fragment('<div><h2>Titre</h2><dl><dt>Mot</dt><dd>Définition inventée</dd></dl><table><tr><th>Règle</th><th>Exemples</th></tr><tr><td>Une règle</td><td>Le satellite brille.<br>Il tourne.</td></tr></table></div>').firstChild
    expect(extractStructure(root, 'Titre')).toMatchObject({ headings: [], pointCount: 2, definitionItems: 1, tableRows: 1, exampleCount: 2 })
    const report = inventoryMarkdown(inventory)
    expect(report).toContain(lesson.url)
    expect(report).not.toContain(explanation)
    expect(report).not.toContain('Lina observe une comète.')
  })
})

describe('lesson requests and result validation', () => {
  it('sends the entire lesson and all four levels/three books with stable allowed IDs', () => {
    const row = lessonRequest(lesson, baseline), payload = JSON.parse(row.request.messages[1].content)
    expect(payload.lesson.body).toBe(lesson.body)
    expect(payload.baseline.units).toHaveLength(4)
    expect(payload.baseline.chapters).toHaveLength(3)
    expect(payload.baseline.appendices).toHaveLength(3)
    expect(payload.baseline.limitation).toContain('未提供教材讲解正文')
    expect(row.request.model).toBe('deepseek-flash')
    const plan = planLessons(inventory, baseline)
    expect(plan.estimate).toMatchObject({ requests: 1, outputTokens: 700, maximumOutputTokens: 2048, pricing: { checked: '2026-10-29' } })
    expect(plan.estimate.usd.peak).toBe((plan.estimate.inputTokens * 0.3 + 700 * 1.2) / 1e6)
    expect(plan).toEqual(planLessons(inventory, baseline))
    expect(() => lessonRequest({ ...lesson, kind: 'website' }, baseline)).toThrow()
  })
  it.each(['covered', 'better', 'problem', 'missing'])('accepts %s under its matching/summary rules', (category) => {
    const value = makeDraft({ category, ...(category === 'missing' ? { unitIds: [], chapterIds: [] } : {}), ...(['covered', 'problem'].includes(category) ? { summary: null } : {}) })
    expect(validateDraft(value, lesson, baseline)).toBe(value)
    expect(classifyDraftCompletion(completion(value), lesson, baseline).status).toBe('drafted')
  })
  it.each([
    { category: 'unknown' }, { id: 'unknown' }, { unitIds: ['latelier-a2:999'] }, { chapterIds: ['vp-a2b1:index'] },
    { unitIds: ['latelier-a2:1', 'latelier-a2:1'] }, { category: 'missing' }, { unitIds: [], chapterIds: [] },
    { summary: '字'.repeat(151) }, { summary: 'Une phrase française.' }, { summary: '两行\n摘要' }, { summary: null },
    { category: 'covered' }, { reason: '' }, { extra: true },
  ])('rejects invalid model output %j', (extra) => {
    expect(() => validateDraft(makeDraft(extra), lesson, baseline)).toThrow()
    expect(classifyDraftCompletion(completion(makeDraft(extra)), lesson, baseline).status).toBe('invalid')
  })
  it('counts Unicode characters and rejects incomplete, refused or malformed completions', () => {
    expect(validateDraft(makeDraft({ summary: '字'.repeat(150) }), lesson, baseline).summary).toHaveLength(150)
    for (const c of [null, { choices: [{ finish_reason: 'length' }] }, { choices: [{ finish_reason: 'stop', message: { content: 'invalid' } }] },
      { choices: [{ finish_reason: 'stop', message: { refusal: 'refused', content: JSON.stringify(makeDraft()) } }] }]) {
      expect(classifyDraftCompletion(c, lesson, baseline).status).toBe('invalid')
    }
    expect(() => baselineDocument([...grammars, grammars[0]], books)).toThrow('无效')
  })
})

describe('private offline pipeline and resumable paid requests', () => {
  it('runs inventory/dry-run through the CLI without a model and keeps inputs unchanged', async () => {
    const f = await fixture(), before = await readInventory(f.from), complete = vi.fn()
    const result = await lessons('inventory', { from: f.from, to: join(f.root, 'inventory') })
    expect(result.counts).toMatchObject({ total: 3, skippedH5p: 1, withoutH5p: 2, lessons: 1, websites: 1 })
    const dry = await draftLessons({ ...f, complete })
    expect(complete).not.toHaveBeenCalled()
    expect(dry.estimate.requests).toBe(1)
    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/content/acfle/lessons.mjs', 'dry-run', '--from', f.from, '--toc', f.toc, '--grammar', f.grammar, '--to', f.to])
    expect(JSON.parse(stdout).estimate.requests).toBe(1)
    expect(await readInventory(f.from)).toEqual(before)
    const pending = await reviewLessons({ ...f, results: f.to, to: join(f.root, 'pending') })
    expect(pending.counts).toEqual({ pending: 1 })
    expect(pending.decisions).toMatchObject({ unreviewed: 1, complete: false })
    await expect(lessons('inventory', { from: f.from, to: join(f.root, 'inventory') })).rejects.toMatchObject({ code: 'EEXIST' })
  })
  it('requires dry-run, saves raw output, resumes without paying twice, and reviews offline', async () => {
    const f = await fixture(), complete = vi.fn(async () => completion())
    await expect(draftLessons({ ...f, run: true, complete })).rejects.toThrow('dry-run')
    await draftLessons(f)
    await draftLessons({ ...f, run: true, complete })
    await draftLessons({ ...f, run: true, complete })
    expect(complete).toHaveBeenCalledTimes(1)
    const state = await readJson(join(f.to, 'results.json'))
    expect(state.results[0].completion).toEqual(completion())
    expect(state.usage).toMatchObject({ httpAttempts: 1, inputTokens: 100, outputTokens: 80, cachedInputTokens: 20 })
    const result = await reviewLessons({ ...f, results: f.to, to: join(f.root, 'review') })
    expect(result.counts).toEqual({ drafted: 1 })
    const audit = await readJson(join(f.root, 'review/review.json'))
    expect(audit.rows[0].draft).toEqual(makeDraft())
    const template = await readJson(join(f.root, 'review/decisions-template.json'))
    expect(template.decisions).toEqual([])
    const file = { ...template, decisions: [{ id: lesson.id, lessonFingerprint: lesson.lessonFingerprint, decision: 'adopt', reason: '自编审核同意补充。', evidence: '自编教材页已核对。', reviewedBy: 'Claude', reviewedAt: at }] }
    const decisionPath = join(f.root, 'decisions.json'); await writeJson(decisionPath, file)
    const reviewed = await reviewLessons({ ...f, results: f.to, decisions: decisionPath, to: join(f.root, 'reviewed') })
    expect(reviewed.decisions).toEqual({ adopt: 1, unreviewed: 0, complete: true })
    expect(await readJson(join(f.root, 'reviewed/decisions.json'))).toEqual(file)
  })
  it('keeps interrupted and failed requests from repeating and redacts provider errors', async () => {
    const f = await fixture(); await draftLessons(f)
    const plan = await readJson(join(f.to, 'plan.json'))
    await writeJson(join(f.to, 'results.json'), { schemaVersion: 1, fingerprint: plan.fingerprint, sourceFingerprint: plan.sourceFingerprint, baselineFingerprint: plan.baselineFingerprint,
      results: [{ id: lesson.id, status: 'in-flight', at, usage: null }] })
    const complete = vi.fn(); await draftLessons({ ...f, run: true, complete })
    expect(complete).not.toHaveBeenCalled()
    expect((await readJson(join(f.to, 'results.json'))).results[0].reason).toBe('interrupted-request-not-repeated')
    const g = await fixture(); await draftLessons(g)
    const failed = vi.fn(async () => { throw new Error('provider-secret') })
    await expect(draftLessons({ ...g, run: true, complete: failed })).rejects.toThrow('进度已保存')
    await draftLessons({ ...g, run: true, complete: failed }); expect(failed).toHaveBeenCalledTimes(1)
    expect(await readFile(join(g.to, 'results.json'), 'utf8')).not.toContain('provider-secret')
  })
  it('rejects concurrent writers, changed material/baselines and tampered saved requests', async () => {
    const f = await fixture(); await draftLessons(f)
    await writeFile(join(f.to, '.blind.lock'), 'fixture')
    await expect(draftLessons(f)).rejects.toMatchObject({ code: 'EEXIST' }); await rm(join(f.to, '.blind.lock'))
    const stored = await readJson(join(f.to, 'plan.json')); stored.requests[0].request.messages[1].content = '{}'
    await writeJson(join(f.to, 'plan.json'), stored)
    await expect(draftLessons(f)).rejects.toThrow('请求变化')
    await expect(reviewLessons({ ...f, results: f.to, to: join(f.root, 'review') })).rejects.toThrow('不符')
    const g = await fixture(); await draftLessons(g)
    await writeFile(join(g.from, 'html/lesson.html'), html + '<!-- changed source -->')
    await expect(draftLessons(g)).rejects.toThrow('请求变化')
    const h = await fixture(); await draftLessons(h)
    await writeJson(join(h.toc, 'gp-intermediaire.json'), { ...books[0], chapters: [{ number: 1, title: '另一个自编章节' }] })
    await expect(draftLessons(h)).rejects.toThrow('请求变化')
  })
  it('protects repository, private materials, input overlap and real/trial profiles', async () => {
    const f = await fixture()
    for (const to of [process.cwd(), join(f.from, 'out'), join(f.root, 'private-data/out'), join(f.root, 'Parcours-Trial/out'), join(f.root, 'Library/Application Support/Parcours/out')]) {
      await expect(lessons('inventory', { from: f.from, to })).rejects.toThrow()
    }
  })
})

describe('review tables and independent Claude decisions', () => {
  const drafts = { plan: planLessons(inventory, baseline), rows: [{ id: lesson.id, lessonFingerprint: lesson.lessonFingerprint, title: lesson.title,
    url: lesson.url, level: lesson.level, topic: lesson.topic, structure: lesson.structure, flags: lesson.flags, status: 'drafted', error: null, draft: makeDraft(), at }] }
  const review = reviewDocument(inventory, baseline, drafts)
  const decision = { id: lesson.id, lessonFingerprint: lesson.lessonFingerprint, decision: 'defer', reason: '等对照正文后决定。', evidence: '自编审核依据。', reviewedBy: 'Claude', reviewedAt: at }
  const file = { ...decisionsTemplate(review), decisions: [decision] }
  it('validates a complete table and leaves adoption separate from the model', () => {
    expect(validateReview(review, inventory, baseline)).toBe(review)
    expect(validateDecisions(file, review)).toEqual({ defer: 1, unreviewed: 0, complete: true })
    expect(reviewMarkdown(review, file)).toContain('等对照正文后决定。')
    expect(reviewMarkdown(review, file)).not.toContain(explanation)
    expect(() => validateReview({ ...review, rows: [] }, inventory, baseline)).toThrow()
    expect(() => validateReview({ ...review, reviewFingerprint: 'old' }, inventory, baseline)).toThrow()
    expect(() => validateReview({ ...review, rows: [{ ...review.rows[0], topic: '其他' }] }, inventory, baseline)).toThrow()
  })
  it.each([{ id: 'unknown' }, { lessonFingerprint: 'old' }, { decision: 'agree' }, { reason: '' }, { evidence: '' }, { reviewedBy: 'DeepSeek' }, { reviewedAt: 'not-a-date' }, { summary: '额外字段' }])('rejects invalid decision %j', (extra) => {
    expect(() => validateDecisions({ ...file, decisions: [{ ...decision, ...extra }] }, review)).toThrow()
  })
  it('rejects stale/duplicate decisions and adoption before a valid draft', () => {
    expect(() => validateDecisions({ ...file, reviewFingerprint: 'old' }, review)).toThrow()
    expect(() => validateDecisions({ ...file, decisions: [decision, decision] }, review)).toThrow()
    const pending = reviewDocument(inventory, baseline, { ...drafts, rows: [{ ...drafts.rows[0], status: 'pending', draft: null }] })
    expect(() => validateDecisions({ ...decisionsTemplate(pending), decisions: [{ ...decision, decision: 'adopt' }] }, pending)).toThrow('不能采纳')
  })
  it('rejects duplicate or unknown stored records before offline recalculation', async () => {
    const f = await fixture(); await draftLessons(f)
    const plan = await readJson(join(f.to, 'plan.json')), current = await readInventory(f.from)
    const actualBaseline = await readJson(join(f.to, 'baseline.json'))
    await writeJson(join(f.to, 'results.json'), { schemaVersion: 1, fingerprint: plan.fingerprint, sourceFingerprint: plan.sourceFingerprint, baselineFingerprint: plan.baselineFingerprint,
      results: [{ id: 'unknown', status: 'finished', at, completion: completion() }] })
    await expect(readDrafts(current, actualBaseline, f.to)).rejects.toThrow('无效')
  })
})
