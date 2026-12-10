import { practiceExclusions, itemExcluded, materialWithdrawn } from '../src/learn/pruning.mjs'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { appendFileSafe, ensureDirectory } from './safeFiles.mjs'
import { join } from 'node:path'
import { createLearnStore, learnDirectory, LearnError } from './learn.mjs'
import { contentDirectory } from './contentStore.mjs'
import { contentItemRoot } from './contentLibrary.mjs'
import { safePath } from './textbooks/paths.mjs'
import { sourceRef } from '../src/learn/sourceRef.mjs'
import { mainlinePosition, listenedEnough, sameUnit, leftCore } from '../src/learn/mainline.mjs'
import { activeCore, dayOf, makeSession, sessionProgress, sessionUnit, validRotations } from '../src/learn/coreSession.mjs'
import { unitProgress } from '../src/learn/mainline.mjs'
import { BOOK_ORDER, levelOf } from '../src/learn/unitSteps.mjs'
import { readChunks } from './chunks.mjs'
import { CONNECTEUR_CHUNKS } from '../src/learn/connecteurChunks.mjs'
import { CHUNK_MAINLINE_SIZE, eligibleChunks, validChunkId } from '../src/learn/chunks.mjs'
import { unitExerciseSet, GRAMMAR_BANK, createUnitExerciseRegistry } from '../src/learn/unitExercises.mjs'
import { acfleContexts, createAcfleCache } from '../src/learn/acfle.mjs'
import { readAcfleUnit } from './acfle/index.mjs'
import { createBooksCache } from '../src/learn/books.mjs'
import { readBookUnit } from './books/routes.mjs'
import { QUIZ_RECORD_STREAMS, QUIZ_MIN_SIZE, quizProgress, selectQuizItems } from '../src/learn/unitQuiz.mjs'

