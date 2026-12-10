// Entirely authored data. Reuses 10a's fresh-temporary-directory guard and image fixture.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createTaskFixture, paragraphs, response, taskQuestionProvider, taskCheckProvider, taskFixtureDraft } from '../phase10a/fixture.mjs'
import { TASK_STAGES, taskTemplate, taskWords } from '../../src/learn/tasks.mjs'
import { unitExerciseSet } from '../../src/learn/unitExercises.mjs'
import { QUIZ_RECORD_STREAMS } from '../../src/learn/unitQuiz.mjs'
import { createTaskStore } from '../../server/taskStore.mjs'
import { createMainlineStore } from '../../server/mainline.mjs'
import { readTaskTextbook } from '../../server/taskTextbook.mjs'
import { taskCriteria, taskScoreValues } from '../../server/exams/grids.mjs'
export { taskQuestionProvider, taskCheckProvider, taskFixtureDraft }
export const synthesisArticleId = 'article-phase10b-long'
export const synthesisLongText = `${paragraphs.join('\n\n')}\n\n${'Dans ce jardin imaginaire les voisins observent les arbres ensemble. '.repeat(310)}`
export const synthesisIndex = { issues: [{ id: 'cahiers-phase10b', textSource: 'pdf', title: 'Revue entièrement inventée', articles: [
  { id: synthesisArticleId, level: 'B2', section: 'Éditorial', wordCount: taskWords(synthesisLongText).length },
  { id: 'article-phase10b-archive', level: 'B2', section: 'Archives', wordCount: 150 },
] }] }
export const synthesisReading = (id) => {
  const article = synthesisIndex.issues[0].articles.find((a) => a.id === id)
  if (!article) throw new Error('Seulement les articles inventés de 10b')
  return { issue: synthesisIndex.issues[0], article: { ...article, title: 'Le jardin imaginaire', pages: [1], readMinutes: 20, questionZh: '自编材料',
    spreads: [{ page: 1, text: id === synthesisArticleId ? synthesisLongText : paragraphs.join('\n\n'), wordCount: article.wordCount }] } }
}
export const synthesisLoader = (content) => async (input) => {
  if (input.kind === 'textbook') return readTaskTextbook(input, content)
  if (input.kind === 'literature' && input.id === 'phase10b-literature') return { title: 'Un récit inventé', accuracy: 'original', paragraphs }
  if (input.kind !== 'cahiers') throw new Error('Uniquement les fixtures 10b')
  return { title: 'Le jardin imaginaire', accuracy: 'original', pages: synthesisReading(input.id).article.spreads }
}
export function synthesisMark(input) {
  return { criteria: taskCriteria(input.level, input.task.purpose).map((c, i) => ({ nameFr: c.nameFr, nameZh: `评分项 ${i + 1}`, maxPoints: c.maxPoints,
    points: input.level === 'C1' ? c.maxPoints : taskScoreValues(c).at(-2), reasonZh: '自编稿表达了具体想法。' })),
    corrections: input.text.includes('Je suis content') ? [
      { original: 'Je suis content', corrected: 'Je suis très content', type: 'vocabulaire', explanationZh: '自编建议，用来核对接受操作。' },
      { original: 'cette journée', corrected: 'cette belle journée', type: 'vocabulaire', explanationZh: '自编建议，用来核对拒绝操作。' },
    ] : [], requirements: input.task.requirements.map((r) => ({ id: r.id, used: true, noteZh: '自编要求已用上。' })), adviceZh: '保持表达清楚。' }
}
export const synthesisConnection = { complete: async ({ messages }) => response(synthesisMark(JSON.parse(messages[1].content))) }

// Task precondition only: all four authored books have been studied. Mainline progression has its own tests.
// The task still loads real manifests/chunks from the isolated fixture and computes every requirement itself.
export const synthesisMainline = (content, directory) => ({ position: async () => {
  const books = await createMainlineStore({ content, directory }).catalogue()
  return { books, complete: true, units: books.flatMap((b) => b.units.map((u) => ({ bookId: b.id, unit: u.unit, complete: true,
    exercises: [{ id: `fixture-${b.id}-${u.unit}`, point: 'present-irreguliers', prompt: 'Elle ___ au jardin.', answer: 'va' }] }))) }
} })

