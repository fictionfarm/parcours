import { practiceExclusions, itemExcluded, pruneTask } from './pruning.mjs'
import { unitExerciseSet, GRAMMAR_BANK } from './unitExercises.mjs'
import { BOOK_ORDER, LEVELS, STEP_LABELS, levelOf, stepsForUnit } from './unitSteps.mjs'
import { preQuizRecords, quizState, selectQuizItems } from './unitQuiz.mjs'
import { chunkTaskDone } from './chunks.mjs'

export const sameUnit = (ref, bookId, unit) => ref?.kind === 'textbook' && ref.id === bookId && String(ref.unit) === String(unit)
export const viewed = (records, bookId, page) => (records.textbook ?? []).some((e) => e.type === 'page-view' && e.sourceRef?.id === bookId && e.sourceRef.page === page)
export const listened = (records, bookId, mediumId) => (records.mainline ?? []).some((e) => e.type === 'listened' && e.sourceRef?.id === bookId && e.sourceRef.media === mediumId)
export function listenedEnough(played, duration) {
  return Number.isFinite(played) && Number.isFinite(duration) && duration > 0 && played >= duration * 0.8
}
/** Output opens once half of the unit's input (pages + audio) is done: 17 → 9. */
export const outputUnlockAt = (total) => Math.ceil(total / 2)
const status = (done, started, locked = false) => done ? 'complete' : locked ? 'locked' : started ? 'active' : 'pending'
/** A step with nothing to do in this unit (no exercises, no vocabulary pages) counts toward completion without claiming it was done. */
const settled = (step) => step.status === 'complete' || step.status === 'not-applicable'

/** Everything here is recomputed from content and append-only learning facts. */
function firstFiveProgress(book, unit, records, bank, exerciseOptions) {
  const content = stepsForUnit(book, unit)
  const { level, inputPages, audio, focusPages, vocabularyPages } = content
  const pagesSeen = inputPages.filter((p) => viewed(records, book.id, p.page)).length
  const audioHeard = audio.filter((m) => listened(records, book.id, m.id)).length
  const total = inputPages.length + audio.length
  const inputDone = inputPages.length > 0 && pagesSeen === inputPages.length && audioHeard === audio.length
  const inputUnlockAt = outputUnlockAt(total)
  const unlocked = total > 0 && pagesSeen + audioHeard >= inputUnlockAt
  const own = (record) => sameUnit(record.unitRef ?? record.sourceRef, book.id, unit.unit)
  const writings = (records.writing ?? []).filter(own).filter((r) => r.corrections.every((c) => typeof c.accepted === 'boolean'))
  const speakings = (records.speaking ?? []).filter(own)
  const fluency = (records.fluency ?? []).filter(own)
  const originalExercises = unitExerciseSet(book.id, unit.unit, level, { ...exerciseOptions, bank })
  const exercises = originalExercises.filter((item) => !itemExcluded(records.pruning, item.id))
  const attempted = new Set((records.attempts ?? []).filter((a) => own(a) || a.rotation).filter((a) => a.kind === 'first').map((a) => a.itemId))
  const exercisesDone = exercises.filter((item) => attempted.has(item.id)).length
  const focusTarget = Math.min(exercises.length, 60)
  const focusDone = focusTarget > 0 && exercisesDone >= focusTarget || originalExercises.length > 0 && exercises.length === 0
  const focusSeen = focusPages.filter((p) => viewed(records, book.id, p.page)).length
  const vocabularyMerged = level === 'A1' || level === 'A2'
  const vocabularyDone = vocabularyMerged ? inputDone : vocabularyPages.every((p) => viewed(records, book.id, p.page))
  const fluencyDone = fluency.some((r) => {
    if (r.kind === 'retell') return r.rounds.length === 3
    if (r.kind !== 'round-complete') return false
    const task = (records.mainline ?? []).flatMap((e) => e.type === 'session-started' ? e.tasks : []).find((t) => t.activityId === r.activityId)
    return !task || chunkTaskDone(pruneTask(task, records.pruning), fluency)
  })
  const steps = [
    { id: 'input', status: status(inputDone, pagesSeen + audioHeard > 0), pages: inputPages },
    originalExercises.length === 0
      ? { id: 'focus', status: 'not-applicable', pages: focusPages, reason: '本单元尚无可用练习，等待题库接入。' }
      : { id: 'focus', status: status(focusDone, focusSeen > 0 || exercisesDone > 0), pages: focusPages },
    !vocabularyMerged && vocabularyPages.length === 0
      ? { id: 'vocabulary', status: 'not-applicable', pages: vocabularyPages, reason: '本单元没有词汇页。' }
      : { id: 'vocabulary', status: status(vocabularyDone, vocabularyPages.some((p) => viewed(records, book.id, p.page))), pages: vocabularyPages },
    { id: 'output', status: status(writings.length > 0 && speakings.length > 0, writings.length + speakings.length > 0, !unlocked), pages: content.outputPages },
    { id: 'fluency', status: status(fluencyDone, fluency.length > 0), pages: [] },
  ].map((step) => ({ ...step, name: STEP_LABELS[step.id] }))
  return { bookId: book.id, unit: String(unit.unit), title: unit.title, sourceRef: { kind: 'textbook', id: book.id, unit: String(unit.unit), label: book.sourceRef.label },
    ...content, exercises, exercisesDone, focusTarget, pagesSeen, audioHeard, inputTotal: total, inputUnlockAt, unlocked, steps,
    nextStep: steps.find((step) => ['pending', 'active'].includes(step.status) && !step.reason),
    complete: steps.every(settled) }
}

