import { eligibleChunks } from './chunks.mjs'
import { knownVerbs } from './conjugation.mjs'
import { unitSyllabus } from './unitExercises.mjs'

export const TASK_STAGES = Object.freeze({
  'latelier-a1': [[0, 2], [3, 5], [6, 8]], 'latelier-a2': [[0, 2], [3, 5], [6, 8]],
  'latelier-b1': [[0, 3], [4, 7], [8, 10]], 'latelier-b2': [[1, 4], [5, 8], [9, 12]],
})
export const RUNG_NAMES = ['读懂', '转述', '仿写', '独立', '综合']
export const taskRungCount = (stage) => stage.stage === 3 ? 5 : 4
export const LINE_MIN_QUESTIONS = 6
export const LINE_MARGIN = 0.1
// 用户 2026-11-07 定：A1/A2 课本音轨通常只出 1–2 道大意题，听版第 1 级改为至少 2 道（80% 即全对）；读版与节目仍为 3 道。
export const TASK_RULES = Object.freeze({ minimumAuto: 3, trackGistMinimum: 2, readingPass: 0.8, writingPass: 0.6, overlapWords: 8, recentDays: 14, wrongFirsts: 3, maximumDraft: 6000 })
export const listeningTaskMinimum = (material) => material?.kind === 'listening-track' ? TASK_RULES.trackGistMinimum : TASK_RULES.minimumAuto
export const TASK_SPEAKING = Object.freeze({ maximum: 240, targets: Object.freeze({ A1: 60, A2: 60, B1: 90, B2: 120, C1: 120 }) })
/** Form events only change the medium; the assigned material and requirements stay intact. */
export function taskWithForm(task, events) {
  if (task.rung !== 2) return task
  const switched = events.findLast((e) => e.type === 'form-switched' && e.taskId === task.taskId)
  return { ...task, form: switched?.toForm ?? task.form ?? 'written', formChosenBy: switched ? 'learner' : task.formChosenBy ?? 'default', formSwitched: Boolean(switched) }
}
export function taskInstruction(task) {
  if (task.rung !== 2 || task.form !== 'spoken') return task.template.instruction
  return task.material?.kind?.startsWith('listening-') ? '不看原文，用法语说出听到的要点。' : '不看材料，用法语说出要点，讲给没读过材料的人听。'
}
export function taskStages(books, position, events = []) {
  const available = [], mismatches = []
  for (const [bookId, ranges] of Object.entries(TASK_STAGES)) {
    const book = books.find((b) => b.id === bookId)
    if (!book) continue
    ranges.forEach(([from, to], index) => {
      const units = Array.from({ length: to - from + 1 }, (_, n) => String(from + n))
      const stage = { id: `${bookId}:${index + 1}`, bookId, level: bookId.slice(-2).toUpperCase(), stage: index + 1, units }
      if (!units.every((unit) => book.units.some((u) => String(u.unit) === unit))) { mismatches.push(stage); return }
      const inStage = (unit) => unit?.bookId === bookId && units.includes(String(unit.unit))
      if (inStage(position.current) || position.units.some((unit) => unit.complete && inStage(unit))) available.push(stage)
    })
  }
  for (let stage = 1; stage <= 3; stage++) {
    const previous = stage === 1 ? 'latelier-b2:3' : `c1:${stage - 1}`
    if (!events.some((e) => e.type === 'completed' && e.ladderId === previous && e.rung === 4)) break
    available.push({ id: `c1:${stage}`, level: 'C1', stage, units: [] })
  }
  return { available, mismatches }
}
export function rungStates(events, ladderId, now = new Date()) {
  let open = true
  return RUNG_NAMES.slice(0, ladderId.endsWith(':3') ? 5 : 4).flatMap((name, index) => {
    if (!open) return []
    const rung = index + 1, own = events.filter((e) => e.ladderId === ladderId && e.rung === rung)
    const assigned = own.find((e) => e.type === 'assigned'), completed = own.find((e) => e.type === 'completed')
    open = Boolean(completed)
    const days = assigned ? Math.max(1, Math.ceil((Date.parse(completed?.at ?? now.toISOString()) - Date.parse(assigned.at)) / 86400000)) : null
    const current = own.findLast((e) => ['assigned', 'material-replaced', 'line-switched'].includes(e.type))
    const line = current?.line ?? 'reading', lastDraft = own.findLast((e) => e.type === 'draft')
    return [{ rung, name: rung === 1 && line === 'listening' ? '听懂' : name, assigned: current ? taskWithForm(current, own) : assigned,
      lastDraft: lastDraft ? { source: lastDraft.source ?? 'written', seconds: lastDraft.seconds } : undefined, completed, days }]
  })
}