export async function seedCompleted(directory, ladderId, count = 4) {
  const store = createTaskStore(directory)
  for (let rung = 1; rung <= count; rung++) await store.append({ type: 'completed', at: '2026-11-01T10:00:00.000Z', taskId: `task-${randomUUID()}`,
    ladderId, rung, method: 'self', score: 15, total: 25 })
}
export async function createSynthesisFixture(content, directory) {
  await createTaskFixture(content, directory)
  const initialBook = JSON.parse(await readFile(join(content, 'textbooks/latelier-a1/manifest.json'), 'utf8'))
  const pageData = JSON.parse(await readFile(join(content, 'textbooks/latelier-a1/text/2.json'), 'utf8'))
  const image = await readFile(join(content, 'textbooks/latelier-a1/pages/2.png'))
  const at = '2026-11-01T10:00:00.000Z'
  const rows = { textbook: [], attempts: [], writing: [], speaking: [], fluency: [], mainline: [] }
  for (const [id, ranges] of Object.entries(TASK_STAGES)) {
    const folder = join(content, 'textbooks', id), level = id.slice(-2).toUpperCase()
    await mkdir(join(folder, 'text'), { recursive: true }); await mkdir(join(folder, 'pages'), { recursive: true })
    const sourceRef = { kind: 'textbook', id, label: `Livre inventé ${level}` }
    const units = ranges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => ({ unit: String(from + i), title: `Unité inventée ${from + i}`,
      startPage: 2 + (from + i) * 2, endPage: 3 + (from + i) * 2, sections: [] })))
    const pages = units.flatMap((u) => [u.startPage, u.endPage].map((page) => ({ key: String(page), page, order: page, width: 600, height: 800, sourceRef: { ...sourceRef, unit: u.unit, page } })))
    await writeFile(join(folder, 'manifest.json'), JSON.stringify({ ...initialBook, id, title: sourceRef.label, sourceRef, units, pages, pageCount: pages.length }))
    const chunks = Object.fromEntries(units.map((u) => [u.unit, ['smile', 'near', 'together'].map((name, i) => ({ id: `${name}-${u.unit}`, fr: ['Avec le sourire', 'Près d’ici', 'Tous ensemble'][i], zh: ['带着微笑', '就在附近', '大家一起'][i], page: u.startPage }))]))
    await writeFile(join(folder, 'chunks.json'), JSON.stringify({ version: 1, bookId: id, units: chunks }))
    for (const page of pages) {
      await writeFile(join(folder, 'text', `${page.page}.json`), JSON.stringify({ ...pageData, page: page.page }))
      await writeFile(join(folder, 'pages', `${page.page}.png`), image)
      rows.textbook.push({ type: 'page-view', at, sessionId: 'phase10b-prior', sourceRef: page.sourceRef })
    }
    for (const unit of units) {
      const base = { at, sessionId: 'phase10b-prior', sourceRef: { ...sourceRef, unit: unit.unit } }
      rows.attempts.push(...unitExerciseSet(id, unit.unit, level).map((item) => ({ ...base, kind: 'first', itemId: item.id, correct: true, answer: 'réponse inventée', ms: 100 })))
      rows.writing.push({ ...base, kind: 'piece', mode: 'daily', sujetId: 'invented', text: 'Voici mon jardin.', provider: 'deepseek', words: 4, seconds: 10, corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } })
      rows.speaking.push({ ...base, kind: 'debate', documentId: 'invented', seconds: 5, transcript: 'Voici mon jardin.', recognized: null, structure: null, followUps: [] })
      rows.fluency.push({ ...base, kind: 'round-complete', count: 10 })
    }
  }
  rows.mainline.push({ type: 'quiz-policy-started', at, version: 1, sessionId: 'quiz-policy-v1', recordCounts: Object.fromEntries(QUIZ_RECORD_STREAMS.map((key) => [key, rows[key].length])) })
  for (const [name, data] of Object.entries(rows)) await writeFile(join(directory, `${name}.jsonl`), data.map((r) => JSON.stringify(r)).join('\n') + '\n')
  await writeFile(join(content, 'literature/phase10b.json'), JSON.stringify({ id: 'phase10b-literature', level: 'B2', title: 'Un récit inventé', paragraphs }))
  await writeFile(join(content, 'magazine-index.json'), JSON.stringify(synthesisIndex))
  await seedCompleted(directory, 'latelier-a1:3')
  await seedCompleted(directory, 'latelier-b2:3')
  await appendFile(join(directory, '.phase10b-fixture'), 'authored-only\n')
  return { content, directory }
}
