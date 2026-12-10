import { readPruningDecisions } from './pruning-store.mjs'
import { itemExcluded, materialWithdrawn } from '../src/learn/pruning.mjs'
import { access, appendFile, mkdir, readFile } from 'node:fs/promises'
import { appendFileSafe, ensureDirectory } from './safeFiles.mjs'
import { join } from 'node:path'
import { learnDirectory } from './learn.mjs'
import { contentDirectory } from './contentStore.mjs'
import { sourceKey, sourceRef } from '../src/learn/sourceRef.mjs'
import { chooseDaily, exampleId, exampleState, ExampleError, rotateExample, validateExampleEvent } from '../src/learn/examples.mjs'
import { createMainlineStore } from './mainline.mjs'
import { textbookExamples } from './textbooks/examples.mjs'

/** A source in 书库 (`book-<hex>`, or one of its magazine articles `book-<hex>-a<n>`): the book id, else undefined. */
export const importedBookOf = (ref) => /^(book-[0-9a-f]{16})(?:-a\d+)?$/u.exec(ref?.id ?? '')?.[1]
/**
 * Examples keep their sourceRef label, so deleting a book from 书库 keeps its examples readable; they are marked
 * `sourceRemoved` (the reader is gone, so no « 回到原文 »). Nothing is deleted or rewritten.
 */
export async function markRemovedSources(state, booksDirectory) {
  const ids = [...new Set(state.examples.map((item) => importedBookOf(item.sourceRef)).filter(Boolean))]
  if (!ids.length) return state
  // Loaded only when needed: the mainline runtime reads examples without 书库's parsers installed.
  booksDirectory ??= (await import('./uploadedBooks.mjs')).uploadedBooksDirectory()
  const removed = new Set()
  for (const id of ids) await access(join(booksDirectory, `${id}.json`)).catch((error) => { if (error.code === 'ENOENT') removed.add(id) })
  if (!removed.size) return state
  return { ...state, examples: state.examples.map((item) => (removed.has(importedBookOf(item.sourceRef)) ? { ...item, sourceRemoved: true } : item)) }
}