export function unitProgress(book, unit, manifests, records = {}, bank = GRAMMAR_BANK, exerciseOptions = {}) {
  const progress = firstFiveProgress(book, unit, records, bank, exerciseOptions)
  const old = preQuizRecords(records)
  const legacyComplete = Boolean(old && firstFiveProgress(book, unit, old, bank, exerciseOptions).complete)
  const availableCount = selectQuizItems(progress.exercises, [], { flaggedIds: [...practiceExclusions((records.flags ?? []).map((f) => f.itemId), records.pruning)] }).length
  const quiz = quizState(progress.sourceRef, records, exerciseOptions.today, progress.complete, legacyComplete, availableCount)
  const steps = [...progress.steps, { id: 'quiz', name: STEP_LABELS.quiz, pages: [],
    status: quiz.passed ? 'complete' : quiz.notApplicable ? 'not-applicable' : quiz.active ? 'active' : quiz.canStart ? 'pending' : 'locked',
    reason: quiz.notApplicable ? '本单元题目不足 5 道，不设测验' : undefined }]
  return { ...progress, steps, quiz, legacyComplete, prerequisitesComplete: progress.complete,
    nextStep: steps.find((step) => ['pending', 'active'].includes(step.status) && !step.reason),
    complete: legacyComplete || progress.complete && (quiz.passed || quiz.notApplicable) }
}

/** Where the main line begins, from 设置 (settings.startLevel). An archive without one starts at A1, as before. */
export const START_LEVELS = LEVELS
export const startLevelOf = (settings) => START_LEVELS.includes(settings?.startLevel) ? settings.startLevel : 'A1'
/** A book below the chosen start level: its units stay open to study but the main line does not wait for them. */
export const beforeStart = (bookId, records) => LEVELS.indexOf(levelOf(bookId)) < LEVELS.indexOf(startLevelOf(records?.settings))
/** After the start level moves, an unfinished core session is not resumed when its unit is now below the start,
    or in a later book than the main line's position (the start was moved down). Its records stay as they are. */
export const leftCore = (unit, position, records) => Boolean(unit && !unit.complete && (beforeStart(unit.bookId, records)
  || position?.current && BOOK_ORDER.indexOf(unit.bookId) > BOOK_ORDER.indexOf(position.current.bookId)))

export function mainlinePosition(manifests, records = {}, bank = GRAMMAR_BANK, exerciseOptions = {}) {
  const units = []
  for (const bookId of BOOK_ORDER) {
    const book = manifests.find((b) => b.id === bookId)
    // Skipped books are not waited for: one that is missing or incomplete does not hold the main line.
    const skipped = beforeStart(bookId, records)
    if (!book?.units.length) { if (skipped) continue; return { units, current: undefined, missingBook: bookId, complete: false } }
    const ordered = [...book.units].sort((a, b) => a.startPage - b.startPage)
    if (!skipped && bookId === 'latelier-a1' && !ordered.some((unit) => String(unit.unit) === '0')) return { units, current: undefined, missingBook: bookId, complete: false }
    for (const unit of ordered) {
      const progress = unitProgress(book, unit, manifests, records, bank, exerciseOptions)
      // Nothing is recorded for a skipped unit: it is simply not complete, and not where the main line is.
      units.push(skipped && !progress.complete ? { ...progress, skipped: true } : progress)
    }
    const current = units.find((unit) => !unit.complete && !unit.skipped)
    if (current) return { units, current, complete: false }
  }
  return { units, current: undefined, complete: true }
}