const queues = new Map()
const jsonFile = async (path) => JSON.parse(await readFile(path, 'utf8'))
async function bundledBank() {
  const batches = await Promise.all([1, 2, 3, 4].map((n) => jsonFile(new URL(`../content/grammar/batch-0${n}.json`, import.meta.url))))
  return batches.flatMap((b) => b.items).filter((i) => i.status === 'online')
}
export function createMainlineStore({ directory = learnDirectory(), content = contentDirectory(), now = () => new Date(), bank: suppliedBank } = {}) {
  const path = join(directory, 'mainline.jsonl'), learn = createLearnStore(directory)
  const bank = () => suppliedBank ? Promise.resolve(suppliedBank) : bundledBank()
  const acfle = createAcfleCache(), registry = createUnitExerciseRegistry()
  registry.register('acfle', acfle.provider)
  const bookExercises = createBooksCache()
  registry.register('books', bookExercises.provider)
  const exerciseOptions = { registry }
  const progressOptions = () => ({ ...exerciseOptions, today: dayOf(now().toISOString()) })
  async function loadExercises(books, records) {
    await Promise.all(acfleContexts(books, records).map(async ([book, unit]) => {
      const [siteItems, bookItems] = await Promise.all([readAcfleUnit(content, `${book}:${unit}`), readBookUnit(content, `${book}:${unit}`)])
      acfle.set(book, unit, siteItems)
      bookExercises.set(book, unit, bookItems)
    }))
  }
  async function catalogue() {
    const books = []
    for (const id of BOOK_ORDER) {
      try {
        const book = await jsonFile(await safePath(contentItemRoot(content, 'textbooks', id), `${id}/manifest.json`))
        books.push({ ...book, chunks: await readChunks(join(contentItemRoot(content, 'textbooks', id), id), { bookId: id, level: levelOf(id), units: book.units }) })
      }
      catch (error) { if (error.code !== 'ENOENT') throw error }
    }
    return books
  }
  async function append(event) {
    await ensureDirectory(directory)
    const raw = await readFile(path, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e })
    await appendFileSafe(path, `${raw && !raw.endsWith('\n') ? '\n' : ''}${JSON.stringify(event)}\n`)
    return event
  }
  function exclusive(action) {
    const next = (queues.get(path) ?? Promise.resolve()).then(action)
    const settled = next.catch(() => {})
    queues.set(path, settled)
    void settled.then(() => { if (queues.get(path) === settled) queues.delete(path) })
    return next
  }
  async function complete(records, books) {
    const last = records.mainline.filter((e) => e.type === 'session-started' && e.mode === 'core').at(-1)
    if (last && sessionProgress(last, records, books, progressOptions()).complete && !records.mainline.some((e) => e.type === 'core-complete' && e.sessionId === last.sessionId)) {
      const event = await append({ type: 'core-complete', at: now().toISOString(), sessionId: last.sessionId, sourceRef: last.sourceRef })
      records.mainline.push(event)
      return event
    }
  }
  async function ensureQuizPolicy() {
    const records = await learn.records()
    if (!records.mainline.some((e) => e.type === 'quiz-policy-started')) {
      await append({ type: 'quiz-policy-started', version: 1, at: now().toISOString(), sessionId: 'quiz-policy-v1',
        recordCounts: Object.fromEntries(QUIZ_RECORD_STREAMS.map((key) => [key, (records[key] ?? []).length])) })
    }
  }
  async function quizUnit(ref, records) {
    const books = await catalogue(), items = await bank()
    await loadExercises(books, records)
    const book = books.find((b) => b.id === ref?.id), unit = book?.units.find((u) => sameUnit(ref, book.id, u.unit))
    if (!unit) throw new LearnError('没有找到这个单元。')
    return unitProgress(book, unit, books, records, items, progressOptions())
  }
  async function finishQuiz(records, start) {
    const previous = records.mainline.find((e) => e.type === 'quiz-finished' && e.activityId === start.activityId)
    const result = quizProgress(start, records)
    if (!result.complete) throw new LearnError('还没有完成全部测验题。')
    const event = previous ?? await append({ type: 'quiz-finished', at: now().toISOString(), sessionId: start.sessionId,
      activityId: start.activityId, sourceRef: start.sourceRef, correct: result.correct, total: result.total, passed: result.passed })
    // A retry also repairs a crash between the result and its unit-cleared record.
    if (event.passed && !records.mainline.some((e) => e.type === 'unit-cleared' && sameUnit(e.sourceRef, start.sourceRef.id, start.sourceRef.unit))) {
      await append({ type: 'unit-cleared', at: now().toISOString(), sessionId: start.sessionId, activityId: start.activityId, sourceRef: start.sourceRef })
    }
    return event
  }
  return {
    catalogue,
    utilityCatalogue: async () => {
      const records = await learn.records(), books = await catalogue()
      await loadExercises(books, records)
      const items = suppliedBank ?? GRAMMAR_BANK
      const units = acfleContexts(books, records).map(([bookId, unit]) => ({ bookId, unit, level: levelOf(bookId),
        items: unitExerciseSet(bookId, unit, levelOf(bookId), { ...exerciseOptions, bank: items }) }))
      const position = mainlinePosition(books, records, items, progressOptions())
      return { books, units, currentLevel: position.current?.level ?? (position.complete ? position.units.at(-1)?.level : levelOf(position.missingBook)),
        items: [...new Map([...items, ...units.flatMap((u) => u.items)].map((i) => [i.id, i])).values()] }
    },
    ensureQuizPolicy: () => exclusive(ensureQuizPolicy),
    quizStart: (input = {}) => exclusive(async () => {
      await ensureQuizPolicy()
      const records = await learn.records(), current = await quizUnit(input.sourceRef, records)
      const state = current.quiz
      if (state.active) return state.active
      if (state.passed) return state.latest
      if (state.notApplicable) throw new LearnError('本单元题目不足 5 道，不设测验', 409)
      if (!state.canStart) throw new LearnError(state.finished ? '明天可以重新测验。' : '前五步完成后开放单元测验。', 409)
      const at = now().toISOString(), serial = records.mainline.filter((e) => e.type === 'quiz-started').length
      const activityId = `quiz-${current.bookId}-${current.unit}-${serial}`
      const itemIds = selectQuizItems(current.exercises, records.attempts, { seed: activityId, wrongIds: state.wrongIds, flaggedIds: [...practiceExclusions(records.flags.map((f) => f.itemId), records.pruning)] })
      if (itemIds.length < QUIZ_MIN_SIZE) throw new LearnError('本单元题目不足 5 道，不设测验', 409)
      return append({ type: 'quiz-started', at, activityId, sessionId: activityId, sourceRef: current.sourceRef, itemIds })
    }),
    quizFinish: (input = {}) => exclusive(async () => {
      const records = await learn.records(), start = records.mainline.find((e) => e.type === 'quiz-started' && e.activityId === input.activityId)
      if (!start) throw new LearnError('没有找到这次测验。')
      return finishQuiz(records, start)
    }),
    quizAnswer: (input = {}) => exclusive(async () => {
      const records = await learn.records(), start = records.mainline.find((e) => e.type === 'quiz-started' && e.activityId === input.activityId)
      if (!start || !start.itemIds.includes(input.itemId) || input.kind !== 'first') throw new LearnError('作答不属于这次测验。')
      const progress = quizProgress(start, records), previous = progress.answers.find((a) => a.itemId === input.itemId)
      if (previous) return previous
      if (records.mainline.some((e) => e.type === 'quiz-finished' && e.activityId === start.activityId)) throw new LearnError('这次测验已经结束。')
      const current = await quizUnit(start.sourceRef, records), item = current.exercises.find((item) => item.id === input.itemId)
      if (!item) throw new LearnError('这次测验的题目暂时不可用，请恢复题库后继续。', 409)
      return learn.addAttempt({ ...input, sessionId: start.sessionId, activityId: start.activityId, unitRef: start.sourceRef, sourceRef: item.sourceRef })
    }),
    position: async () => {
      const records = await learn.records(), books = await catalogue(), items = await bank()
      await loadExercises(books, records)
      return { books, ...mainlinePosition(books, records, items, progressOptions()) }
    },
    material: (activityId, select) => exclusive(async () => {
      const records = await learn.records()
      const chosen = records.mainline.find((e) => e.type === 'material-selected' && e.activityId === activityId)
      if (chosen && !materialWithdrawn(records.pruning, 'rfi', chosen.material.source.id)) return chosen.material
      const session = records.mainline.find((e) => e.type === 'session-started' && e.tasks.some((t) => t.activityId === activityId && t.kind === 'listening'))
      const task = session?.tasks.find((t) => t.activityId === activityId)
      if (!task) throw new LearnError('没有找到这一局的听力任务。')
      const material = await select(records.listening, task.sourceId, { decisions: records.pruning })
      await append({ type: 'material-selected', at: now().toISOString(), sessionId: session.sessionId, activityId, itemId: material.episode.id,
        sourceRef: { kind: 'rfi', id: material.source.id, label: material.source.name }, material })
      return material
    }),
    sync: () => exclusive(async () => { const records = await learn.records(), books = await catalogue(); await loadExercises(books, records); return { completed: await complete(records, books) ?? records.mainline.filter((e) => e.type === 'core-complete').at(-1) } }),
    start: (input = {}) => exclusive(async () => {
      const records = await learn.records(), books = await catalogue(), items = await bank(), today = dayOf(now().toISOString())
      await loadExercises(books, records)
      await complete(records, books)
      const position = mainlinePosition(books, records, items, progressOptions())
      let existing = activeCore(records, today, books, progressOptions())
      const previousUnit = existing && position.units.find((unit) => sameUnit(existing.sourceRef, unit.bookId, unit.unit))
      if (previousUnit?.quiz.passed || previousUnit?.complete && previousUnit.quiz.notApplicable || leftCore(previousUnit, position, records)) existing = undefined
      if (input.mode !== 'extra' && existing) return existing
      if (input.mode === 'extra' && !existing?.complete) throw new LearnError('先完成核心一局。')
      // Extra practice belongs to the completed core's unit, never the next unit.
      const current = input.mode === 'extra' ? sessionUnit(existing, position, books, records, items, (...args) => unitProgress(...args, exerciseOptions)) : position.current
      if (!current) throw new LearnError('主线教材尚未准备好。')
      if (!sameUnit(input.sourceRef, current.bookId, current.unit)) throw new LearnError('主线位置已变化，请重新打开今天。', 409)
      const candidates = input.candidates ?? {}
      if (candidates.chunkIds !== undefined) {
        const eligible = eligibleChunks([...CONNECTEUR_CHUNKS, ...books.flatMap((b) => b.chunks ?? [])], {
          bookId: current.bookId, unit: current.unit, level: current.level, studiedUnits: position.units.filter((u) => u.complete), decisions: records.pruning,
        })
        if (!Array.isArray(candidates.chunkIds) || candidates.chunkIds.length > CHUNK_MAINLINE_SIZE || new Set(candidates.chunkIds).size !== candidates.chunkIds.length
          || candidates.chunkIds.some((id) => !validChunkId(id) || !eligible.some((c) => c.id === id))) throw new LearnError('语块清单无效，请重新打开今天。')
      }
      if ([...(candidates.itemIds ?? []), ...(candidates.reviewIds ?? []), ...Object.values(candidates.rotations ?? {}).map((r) => r.forItemId)].some((id) => itemExcluded(records.pruning, id))) throw new LearnError('这道题已不再出现，请重新打开今天。', 409)
      if (!validRotations({ ...candidates, kind: 'grammar', line: 'focus', reviewIds: candidates.reviewIds ?? [], itemIds: candidates.itemIds ?? [] })) throw new LearnError('题型轮换记录无效。')
      for (const id of candidates.itemIds ?? []) {
        if (!current.exercises.some((item) => item.id === id)) throw new LearnError('题目不属于本单元练习集。')
      }
      if ((candidates.reviewIds ?? []).some((id) => typeof id !== 'string' || !/^[a-z0-9-]{2,41}$/u.test(id))) throw new LearnError('复习题编号无效。')
      const serial = records.mainline.filter((e) => e.type === 'session-started' && e.mode === 'extra').length
      const selected = makeSession({ current, records, today, at: now().toISOString(), candidates, mode: input.mode === 'extra' ? 'extra' : 'core', serial })
      if (input.mode === 'extra') {
        const last = records.mainline.filter((e) => e.type === 'session-started' && e.mode === 'extra' && e.day === today).at(-1)
        if (last) selected.tasks = selected.tasks.map((task) => {
          const previous = sessionProgress(last, records, books, progressOptions()).tasks.find((t) => t.line === task.line)
          if (!previous || previous.done) return task
          const { done: _done, locked: _locked, included: _included, ...selection } = previous
          return selection
        })
      }
      return append(selected)
    }),
    add: (input) => exclusive(async () => {
      if (!input || input.type !== 'listened' || typeof input.sessionId !== 'string' || !input.sessionId.trim() || input.sessionId.length > 160 || typeof input.at !== 'string' || !Number.isFinite(Date.parse(input.at))) throw new LearnError('主线记录无效。')
      let ref
      try { ref = sourceRef(input.sourceRef) } catch { throw new LearnError('主线出处无效。') }
      if (ref.kind !== 'textbook') throw new LearnError('教材出处无效。')
      let book
      try { book = await jsonFile(await safePath(contentItemRoot(content, 'textbooks', ref.id), `${ref.id}/manifest.json`)) }
      catch (error) { if (error.code === 'ENOENT') throw new LearnError('教材尚未导入。'); throw error }
      const event = { type: input.type, at: now().toISOString(), sessionId: input.sessionId, sourceRef: ref }
      if (input.activityId !== undefined) {
        if (typeof input.activityId !== 'string' || input.activityId.length > 160) throw new LearnError('任务编号无效。')
        event.activityId = input.activityId
      }
      {
        const medium = book.media.find((m) => m.id === ref.media && m.kind === 'audio')
        if (!medium || !listenedEnough(input.played, input.duration)) throw new LearnError('音频还没有听到 80%。')
        const page = medium.locations?.find((l) => l.page === ref.page)?.page ?? medium.page ?? medium.locations?.find((l) => l.page != null)?.page
        const unit = book.units.find((u) => page >= u.startPage && page <= u.endPage)?.unit ?? medium.unit
        event.sourceRef = sourceRef({ kind: 'textbook', id: book.id, label: book.sourceRef.label, media: medium.id, ...(page == null ? {} : { page }), ...(unit == null ? {} : { unit: String(unit) }) })
        event.itemId = medium.id; event.played = input.played; event.duration = input.duration
      }
      const records = await learn.records()
      const duplicate = records.mainline.find((e) => e.type === event.type && e.sourceRef?.id === event.sourceRef.id && e.itemId === event.itemId && e.sessionId === event.sessionId && e.activityId === event.activityId)
      return duplicate ?? append(event)
    }),
  }
}
export function createMainlineRoutes(store = createMainlineStore()) {
  return async (request, url) => {
    if (!url.pathname.startsWith('/api/learn/mainline/')) return undefined
    try {
      if (request.method === 'GET' && url.pathname.endsWith('/catalogue')) return { status: 200, payload: await store.catalogue() }
      if (request.method !== 'POST') throw new LearnError('不支持此操作。', 405)
      const chunks = []; let length = 0
      for await (const chunk of request) { length += chunk.length; if (length > 100_000) throw new LearnError('请求内容过大。', 413); chunks.push(Buffer.from(chunk)) }
      let input
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw new LearnError('请求不是有效 JSON。') }
      const action = url.pathname.split('/').at(-1)
      const actions = { start: store.start, events: store.add, sync: store.sync, 'quiz-start': store.quizStart, 'quiz-finish': store.quizFinish }
      if (!Object.hasOwn(actions, action)) throw new LearnError('主线接口不存在。', 404)
      return { status: 200, payload: await actions[action](input) }
    } catch (error) { if (error instanceof LearnError) return { status: error.statusCode, payload: { error: error.message } }; throw error }
  }
}
