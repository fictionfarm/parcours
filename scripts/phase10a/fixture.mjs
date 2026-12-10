// Authored fixtures only. The writer refuses non-temporary or nonempty destinations.
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { createCanvas } from '@napi-rs/canvas'
import { noSymlinks } from '../../server/textbooks/paths.mjs'
import { unitExerciseSet } from '../../src/learn/unitExercises.mjs'
import { QUIZ_RECORD_STREAMS } from '../../src/learn/unitQuiz.mjs'
import { fixtureCandidates, paragraphs, response } from '../../tests/fixtures/materialQuestions.mjs'
import { taskCriteria } from '../../server/exams/grids.mjs'
export { fixtureCandidates, paragraphs, response }
export const taskFixtureExamId = 'delf-a1-sujet-task-fixture'
export const taskFixtureArticle = { issues: [{ id: 'cahiers-task-fixture', textSource: 'pdf', articles: [{ id: 'article-task-fixture', level: 'B1', section: 'Journal', wordCount: 100 }] }] }
const taskParagraphs = [...paragraphs, 'Dans cet atelier les voisins préparent ensemble une fête pour leurs amis et racontent ensuite les étapes de leur petit projet.']
export const taskFixtureText = taskParagraphs.join('\n\n')
export const taskFixtureDraft = "Avec le sourire, je suis arrivé au jardin. Près d’ici, nous avons discuté avec nos amis. Je suis content de cette journée."
const json = (value) => `${JSON.stringify(value, null, 2)}\n`
async function fresh(path) {
  const root = resolve(path)
  if (![resolve(tmpdir()) + sep, '/private/tmp/', '/tmp/'].some((p) => root.startsWith(p))) throw new Error('夹具只能写临时目录')
  await noSymlinks(root, { missing: true })
  const entries = await readdir(root).catch((e) => { if (e.code === 'ENOENT') return []; throw e })
  if (entries.length) throw new Error('夹具需要空目录')
  await mkdir(root, { recursive: true })
}
export async function createTaskFixture(content, directory) {
  await fresh(content); await fresh(directory)
  const id = 'latelier-a1', folder = join(content, 'textbooks', id)
  for (const dir of ['pages', 'text']) await mkdir(join(folder, dir), { recursive: true })
  const sourceRef = { kind: 'textbook', id, label: 'Livre inventé A1' }
  const units = Array.from({ length: 9 }, (_, n) => ({ unit: String(n), title: `Unité inventée ${n}`, startPage: 2 + n * 2, endPage: 3 + n * 2, sections: [] }))
  const pages = units.flatMap((unit) => [unit.startPage, unit.endPage].map((page) => ({ key: String(page), page, order: page, width: 600, height: 800, sourceRef: { ...sourceRef, unit: unit.unit, page } })))
  const canvas = createCanvas(600, 800), ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 600, 800); ctx.fillStyle = '#222222'; ctx.font = '20px sans-serif'
  ctx.fillText('Texte et sujet entièrement inventés', 35, 55)
  ctx.fillText('Écrivez à une amie. Décrivez votre jardin.', 35, 95)
  const png = canvas.toBuffer('image/png')
  for (const p of pages) {
    await writeFile(join(folder, `pages/${p.page}.png`), png)
    await writeFile(join(folder, `text/${p.page}.json`), json({ page: p.page, accuracy: 'ocr', lines: taskParagraphs.map((text, i) => ({ id: `line-${i}`, text, confidence: 0.95, accuracy: 'ocr', bbox: { x: 35, y: 130 + i * 80, width: 530, height: 60 } })),
      paragraphs: taskParagraphs.map((text, i) => ({ text, lineIds: [`line-${i}`] })) }))
  }
  await writeFile(join(folder, 'manifest.json'), json({ schemaVersion: 1, id, sourceRef, title: sourceRef.label, format: 'scan', pageCount: pages.length, pages, units, sections: [], media: [] }))
  await writeFile(join(folder, 'chunks.json'), json({ version: 1, bookId: id, units: { '0': [
    { id: 'smile', fr: 'Avec le sourire', zh: '带着微笑', page: 2 }, { id: 'near', fr: 'Près d’ici', zh: '就在附近', page: 2 },
  ] } }))
  const at = '2026-11-01T10:00:00.000Z', ref = { ...sourceRef, unit: '0' }, context = { at, sessionId: 'task-fixture-prior', sourceRef: ref }
  const records = {
    textbook: pages.filter((p) => p.sourceRef.unit === '0').map((p) => ({ ...context, type: 'page-view', sourceRef: p.sourceRef })),
    attempts: unitExerciseSet(id, '0', 'A1').map((i) => ({ ...context, itemId: i.id, kind: 'first', answer: 'réponse inventée', correct: true, ms: 100 })),
    writing: [{ ...context, kind: 'piece', mode: 'daily', sujetId: 'invented', text: 'Voici mon jardin.', provider: 'deepseek', words: 4, seconds: 10, corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } }],
    speaking: [{ ...context, kind: 'debate', documentId: 'invented', seconds: 5, transcript: 'Voici mon jardin.', recognized: null, structure: null, followUps: [] }],
    fluency: ['smile', 'near'].map((chunk) => ({ ...context, kind: 'chunk', chunkId: `textbook:${id}:${chunk}`, source: { kind: 'textbook', bookId: id, unit: '0' }, answer: 'essai', right: false, inTime: true, retry: false, ms: 1000, limitMs: 6000 }))
      .concat([{ ...context, kind: 'round-complete', count: 10 }]), mainline: [],
  }
  records.mainline.push({ type: 'quiz-policy-started', at, version: 1, sessionId: 'quiz-policy-v1', recordCounts: Object.fromEntries(QUIZ_RECORD_STREAMS.map((key) => [key, records[key].length])) })
  for (const [name, rows] of Object.entries(records)) await writeFile(join(directory, `${name}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  await writeFile(join(directory, 'settings.json'), json({ reasoningEffort: 'high' }))
  const examFolder = join(content, 'exams', taskFixtureExamId)
  await mkdir(join(examFolder, 'pages'), { recursive: true }); await writeFile(join(examFolder, 'pages/fixture.png'), png)
  const page = { image: 'pages/fixture.png', number: 1, file: 'invented.pdf' }
  const sections = Object.fromEntries(['co', 'ce', 'pe', 'po'].map((code) => [code, { code, total: 25, pages: [page], pagesLocated: true, rubricPages: [page], transcriptPages: [], answerPages: [], audio: [], durationMinutes: 30,
    practice: code === 'pe', exercises: code === 'pe' ? [{ number: '1', total: 10, items: [] }, { number: '2', total: 15, items: [] }] : [],
    promptText: 'Sujet inventé : présentez votre jardin à une amie.', rubricText: 'Réalisation de la tâche. Cohérence et cohésion. Adéquation sociolinguistique. Lexique. Morphosyntaxe.', reasons: [] }]))
  const exam = { schemaVersion: 1, fingerprint: 'task-fixture-v1', id: taskFixtureExamId, level: 'A1', category: 'paper', title: '自编写作样题', audience: 'tp', sourceRef: { kind: 'exam', id: taskFixtureExamId, label: '自编写作样题' }, sections, candidatePages: [page], referencePages: [page], files: [{ pages: [page] }] }
  await writeFile(join(examFolder, 'manifest.json'), json(exam))
  await mkdir(join(content, 'literature')); await writeFile(join(content, 'literature/invented.json'), json({ id: 'task-literature', level: 'B1', title: 'Un jardin inventé', paragraphs }))
  await writeFile(join(content, 'magazine-index.json'), json(taskFixtureArticle))
  await writeFile(join(directory, '.phase10a-fixture'), 'authored-only\n')
  return { directory, content, exam }
}
export const taskQuestionProvider = { complete: async ({ messages }) => response(fixtureCandidates(JSON.parse(messages[1].content).level)) }
export const taskCheckProvider = { complete: async ({ messages }) => { const data = JSON.parse(messages[1].content); return response({ answers: data.questions.map(() => data.text ? 0 : 1) }) } }
export function authoredMark(input) {
  return { criteria: taskCriteria(input.level).map((c, i) => ({ nameFr: c.nameFr, nameZh: `评分项 ${i + 1}`, maxPoints: c.maxPoints, points: c.values.at(-2), reasonZh: '自编稿表达了一个具体想法。' })),
    corrections: input.text.includes('Je suis content') ? [
      { original: 'Je suis content', corrected: 'Je suis très content', type: 'vocabulaire', explanationZh: '自编测试改法一，用来核对接受操作。' },
      { original: 'cette journée', corrected: 'cette belle journée', type: 'vocabulaire', explanationZh: '自编测试改法二，用来核对拒绝操作。' },
    ] : [], requirements: input.task.requirements.map((r) => ({ id: r.id, used: true, noteZh: '自编测试要求已用上。' })), adviceZh: '保持表达清楚，再补一处细节。' }
}
export const taskMarkConnection = { complete: async ({ messages }) => response(authoredMark(JSON.parse(messages[1].content))) }
export const taskExamConnection = { complete: async ({ messages }) => {
  const input = JSON.parse(messages[1].content)
  return response({ exercises: input.items.map((i) => ({ itemId: i.itemId, exercise: i.exercise, maxPoints: i.points, adviceZh: '自编评分建议。',
    criteria: (input.officialCriteria?.[i.itemId] ?? [{ nameFr: 'Lexique', max: 4 }, { nameFr: 'Morphosyntaxe', max: 3 }, { nameFr: 'Cohérence et cohésion', max: 3 }])
      .map((c) => ({ nameFr: c.nameFr, nameZh: '自编评分项', maxPoints: c.max, points: c.values ? 2 : c.max, reasonZh: '自编作答可供核对。' })) })) })
} }
