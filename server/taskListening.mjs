import { TASK_RULES, LINE_MIN_QUESTIONS, LINE_MARGIN, listeningTaskMinimum } from '../src/learn/tasks.mjs'
import { materialWithdrawn } from '../src/learn/pruning.mjs'
import { BLIND_IDS } from './blindListening.mjs'
import { DAILY_LISTENING_SOURCES } from './daily-listening.mjs'
import { listeningCatalogue } from './listeningMaterials.mjs'
import { questionCounts } from './listeningRules.mjs'
import { readListeningQuestions } from './listeningQuestions.mjs'

export { LINE_MIN_QUESTIONS, LINE_MARGIN } from '../src/learn/tasks.mjs'
const recent = (at, now) => Date.parse(at) >= now.getTime() - TASK_RULES.recentDays * 86400000 && Date.parse(at) <= now.getTime()
export const isTaskListening = (material) => ['listening-track', 'listening-programme'].includes(material?.kind)
export function chooseTaskLine(records, now = new Date()) {
  const reading = { total: 0, correct: 0 }, listening = { total: 0, correct: 0 }
  for (const row of records.materialAttempts ?? []) if (recent(row.at, now) && row.grading === 'auto' && row.questionType === 'comprehension') {
    reading.total++; reading.correct += Number(row.correct === true)
  }
  for (const row of records.listening ?? []) if (recent(row.at, now) && row.comprehension) {
    listening.total += row.comprehension.total; listening.correct += row.comprehension.correct
  }
  const stat = (s) => ({ ...s, accuracy: s.total ? s.correct / s.total : null })
  // Compare integer products, so an exact 0.1 difference is not lost to floating point rounding.
  const lower = (reading.correct * listening.total - listening.correct * reading.total) * 10 >= reading.total * listening.total * (LINE_MARGIN * 10)
  return { line: reading.total >= LINE_MIN_QUESTIONS && listening.total >= LINE_MIN_QUESTIONS && lower ? 'listening' : 'reading',
    lineStats: { reading: stat(reading), listening: stat(listening) }, lineChosenBy: 'local' }
}

export function listeningMatches(material, row) {
  return material?.kind === 'listening-track' ? row.sourceRef?.kind === 'textbook' && row.sourceRef.id === material.id && row.sourceRef.media === material.media
    : material?.kind === 'listening-programme' && row.sourceId === material.id
}
export function selectTaskListening(catalogue, { stage, position, records, events, now = new Date(), exclude }) {
  const recentRows = (records.listening ?? []).filter((r) => recent(r.at, now))
  if (stage.level.startsWith('A')) {
    const used = events.flatMap((e) => ['assigned', 'material-replaced', 'line-switched'].includes(e.type) ? [e.material] : []).filter(Boolean)
    const studied = position.units.filter((u) => u.bookId === stage.bookId && stage.units.includes(String(u.unit))
      && (u.complete || position.current?.bookId === u.bookId && String(position.current.unit) === String(u.unit)))
    const candidates = catalogue.filter((b) => b.id === stage.bookId).flatMap((b) => b.units.flatMap((u) => u.tracks))
      .filter((m) => !m.listenOnly && m.gist && studied.some((u) => String(u.unit) === m.sourceRef.unit)
        // Generation guarantees minGist; a short track's single gist question cannot reach the track minimum.
        && (m.usableWords == null || questionCounts(stage.level, { gist: true }, m.usableWords).minGist >= TASK_RULES.trackGistMinimum))
      .map((m) => ({ kind: 'listening-track', id: m.textbook, media: m.media, unit: m.sourceRef.unit }))
      .filter((m) => !materialWithdrawn(records.pruning, 'textbook', m.id) && !materialWithdrawn(records.pruning, 'audio', `${m.id}:${m.media}`)
        && !used.some((u) => u.kind === m.kind && u.id === m.id && u.media === m.media) && !recentRows.some((r) => listeningMatches(m, r)))
      .sort((a, b) => Number(!studied.find((u) => String(u.unit) === a.unit)?.complete) - Number(!studied.find((u) => String(u.unit) === b.unit)?.complete)
        || Number(a.unit) - Number(b.unit) || a.media.localeCompare(b.media, 'fr', { numeric: true }))
    const first = candidates[0]
    return first ? { material: { kind: first.kind, id: first.id, media: first.media } }
      : { reason: `本阶段没有可用的课本音轨：需够出 ${TASK_RULES.trackGistMinimum} 道大意题，未撤下、未用于任务，且近 14 天没有盲听记录。${studied.every((u) => String(u.unit) === '0') ? '第 0 单元的音轨多很短，学到第 1 单元后会有更多。' : ''}` }
  }
  const level = stage.level === 'C1' ? 'B2' : stage.level
  const count = (s) => recentRows.filter((r) => r.sourceId === s.id).length
  const duration = (s) => Math.max(0, ...(s.typicalDuration.match(/\d+/gu) ?? []).map(Number))
  const candidates = catalogue.filter((s) => s.levelRange.includes(level) && !materialWithdrawn(records.pruning, 'rfi', s.id) && s.id !== exclude?.id)
    .sort((a, b) => (stage.level === 'C1' ? duration(b) - duration(a) : 0) || count(a) - count(b)
      || Number(b.updateMode === 'active') - Number(a.updateMode === 'active') || a.id.localeCompare(b.id))
  return candidates[0] ? { material: { kind: 'listening-programme', id: candidates[0].id } }
    : { reason: '没有符合本级且未撤下的盲听节目，请稍后再试或改成读的版本。' }
}
export async function taskListeningMaterial(ctx, stage, options, exclude) {
  const catalogue = stage.level.startsWith('A') ? await listeningCatalogue(ctx.records.listening, { content: options.content, directory: options.directory, level: stage.level })
    // The approved feed registry is broader than the unchanged blind-listening entry point.
    // Never assign a source that /api/listening/next and question validation reject.
    : DAILY_LISTENING_SOURCES.filter((source) => BLIND_IDS.includes(source.id))
  return selectTaskListening(catalogue, { ...ctx, stage, now: options.now, exclude })
}

/** Pin the earliest saved matching episode, not the latest episode or the first passing result. */
export function taskListeningRows(task, records, answers = []) {
  const rows = (records.listening ?? []).filter((r) => Date.parse(r.at) >= Date.parse(task.at) && listeningMatches(task.material, r))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const episodeId = answers.find((e) => e.episodeId)?.episodeId ?? rows[0]?.episodeId
  return rows.filter((r) => r.episodeId === episodeId)
}
export function listeningTaskResult(row, material) {
  const score = row?.comprehension?.correct ?? 0, total = row?.comprehension?.total ?? 0
  const minimum = listeningTaskMinimum(material), enough = total >= minimum
  return { score, total, minimum, enough, passed: enough && score >= total * TASK_RULES.readingPass }
}
/** Saved cache only. Never fetch a transcript, regenerate questions, or start local ASR here. */
export async function taskListeningCache(row, directory) {
  if (!row?.questionCacheKey) return null
  try {
    const cache = await readListeningQuestions(row.questionCacheKey, { directory })
    if (row.transcriptVersion && cache.transcriptVersion !== row.transcriptVersion) return null
    return cache
  } catch { return null }
}
export const listeningTaskReference = (cache) => (cache?.questions ?? []).filter((q) => q.kind === 'gist'
  && typeof q.question === 'string' && typeof q.options?.[q.answer] === 'string')
  .map((q) => ({ question: q.question, answer: q.options[q.answer] }))
