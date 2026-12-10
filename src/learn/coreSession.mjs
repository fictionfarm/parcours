import { itemExcluded, materialWithdrawn, pruneTask } from './pruning.mjs'
import { listened, listenedEnough, sameUnit, viewed, unitProgress } from './mainline.mjs'
import { stepsForUnit } from './unitSteps.mjs'
import { validQuizEvent, quizFocusTask, quizState } from './unitQuiz.mjs'
import { chunkTaskDone, validChunkId, CHUNK_MAINLINE_SIZE } from './chunks.mjs'

const validChunkTask = (task) => task.chunkIds === undefined || task.kind === 'conjugation' && Array.isArray(task.chunkIds)
  && task.chunkIds.length <= CHUNK_MAINLINE_SIZE && new Set(task.chunkIds).size === task.chunkIds.length && task.chunkIds.every(validChunkId)

export function validRotations(task) {
  if (task.rotations === undefined) return true
  if (!task.rotations || typeof task.rotations !== 'object' || Array.isArray(task.rotations)) return false
  const owners = new Set(), types = ['choice', 'cloze', 'form'], id = /^[a-z0-9-]{2,41}$/u
  return Object.entries(task.rotations).every(([replacement, r]) => {
    if (task.kind !== 'grammar' || task.line !== 'focus' || !id.test(replacement) || !r || typeof r.forItemId !== 'string'
      || !id.test(r.forItemId) || r.forItemId === replacement || owners.has(r.forItemId)
      || !task.reviewIds.includes(replacement) || task.itemIds.includes(replacement)
      || [...task.reviewIds, ...task.itemIds].includes(r.forItemId)
      || !types.includes(r.fromType) || !types.includes(r.toType) || r.fromType === r.toType
      || typeof r.topic !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(r.topic)) return false
    owners.add(r.forItemId)
    return true
  })
}

/** Crash-truncated or malformed event rows must not hide valid learning history. */
export function validMainlineEvent(event) {
  if (!event || typeof event.sessionId !== 'string' || !event.sessionId || !Number.isFinite(Date.parse(event.at))) return false
  if (['quiz-policy-started', 'quiz-started', 'quiz-finished', 'unit-cleared'].includes(event.type)) return validQuizEvent(event)
  if (!event.sourceRef?.id) return false
  if (event.type === 'session-started') return ['core', 'extra'].includes(event.mode) && Array.isArray(event.tasks) && event.tasks.length === 4
    && event.tasks.every((t) => t && typeof t.activityId === 'string' && t.sourceRef?.id && ['input', 'focus', 'output', 'fluency'].includes(t.line) && ['pages', 'media', 'reviewIds', 'itemIds'].every((key) => Array.isArray(t[key])) && validRotations(t) && validChunkTask(t))
  if (event.type === 'material-selected') return typeof event.activityId === 'string' && event.material?.episode?.id === event.itemId && Boolean(event.material?.source?.id)
  return ['listened', 'core-complete'].includes(event.type)
}

/** Validate result rows against their preceding frozen start, not just their shape. */
export function validMainlineHistory(events) {
  const starts = new Map()
  return events.filter((event) => {
    if (!validMainlineEvent(event)) return false
    if (event.type === 'quiz-started') starts.set(event.activityId, event)
    if (event.type !== 'quiz-finished') return true
    const start = starts.get(event.activityId)
    return Boolean(start && validQuizEvent(event, start))
  })
}

