// A quiz freezes distinct item IDs. No answers or derived progress are stored here.
export const QUIZ_SIZE = 20
export const QUIZ_MIN_SIZE = 5
export const QUIZ_CONJUGATION_LIMIT = 4
export const QUIZ_RECORD_STREAMS = ['textbook', 'mainline', 'attempts', 'writing', 'speaking', 'fluency']
const own = (ref, unit) => ref?.kind === 'textbook' && ref.id === unit.id && String(ref.unit) === String(unit.unit)
const day = (value) => {
  const d = new Date(value)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const hash = (text) => {
  let value = 2166136261
  for (const char of text) value = Math.imul(value ^ char.codePointAt(0), 16777619)
  return value >>> 0
}
const source = (item) => item.exerciseKind === 'conjugation' ? 'conjugation' : item.source === 'books' || item.sourceRef?.kind === 'book' ? 'books' : item.source === 'acfle' ? 'acfle' : 'grammar'

/** Priority tiers are strict. Within a tier, round-robin sources; oldest within each source.
 * Previous-quiz mistakes stay ahead of older mistakes even after same-day review.
 */
export function selectQuizItems(exercises, attempts = [], { seed = '', wrongIds = [], flaggedIds = [] } = {}) {
  const history = new Map(), wrong = new Set(wrongIds), flagged = new Set(flaggedIds)
  for (const attempt of attempts) {
    if (attempt.kind !== 'first') continue
    const previous = history.get(attempt.itemId)
    history.set(attempt.itemId, { wrong: previous?.wrong || !attempt.correct, at: previous?.at > attempt.at ? previous.at : attempt.at })
  }
  const selected = [], counts = new Map(), seen = new Set()
  const pool = exercises.filter((item) => !flagged.has(item.id) && !seen.has(item.id) && seen.add(item.id))
  const conjugationLimit = Math.max(QUIZ_CONJUGATION_LIMIT, QUIZ_SIZE - pool.filter((item) => source(item) !== 'conjugation').length)
  const tier = (item) => !history.has(item.id) ? 0 : wrong.has(item.id) ? 1 : history.get(item.id).wrong ? 2 : 3
  for (let rank = 0; rank < 4; rank++) {
    const groups = new Map()
    for (const item of pool.filter((item) => tier(item) === rank)) {
      const key = source(item)
      groups.set(key, [...(groups.get(key) ?? []), item])
    }
    for (const list of groups.values()) list.sort((a, b) => (history.get(a.id)?.at ?? '').localeCompare(history.get(b.id)?.at ?? '') || hash(`${seed}:${a.id}`) - hash(`${seed}:${b.id}`))
    while (selected.length < QUIZ_SIZE) {
      const keys = [...groups.keys()].filter((key) => groups.get(key).length && (key !== 'conjugation' || (counts.get(key) ?? 0) < conjugationLimit))
        .sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0) || a.localeCompare(b))
      if (!keys.length) break
      const key = keys[0]
      selected.push(groups.get(key).shift().id)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return selected
}

/** First persisted answer wins, including after retries, reloads and duplicate requests. */
export function quizProgress(start, records = {}) {
  const first = new Map()
  for (const attempt of records.attempts ?? []) {
    if (attempt.activityId === start.activityId && attempt.kind === 'first' && own(attempt.unitRef, start.sourceRef)
      && start.itemIds.includes(attempt.itemId) && !first.has(attempt.itemId)) first.set(attempt.itemId, attempt)
  }
  const answers = start.itemIds.flatMap((id) => first.has(id) ? [first.get(id)] : [])
  const remainingIds = start.itemIds.filter((id) => !first.has(id))
  const correct = answers.filter((a) => a.correct).length
  return { answers, remainingIds, wrongIds: answers.filter((a) => !a.correct).map((a) => a.itemId), correct, total: start.itemIds.length,
    complete: !remainingIds.length, passed: !remainingIds.length && correct * 5 >= start.itemIds.length * 4 }
}

export function quizState(ref, records = {}, today = day(new Date()), unlocked = false, optional = false, availableCount = QUIZ_SIZE) {
  const events = (records.mainline ?? []).filter((e) => own(e.sourceRef, ref))
  const starts = events.filter((e) => e.type === 'quiz-started' && validQuizEvent(e)), latest = starts.at(-1)
  const finishes = events.filter((e) => e.type === 'quiz-finished' && starts.some((s) => s.activityId === e.activityId && validQuizEvent(e, s)))
  const finished = finishes.find((e) => e.activityId === latest?.activityId)
  const best = finishes.reduce((best, e) => !best || e.correct * best.total > best.correct * e.total ? e : best, undefined)
  const passed = finishes.some((e) => e.passed)
  const passing = finishes.find((e) => e.passed)
  const active = latest && !finished ? latest : undefined
  // Frozen quizzes and old passing results remain valid even if the available pool shrinks.
  const notApplicable = !active && !passed && availableCount < QUIZ_MIN_SIZE
  const canStart = !notApplicable && (unlocked || optional) && !passed && (!finished || day(finished.at) < today)
  return { latest, finished, active, best: best?.correct ?? 0, bestTotal: best?.total ?? 0, passed, passedAt: passing?.at,
    passedStart: passing ? starts.find((s) => s.activityId === passing.activityId) : undefined, optional, canStart, unlocked,
    notApplicable, total: active?.itemIds.length ?? Math.min(QUIZ_SIZE, availableCount),
    wrongIds: latest ? quizProgress(latest, records).wrongIds : [] }
}

export function quizStatusLabel(state) {
  if (state.passed) return `已通过（最好成绩 ${state.best}/${state.bestTotal}）`
  if (state.notApplicable) return '不适用'
  if (state.active) return state.optional ? '可选 · 继续测验' : '继续测验'
  if (state.finished) return `${state.optional ? '可选 · ' : ''}未通过（上次 ${state.finished.correct}/${state.finished.total}，${state.canStart ? '可以重测' : '明天可重测'}）`
  return state.optional ? '可选' : state.canStart ? '可以测验' : '尚未开放'
}

export function validQuizEvent(event, start) {
  if (!event) return false
  if (event.type === 'quiz-policy-started') return event.version === 1 && QUIZ_RECORD_STREAMS.every((key) => Number.isInteger(event.recordCounts?.[key]) && event.recordCounts[key] >= 0)
  if (typeof event.activityId !== 'string' || !event.activityId || event.activityId.length > 160 || event.sourceRef?.kind !== 'textbook' || !event.sourceRef.id || event.sourceRef.unit === undefined) return false
  const validSize = (total) => Number.isInteger(total) && total >= QUIZ_MIN_SIZE && total <= QUIZ_SIZE
  if (event.type === 'quiz-started') return Array.isArray(event.itemIds) && validSize(event.itemIds.length) && new Set(event.itemIds).size === event.itemIds.length && event.itemIds.every((id) => /^[a-z0-9-]{2,41}$/u.test(id))
  if (event.type === 'quiz-finished') return validSize(event.total) && Number.isInteger(event.correct) && event.correct >= 0 && event.correct <= event.total
    && event.passed === (event.correct * 5 >= event.total * 4)
    && (!start || start.type === 'quiz-started' && validQuizEvent(start) && start.activityId === event.activityId && own(event.sourceRef, start.sourceRef) && event.total === start.itemIds.length)
  return event.type === 'unit-cleared'
}

/** Counts mark the old history boundary without rewriting records or storing completion scores. */
export function preQuizRecords(records) {
  const policy = (records.mainline ?? []).find((e) => e.type === 'quiz-policy-started')
  return policy ? Object.fromEntries(QUIZ_RECORD_STREAMS.map((key) => [key, (records[key] ?? []).slice(0, policy.recordCounts[key])])) : undefined
}

/** The focus slot shows the quiz once the unit's prerequisites are done. A quiz passed during this
 * session keeps that slot (as a done quiz), so the session's frozen grammar task cannot block core-complete. */
export function quizFocusTask(task, current, startedAt) {
  if (task.line !== 'focus' || !current?.prerequisitesComplete) return task
  const state = current.quiz
  const passedHere = state.passed && !current.legacyComplete && state.passedStart && typeof startedAt === 'string'
    && Date.parse(state.passedAt) >= Date.parse(startedAt)
  if (passedHere) return { ...task, kind: 'quiz', sourceRef: current.sourceRef, count: state.passedStart.itemIds.length,
    activityId: state.passedStart.activityId, itemIds: state.passedStart.itemIds, reviewIds: [], rotations: undefined, pages: [] }
  if (current.complete) return task
  const review = state.finished && !state.canStart && !state.active
  return { ...task, kind: review ? 'quiz-review' : 'quiz', sourceRef: current.sourceRef,
    count: state.total,
    activityId: review ? `review-${state.latest.activityId}` : state.active?.activityId ?? `quiz-pending-${current.bookId}-${current.unit}`,
    itemIds: review ? state.wrongIds : state.active?.itemIds ?? [], reviewIds: [], rotations: undefined, pages: [] }
}
