import { join, resolve } from 'node:path'
import { outputRoot, withBookLock, readJson, optionalJson, digest, writeJson } from './storage.mjs'
import { ANSWER_RULES_VERSION, classifyAnswerType, groupItems, resultSummary } from './answer-rules.mjs'
import { BLIND_VERSION, scoreRecord, refreshResults, saveReports } from './blind-results.mjs'

export function rescoreState(previous, { answerTypes = [] } = {}) {
  if (!Array.isArray(previous.results) || previous.results.some((r) => !Array.isArray(r.expected) || !Array.isArray(r.question?.items))) throw new Error('旧盲做结果缺少题面或答案快照')
  const state = structuredClone(previous)
  state.version = BLIND_VERSION; state.answerRulesVersion = ANSWER_RULES_VERSION
  state.results = previous.results.map((r) => {
    const next = { ...r }; delete next.reason
    const entry = answerTypes.find((e) => e.exerciseId === r.exerciseId)
    const answerClassification = entry ? { answerType: entry.answerType, answerTypeReasons: entry.answerTypeReasons, longestAnswerWords: entry.longestAnswerWords, needsImage: entry.needsImage, needsImageReasons: entry.needsImageReasons, needsImageItems: entry.needsImageItems } : undefined
    return { ...next, ...scoreRecord(r, { answerClassification }) }
  })
  refreshResults(state)
  const before = previous.results.map((r, index) => {
    const { answerType, needsImage } = state.results[index]
    const comparisons = r.expected.map((u) => r.comparisons?.find((c) => c.id === u.id) ?? { id: u.id, item: u.item, status: 'unclear' })
    return { ...r, answerType, needsImage, items: groupItems(comparisons, r.question, answerType, needsImage) }
  })
  state.rescore = { newRequests: 0, newCostUsd: 0, rescoredAt: new Date().toISOString(), sourceVersion: previous.version,
    comparison: { sourceStatistics: previous.results.every((r) => r.answerType && r.items) ? resultSummary(previous.results) : null, before: resultSummary(before), after: state.statistics,
      previouslyRetainedClosedItems: before.filter((r) => r.answerType === 'closed' && !r.needsImage && r.status === 'agree').reduce((n, r) => n + r.items.length, 0) },
    note: 'before 的小题状态来自旧 comparisons；缺项记 unclear。before / after 的 closed 使用本轮分类，均排除 needsImage；sourceStatistics 保留来源轮次原口径；整题 agree 另列，不能与小题数混比。usage 是历史请求用量。' }
  return state
}

export function answerTypeInventory(exercises, answers) {
  const entries = exercises.map((e) => ({ exerciseId: e.id, instruction: e.itemAlignment?.instruction ?? e.instruction,
    ...classifyAnswerType(e, answers), gradingEligible: false }))
  return { rulesVersion: ANSWER_RULES_VERSION, total: entries.length, closed: entries.filter((e) => e.answerType === 'closed').length,
    open: entries.filter((e) => e.answerType === 'open').length, needsImage: entries.filter((e) => e.needsImage).length,
    needsImageExercises: entries.filter((e) => e.needsImage), exercises: entries, openExercises: entries.filter((e) => e.answerType === 'open') }
}

// Deliberately has no completion/provider dependency. --from-content stays read-only.
export async function runRescore(options) {
  if (!options.fromContent) throw new Error('rescore 必须指定只读 --from-content 和另一 --to 目录')
  const source = resolve(options.fromContent), resultsSource = resolve(options.fromResults ?? source)
  const to = await outputRoot(options.to, [...new Set([source, resultsSource])])
  const books = options.book ? [options.book] : ['gp-intermediaire', 'vp-a2b1'], batch = options.batch ?? 'first'
  if (books.some((b) => !['gp-intermediaire', 'vp-a2b1'].includes(b)) || !/^[a-zA-Z0-9_-]{1,50}$/u.test(batch)) throw new Error('书号或批次无效')
  const summaries = []
  for (const book of books) summaries.push(await withBookLock(to, book, async () => {
    const path = join(resultsSource, 'books', '.blind-check', book, batch, 'blind-check.json')
    const previous = await readJson(path)
    if (previous.book !== book || previous.batch !== batch) throw new Error('旧盲做书号或批次不符')
    const sourceHash = digest(JSON.stringify(previous))
    const directory = join(source, 'books', book)
    const exercises = await readJson(join(directory, 'exercises.json')), answers = await readJson(join(directory, 'answers.json'))
    const inventory = answerTypeInventory(exercises, answers)
    if (previous.results.some((r) => !inventory.exercises.some((e) => e.exerciseId === r.exerciseId))) throw new Error('旧结果中的练习在只读书库中不存在')
    const state = rescoreState(previous, { answerTypes: inventory.exercises })
    state.rescore.sourcePath = path; state.rescore.sourceHash = sourceHash
    state.answerTypes = { total: inventory.total, closed: inventory.closed, open: inventory.open, needsImage: inventory.needsImage, openExercises: inventory.openExercises, needsImageExercises: inventory.needsImageExercises }
    const output = join(to, 'books', '.blind-check', book, batch), saved = await optionalJson(join(output, 'blind-check.json'))
    if (saved && saved.rescore?.sourceHash !== sourceHash) throw new Error('目标已有不同来源的结果；换一个 --to，不覆盖旧批次')
    await saveReports(output, state)
    await writeJson(join(output, 'answer-types.json'), inventory)
    if (JSON.stringify(await readJson(join(output, 'blind-check.json'))) !== JSON.stringify(state)) throw new Error('重算产物回读不一致')
    if (digest(JSON.stringify(await readJson(path))) !== sourceHash) throw new Error('只读源在重算过程中发生变化')
    return { book, newRequests: 0, comparison: state.rescore.comparison, answerTypes: { total: inventory.total, closed: inventory.closed, open: inventory.open, needsImage: inventory.needsImage },
      report: join(output, 'summary.md'), disagreements: join(output, 'disagreements.md') }
  }))
  return summaries
}