export const dayOf = (value) => {
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const inActivity = (records, field, id) => (records[field] ?? []).filter((r) => r.activityId === id)
export function taskDone(task, records) {
  const originalCount = task.reviewIds.length + task.itemIds.length
  task = pruneTask(task, records.pruning)
  if (task.kind === 'textbook-listening') return inActivity(records, 'listening', task.activityId).some((r) => r.sourceRef?.id === task.bookId && r.sourceRef.media === task.media[0]?.id)
  if (task.kind === 'relisten') return (records.mainline ?? []).some((e) => e.type === 'listened'
    && e.sourceRef?.id === task.bookId && e.sourceRef.media === task.media[0]?.id
    && Date.parse(e.at) > Date.parse(task.startedAt) && listenedEnough(e.played, e.duration))
  if (task.kind === 'textbook') return task.pages.length > 0 && task.pages.every((p) => viewed(records, task.bookId, p.page)) && task.media.every((m) => listened(records, task.bookId, m.id))
  if (task.kind === 'quiz') return quizState(task.sourceRef, records).passed
  if (task.kind === 'grammar' || task.kind === 'quiz-review') {
    const attempts = new Set(inActivity(records, 'attempts', task.activityId).filter((r) => r.kind === 'first').map((r) => r.itemId))
    const questions = [...task.reviewIds, ...task.itemIds]
    return (questions.length > 0 || originalCount > 0) && questions.every((id) => attempts.has(id))
  }
  if (task.kind === 'writing') return inActivity(records, 'writing', task.activityId).some((r) => r.sujetId === task.itemId && r.corrections.every((c) => typeof c.accepted === 'boolean'))
  if (task.kind === 'speaking') return inActivity(records, 'speaking', task.activityId).some((r) => r.documentId === task.itemId)
  if (task.kind === 'conjugation') return inActivity(records, 'fluency', task.activityId).some((r) => r.kind === 'round-complete') && chunkTaskDone(task, records.fluency ?? [])
  if (task.kind === 'retell') return inActivity(records, 'fluency', task.activityId).some((r) => r.kind === 'retell' && r.rounds.length === 3)
  if (task.kind === 'reading') return inActivity(records, 'reading', task.activityId).some((r) => r.docId === task.itemId && r.from <= task.from && r.to >= task.to)
  if (task.kind === 'listening') {
    const material = (records.mainline ?? []).find((e) => e.type === 'material-selected' && e.activityId === task.activityId)
    return Boolean(material) && inActivity(records, 'listening', task.activityId).some((r) => r.sourceId === task.sourceId && r.episodeId === material.itemId)
  }
  return false
}
export function sessionProgress(session, records, manifests = [], exerciseOptions = {}) {
  const book = manifests.find((b) => b.id === session.sourceRef.id)
  const unit = book?.units.find((u) => String(u.unit) === session.sourceRef.unit)
  const input = unit ? stepsForUnit(book, unit) : undefined
  const seen = input ? input.inputPages.filter((p) => viewed(records, book.id, p.page)).length + input.audio.filter((m) => listened(records, book.id, m.id)).length : 0
  const total = input ? input.inputPages.length + input.audio.length : 0
  // Missing manifests keep the output required; they must never cause premature completion.
  const locked = Boolean(input) && (total === 0 || seen / total < 0.5)
  const current = unit ? unitProgress(book, unit, manifests, records, undefined, exerciseOptions) : undefined
  const tasks = session.tasks.map((task) => quizFocusTask(task, current, session.at)).map((task) => ({ ...pruneTask(task, records.pruning), done: taskDone(task, records),
    locked: task.line === 'output' && locked,
    included: !(task.line === 'output' && locked) && !['input-complete', 'focus-complete'].includes(pruneTask(task, records.pruning).kind) }))
  const open = tasks.filter((task) => task.included)
  return { ...session, tasks, done: open.filter((task) => task.done).length, total: open.length, complete: open.length > 0 && open.every((task) => task.done) }
}

/** An unfinished selection survives midnight. Completion day, not start day, ends a core. */
export function activeCore(records, today, manifests = [], exerciseOptions = {}) {
  const starts = (records.mainline ?? []).filter((e) => e.type === 'session-started' && e.mode === 'core')
  const last = starts.at(-1)
  if (!last) return undefined
  const progress = sessionProgress(last, records, manifests, { ...exerciseOptions, today })
  const completion = (records.mainline ?? []).find((e) => e.type === 'core-complete' && e.sessionId === last.sessionId)
  return !progress.complete || !completion || dayOf(completion.at) >= today ? progress : undefined
}

/** Inputs are candidates, never network/model calls. Only identifiers are persisted. */
export function makeSession({ current, records, today, at, candidates, mode = 'core', serial = 0 }) {
  if (!current) return undefined
  current = { ...current, audio: current.audio.filter((m) => !materialWithdrawn(records.pruning, 'textbook', current.bookId) && !materialWithdrawn(records.pruning, 'audio', `${current.bookId}:${m.id}`)),
    inputPages: materialWithdrawn(records.pruning, 'textbook', current.bookId) ? [] : current.inputPages }
  const previous = (records.mainline ?? []).filter((e) => e.type === 'session-started' && e.mode === 'core').at(-1)
  const outputKind = previous?.tasks.find((task) => task.line === 'output')?.kind === 'writing' ? 'speaking' : previous ? 'writing' : 'writing'
  const fluencyKind = current.unlocked && previous?.tasks.find((task) => task.line === 'fluency')?.kind === 'conjugation' ? 'retell' : 'conjugation'
  const sessionId = `${mode}-${today}-${current.bookId}-${current.unit}${mode === 'extra' ? `-${serial}` : ''}`
  const pages = current.inputPages.filter((p) => !viewed(records, current.bookId, p.page)).slice(0, 2)
  // Re-open a read page whose audio is still pending; do not lose it by paging on.
  const pendingAudio = current.audio.filter((m) => !listened(records, current.bookId, m.id))
  if (!pages.length && pendingAudio.length) {
    const page = current.inputPages.find((p) => pendingAudio.some((m) => m.page === p.page || m.locations?.some((l) => l.page === p.page)))
    if (page) pages.push(page)
  }
  const media = current.audio.filter((m) => pages.some((p) => m.page === p.page || m.locations?.some((l) => l.page === p.page)))
  const base = (line, kind) => ({ line, kind, activityId: `${sessionId}:${line}`, sourceRef: current.sourceRef, pages: [], media: [], reviewIds: [], itemIds: [] })
  const lastHeard = (medium) => Math.max(0, ...(records.mainline ?? []).filter((e) => e.type === 'listened' && e.sourceRef?.id === current.bookId && e.sourceRef.media === medium.id).map((e) => Date.parse(e.at)))
  const replay = [...current.audio].sort((a, b) => lastHeard(a) - lastHeard(b))[0]
  const lastBlind = (medium) => Math.max(0, ...(records.listening ?? []).filter((r) => r.sourceRef?.id === current.bookId && r.sourceRef.media === medium.id).map((r) => Date.parse(r.at)))
  const blind = mode === 'extra' ? [...current.audio].sort((a, b) => lastBlind(a) - lastBlind(b))[0] : undefined
  const fallback = current.level === 'A1'
    ? replay ? { ...base('input', 'relisten'), bookId: current.bookId, media: [replay], startedAt: at,
      pages: current.inputPages.filter((p) => replay.page === p.page || replay.locations?.some((l) => l.page === p.page)).slice(0, 1) }
      : { ...base('input', 'input-complete'), reason: '本单元输入已完成' }
    : { ...candidates.input, ...base('input', candidates.input?.kind ?? 'unavailable') }
  const output = candidates[outputKind]
  const audio = current.audio[0]
  const focusStatus = current.steps.find((step) => step.id === 'focus')?.status
  const focusComplete = mode === 'core' && (focusStatus === 'complete' || focusStatus === 'not-applicable')
    && !(candidates.reviewIds?.length) && !(candidates.itemIds?.length)
  const focusReason = focusStatus === 'not-applicable' ? '本单元尚无可用练习，语言聚焦不适用。' : '本单元语言聚焦已完成，剩余题目可在加练中继续。'
  const tasks = [
    blind ? { ...base('input', 'textbook-listening'), bookId: current.bookId, media: [blind] }
      : pages.length ? { ...base('input', 'textbook'), bookId: current.bookId, pages, media } : fallback,
    { ...base('focus', focusComplete ? 'focus-complete' : 'grammar'), ...(focusComplete ? { reason: focusReason } : {}), bookId: current.bookId, pages: current.focusPages,
      reviewIds: candidates.reviewIds ?? [], itemIds: candidates.itemIds ?? [], ...(candidates.rotations ? { rotations: structuredClone(candidates.rotations) } : {}), exerciseKinds: candidates.exerciseKinds ?? {}, exerciseSources: candidates.exerciseSources ?? {} },
    { ...output, ...base('output', outputKind) },
    fluencyKind === 'retell' && audio ? { ...base('fluency', 'retell'), bookId: current.bookId, media: [audio] }
      : { ...base('fluency', 'conjugation'), count: 10, tenses: candidates.tenses ?? ['présent'], verbs: candidates.verbs,
        ...(candidates.chunkIds?.length ? { chunkIds: [...candidates.chunkIds].filter((id) => !itemExcluded(records.pruning, id)).slice(0, CHUNK_MAINLINE_SIZE) } : {}) },
  ]
  return { type: 'session-started', sessionId, at, day: today, mode, level: current.level, sourceRef: current.sourceRef, tasks: tasks.map((task) => pruneTask(task, records.pruning)) }
}

export function sessionUnit(session, position, manifests, records, bank, progress) {
  return position.units.find((u) => sameUnit(session?.sourceRef, u.bookId, u.unit))
    ?? (() => { const book = manifests.find((b) => b.id === session?.sourceRef.id), unit = book?.units.find((u) => String(u.unit) === session?.sourceRef.unit); return unit ? progress(book, unit, manifests, records, bank) : undefined })()
}