const queues = new Map()
function serial(key, action) {
  const next = (queues.get(key) ?? Promise.resolve()).then(action)
  const settled = next.catch(() => {})
  queues.set(key, settled)
  void settled.then(() => { if (queues.get(key) === settled) queues.delete(key) })
  return next
}
async function lines(path) {
  let raw
  try { raw = await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return []; throw error }
  return raw.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)] } catch { return [] } })
}
async function append(path, event) {
  // A crash may leave an incomplete tail. Separate it before appending so the
  // next valid record is not swallowed along with the damaged line.
  let prefix = ''
  try { const raw = await readFile(path, 'utf8'); if (raw && !raw.endsWith('\n')) prefix = '\n' } catch (error) { if (error.code !== 'ENOENT') throw error }
  await appendFileSafe(path, `${prefix}${JSON.stringify(event)}\n`)
}
const checkedText = (v, max) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new ExampleError('文字片段无效。')
  return v.trim()
}
export function validateOverride(input) {
  if (!input || typeof input !== 'object') throw new ExampleError('修改记录无效。')
  let ref
  try { ref = sourceRef(input.sourceRef) } catch (error) { throw new ExampleError(error.message) }
  if (!['joined', 'ocr', 'ocr-verified'].includes(input.accuracy)) throw new ExampleError('原始文字不保存修改记录。')
  return { key: sourceKey(ref), sourceRef: ref, original: checkedText(input.original, 800), text: checkedText(input.text, 800),
    accuracy: 'ocr-verified', at: new Date().toISOString() }
}
export function createExamplesStore({ directory = learnDirectory(), content = contentDirectory(), booksDirectory } = {}) {
  const mainline = createMainlineStore({ directory, content })
  const path = join(directory, 'examples.jsonl')
  const overrides = join(content, 'overrides', 'overrides.jsonl')
  const state = async () => markRemovedSources(exampleState(await lines(path), await readPruningDecisions(directory)), booksDirectory)
  const save = async (event) => { await ensureDirectory(directory); await append(path, event); return event }
  return {
    state,
    add: (input) => serial(path, async () => {
      const event = validateExampleEvent(input)
      if (event.type === 'daily') {
        const current = await state()
        if (current.daily[event.date]) return event
      }
      return save(event)
    }),
    daily: (input) => serial(path, async () => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ExampleError('每日例句请求无效。')
      const current = await state(), decisions = await readPruningDecisions(directory)
      const previousDaily = current.daily[input.date]
      const previousItem = current.examples.find((item) => item.exampleId === previousDaily)
      if (previousItem?.pruned || previousItem?.recommendationHidden) delete current.daily[input.date]
      // Validate even a repeated request before returning the day's saved choice.
      const probe = { type: 'daily', exampleId: `ex-${'0'.repeat(64)}`, itemId: `ex-${'0'.repeat(64)}`,
        sourceRef: { kind: 'free', id: 'daily', label: '每日例句' }, at: input.at, sessionId: input.sessionId, date: input.date, ...(previousDaily ? { replaces: previousDaily } : {}) }
      validateExampleEvent(probe)
      if (input.mainline === true) {
        const position = await mainline.position()
        const beginner = ['A1', 'A2'].includes(position.current?.level)
        if (beginner || !position.current && !position.complete) {
          const hidden = () => {
            const daily = { ...current.daily }; delete daily[input.date]
            return { ...current, daily }
          }
          const candidates = (await textbookExamples(content, position.books, position.current)).filter((candidate) => !materialWithdrawn(decisions, 'textbook', candidate.sourceRef.id))
          const saved = current.examples.find((item) => item.exampleId === current.daily[input.date])
          if (saved && candidates.some((candidate) => sourceKey(candidate.sourceRef) === sourceKey(saved.sourceRef) && candidate.text === saved.text)) return current
          const candidate = rotateExample(candidates, input.date)
          // Hide an ineligible old choice without deleting it or its collection/translation.
          if (!candidate) return hidden()
          const id = await exampleId(candidate.sourceRef, candidate.text)
          if (itemExcluded(decisions, id)) return hidden()
          // A removed/edited suggestion must not be restored or rewritten by a
          // refresh. In particular, do not repeatedly append a self-replacement.
          if (id === current.daily[input.date] || current.examples.some((item) => item.exampleId === id && item.text !== candidate.text)) return hidden()
          await save(validateExampleEvent({ ...probe, ...candidate, exampleId: id, itemId: id,
            ...(current.daily[input.date] ? { replaces: current.daily[input.date] } : {}) }))
          return state()
        }
      }
      if (current.daily[input.date]) return current
      const chosen = chooseDaily(current, input.date)
      let event
      if (chosen) event = { ...probe, exampleId: chosen.exampleId, itemId: chosen.exampleId, sourceRef: chosen.sourceRef }
      else {
        const candidate = input.fallback
        if (!candidate) throw new ExampleError('缺少空库时的文学例句。')
        if (materialWithdrawn(decisions, candidate.sourceRef?.kind, candidate.sourceRef?.id)) return current
        // Only shape validation; the reader supplies its bundled literature.
        let ref
        try { ref = sourceRef(candidate.sourceRef) } catch (error) { throw new ExampleError(error.message) }
        checkedText(candidate.text, 800); checkedText(candidate.anchor, 1800)
        const id = await exampleId(ref, candidate.text)
        if (itemExcluded(decisions, id)) return current
        event = { ...probe, sourceRef: ref, text: candidate.text, anchor: candidate.anchor, exampleId: id, itemId: id }
      }
      await save(validateExampleEvent(event))
      return state()
    }),
    async overrides(key) {
      if (typeof key !== 'string' || !key || key.length > 200) throw new ExampleError('出处键无效。')
      const latest = new Map()
      for (const row of await lines(overrides)) {
        try { const valid = validateOverride(row); if (valid.key === key) latest.set(valid.original, { ...valid, at: row.at }) } catch { /* skip damaged records */ }
      }
      return [...latest.values()]
    },
    override: (input) => serial(overrides, async () => {
      const event = validateOverride(input)
      await ensureDirectory(join(content, 'overrides')); await append(overrides, event)
      return event
    }),
  }
}
async function body(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += bytes.length
    if (size > 32_000) throw new ExampleError('请求内容过大。', 413)
    chunks.push(bytes)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new ExampleError('请求不是有效 JSON。') }
}
export function createExamplesRoutes(store = createExamplesStore()) {
  return async (request, url) => {
    const { pathname, searchParams } = url
    if (!['/api/learn/examples', '/api/learn/examples/daily', '/api/content/overrides'].includes(pathname)) return undefined
    try {
      if (request.method === 'GET' && pathname === '/api/learn/examples') return { status: 200, payload: await store.state() }
      if (request.method === 'GET' && pathname === '/api/content/overrides') return { status: 200, payload: await store.overrides(searchParams.get('key')) }
      if (request.method === 'POST') {
        const input = await body(request)
        const payload = pathname === '/api/learn/examples' ? await store.add(input)
          : pathname === '/api/learn/examples/daily' ? await store.daily(input) : await store.override(input)
        return { status: 201, payload }
      }
      return { status: 405, payload: { error: '不支持此操作。' } }
    } catch (error) {
      if (error instanceof ExampleError) return { status: error.statusCode, payload: { error: error.message } }
      throw error
    }
  }
}