/** Preserve 9b eligibility, then bound it to this ladder's book and stage. */
export function taskChunks(chunks, stage, position, records) {
  const c1 = stage.level === 'C1', last = Number(stage.units.at(-1))
  const studiedUnits = position.units.filter((u) => u.complete && (c1 ? Object.hasOwn(TASK_STAGES, u.bookId) : u.bookId === stage.bookId && Number(u.unit) <= last))
  const current = !c1 && position.current && position.current.bookId === stage.bookId && Number(position.current.unit) <= last ? position.current.unit : ''
  const latest = new Map()
  for (const r of [...(records.fluency ?? [])].filter((r) => r.kind === 'chunk' && !r.retry).sort((a, b) => a.at.localeCompare(b.at))) latest.set(r.chunkId, r)
  const rank = (chunk) => !latest.has(chunk.id) ? 2 : latest.get(chunk.id).right && latest.get(chunk.id).inTime ? 1 : 0
  return eligibleChunks(chunks, { bookId: stage.bookId, unit: current, level: stage.level, studiedUnits, decisions: records.pruning })
    .filter((c) => c1 || c.source.kind === 'connecteur' || c.source.bookId === stage.bookId && Number(c.source.unit) <= last)
    // Stable sort: within a rank keep 9b's order (current unit, studied units, connectors) instead of IDs,
    // which would put every « connecteur-… » ahead of the stage's own textbook chunks.
    .sort((a, b) => rank(a) - rank(b)).slice(0, stage.level.startsWith('A') ? 2 : 3)
}
export function taskGrammar({ stage, position, items, points, records, repair = [], now = new Date() }) {
  const c1 = stage.level === 'C1'
  const completed = position.units.filter((u) => u.complete && (c1 ? Object.hasOwn(TASK_STAGES, u.bookId) : u.bookId === stage.bookId && Number(u.unit) <= Number(stage.units.at(-1))))
  // The unit in progress counts too: a learner on the stage's first unit has no completed unit yet,
  // and the ladder is already open for them (Claude's review of 10a).
  const current = !c1 && position.current && position.current.bookId === stage.bookId && stage.units.includes(String(position.current.unit)) && !position.current.complete
    ? position.units.find((u) => u.bookId === stage.bookId && String(u.unit) === String(position.current.unit)) ?? position.current : undefined
  const studied = current ? [...completed, current] : completed
  const named = (id) => points.find((p) => p.key === id)
  const pointOf = (item) => named(item?.grammarTopic) ? item.grammarTopic : item?.point
  const learnedItems = new Map(studied.flatMap((u) => u.exercises ?? []).map((i) => [i.id, i]))
  const unitPoints = (u) => [...(u.exercises ?? []).map(pointOf), ...unitSyllabus(u.bookId, u.unit).points]
  const knownPoints = new Set(studied.flatMap(unitPoints))
  const byId = new Map([...items, ...learnedItems.values()].map((i) => [i.id, i]))
  const repairPoint = repair.filter((c) => c.category === 'repair').map((c) => pointOf(byId.get(c.object.id))).find((id) => knownPoints.has(id) && named(id))
  const counts = new Map(), since = now.getTime() - TASK_RULES.recentDays * 86400000
  for (const a of records.attempts ?? []) if (a.kind === 'first' && !a.correct && Date.parse(a.at) >= since && Date.parse(a.at) <= now.getTime()) {
    const point = pointOf(byId.get(a.itemId))
    if (knownPoints.has(point)) counts.set(point, (counts.get(point) ?? 0) + 1)
  }
  const wrong = [...counts].filter(([id, count]) => count >= TASK_RULES.wrongFirsts && named(id)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
  const fallback = [...completed.filter((u) => c1 ? u.bookId === 'latelier-b2' : stage.units.includes(String(u.unit))).sort((a, b) => Number(b.unit) - Number(a.unit)), ...(current ? [current] : [])]
    .flatMap(unitPoints).find((id) => named(id))
  const point = named(repairPoint ?? wrong ?? fallback)
  return point ? { id: point.key, nameZh: point.label } : undefined
}

export function taskTemplate(level, rung, material = {}) {
  const listening = ['listening-track', 'listening-programme'].includes(material?.kind)
  if (rung === 1 && listening) return { id: 'listening', instruction: '听这份材料，在盲听页面答题并保存，再回来读取听力结果。', length: null }
  if (rung === 1) return { id: 'reading', instruction: '读懂这份材料，回答一组理解和词义题。', length: null }
  if (rung === 4) return { id: 'independent', instruction: '按考试格式独立写作，计时完成后交卷，再估分或自评。', length: null }
  if (rung === 5) return { id: 'synthesis', instruction: {
    A1: '把两页的信息合起来，写给一位朋友的消息或介绍。先说明来意，再整理两页的信息，最后收尾。',
    A2: '把两页的信息合起来，写给一位朋友的消息或介绍。先介绍，再说清两页之间的相同和不同，最后收尾。',
    B1: '给杂志写一封读者来信，引用两篇里的事实，说明你的看法。先交代话题，再结合两篇的要点说明理由，最后收束。',
    B2: '给普通读者写一篇论证文章：比较两篇的观点，提出自己的立场。先提出问题，再比较和论证，最后总结。',
    C1: '综合两份材料：不加个人观点，把两篇的观点组织成一篇连贯的综合，自拟标题。按共同话题组织，忠实覆盖材料一、材料二的参考要点，不逐篇罗列。',
  }[level], length: { unit: 'words', min: { A1: 40, A2: 60, B1: 160, B2: 250, C1: 200 }[level], max: { A1: 60, A2: 80, B1: 180, B2: 300, C1: 240 }[level] } }
  if (rung === 2) return { id: 'retell', instruction: listening ? '不看原文，用自己的话写出听到的要点。' : '不看材料，用自己的话向没读过的人写出要点。', length: { unit: level.startsWith('A') ? 'sentences' : 'words', min: { A1: 3, A2: 5, B1: 80, B2: 120, C1: 150 }[level], max: { A1: 3, A2: 5, B1: 120, B2: 180, C1: 200 }[level] } }
  const section = (material.section ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const id = material.kind === 'listening-programme' ? 'radio' : ['textbook', 'listening-track'].includes(material.kind) ? 'textbook' : material.kind === 'literature' ? 'perspective' : /courrier/u.test(section) ? 'letter' : /journal/u.test(section) ? 'news' : /critique/u.test(section) ? 'review' : /editorial|evenement/u.test(section) ? 'argument' : level === 'B1' ? 'letter' : 'review'
  const instruction = {
    textbook: material.kind === 'listening-track' ? '照这条音轨的文体，写自己的消息、介绍或对话。写给一位新朋友，分开头、正文、结尾。' : '照这一页的文体，写自己的消息、介绍或邮件。写给一位新朋友，分开头、正文、结尾。',
    radio: '给社区电台写一段同类节目稿，讲身边的一件事，分开场、正文、结尾。',
    perspective: '换一个人物的视角重写这一节，写给故事的读者。分场景、经过、感受三部分。',
    letter: '给编辑回一封读者来信，表明同意还是反对。先交代观点，再给两个理由，最后收束。',
    news: '给社区读者写一则同类短讯，讲身边的一件事。分事情概况、经过、影响三部分。',
    review: '为准备选片的读者写一部你看过的电影的评论。先介绍，再分析，最后评价。',
    argument: '就同一个话题给普通读者写一篇论证文章。先提出问题，再用理由与例子论证，最后总结。',
  }[id]
  return { id, instruction, length: { unit: 'words', min: { A1: 40, A2: 60, B1: 160, B2: 250, C1: 250 }[level], max: { A1: 60, A2: 80, B1: 180, B2: null, C1: null }[level] } }
}
export const taskWords = (text) => [...text.matchAll(/\p{L}[\p{L}\p{M}\p{N}]*(?:[’'ʼ-][\p{L}\p{M}\p{N}]+)*/gu)]
const normalize = (text) => text.normalize('NFC').toLowerCase().replace(/[’ʼ]/gu, "'").replace(/\s+/gu, ' ').trim()
// The existing verb inventory avoids mistaking adjectives such as "premier" for infinitives.
const infinitives = new Set(knownVerbs())
export function usesTaskChunk(text, fr) {
  const words = normalize(fr).replace(/[,;:.!?]+$/u, '').split(' ')
  const phrase = (words.length > 1 && infinitives.has(words[0]) ? words.slice(1) : words).join(' ')
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`(?<![\\p{L}\\p{M}])${escaped}(?![\\p{L}\\p{M}])`, 'u').test(normalize(text))
}
export function taskLocalChecks(text, template, chunks, sourceText = '') {
  const words = taskWords(text), source = taskWords(sourceText).map((w) => normalize(w[0])), sequences = new Set()
  const n = TASK_RULES.overlapWords
  for (let i = 0; i <= source.length - n; i++) sequences.add(source.slice(i, i + n).join(' '))
  const overlaps = []
  for (let i = 0; i <= words.length - n; i++) if (sequences.has(words.slice(i, i + n).map((w) => normalize(w[0])).join(' '))) {
    const start = words[i].index, end = words[i + n - 1].index + words[i + n - 1][0].length, previous = overlaps.at(-1)
    if (previous && start <= previous.end) previous.end = end
    else overlaps.push({ start, end })
  }
  const sentences = [...new Intl.Segmenter('fr', { granularity: 'sentence' }).segment(text)].filter((s) => taskWords(s.segment).length).length
  const length = template.length, count = length?.unit === 'sentences' ? sentences : words.length
  return { words: words.length, sentences, lengthOk: !length || count >= length.min && (length.max == null || count <= length.max), chunks: chunks.map((c) => ({ id: c.id, used: usesTaskChunk(text, c.fr) })), overlaps }
}
export const taskPassed = (score, total) => Number.isFinite(score) && Number.isFinite(total) && total > 0 && score >= total * TASK_RULES.writingPass && score <= total
export function readingTaskResult(attempts, group) {
  const auto = group.questions.filter((q) => q.grading === 'auto')
  const answers = new Map(attempts.filter((a) => a.groupId === group.groupId && a.grading === 'auto').map((a) => [a.questionId, a]))
  const score = auto.filter((q) => answers.get(q.id)?.correct).length
  return { score, total: auto.length, enough: auto.length >= TASK_RULES.minimumAuto,
    passed: auto.length >= TASK_RULES.minimumAuto && auto.every((q) => answers.has(q.id)) && score >= auto.length * TASK_RULES.readingPass }
}
