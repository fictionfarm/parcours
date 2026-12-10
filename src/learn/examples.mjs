import { itemExcluded, materialWithdrawn } from './pruning.mjs'
import { sourceKey, sourceRef } from './sourceRef.mjs'

export class ExampleError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}
export const normalizeExample = (text) => text.normalize('NFC').replace(/['ʼ]/gu, '’').replace(/\s+/gu, ' ').trim()
export async function exampleId(ref, original) {
  const bytes = new TextEncoder().encode(`${sourceKey(ref)}\u0000${normalizeExample(original)}`)
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return `ex-${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`
}
const text = (value, label, max) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new ExampleError(`${label}无效。`)
  return value.trim()
}
export function validateExampleEvent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ExampleError('例句记录无效。')
  const types = ['collect', 'translate', 'edit', 'favorite', 'unfavorite', 'remove', 'daily', 'review']
  if (!types.includes(input.type)) throw new ExampleError('例句事件类型无效。')
  const id = text(input.exampleId, '例句编号', 80)
  if (!/^ex-[a-f0-9]{64}$/u.test(id) || input.itemId !== id) throw new ExampleError('例句编号无效。')
  const at = text(input.at, '时间', 40)
  if (!/^\d{4}-\d\d-\d\dT/u.test(at) || !Number.isFinite(Date.parse(at))) throw new ExampleError('时间无效。')
  let ref
  try { ref = sourceRef(input.sourceRef) } catch (error) { throw new ExampleError(error.message) }
  const event = { type: input.type, exampleId: id, itemId: id, sourceRef: ref, at, sessionId: text(input.sessionId, '会话编号', 80) }
  if (input.type === 'collect' || input.type === 'edit') event.text = text(input.text, '例句', 800)
  if (input.type === 'collect') {
    if (!['highlight', 'underline'].includes(input.style)) throw new ExampleError('标记样式无效。')
    event.style = input.style
    event.anchor = text(input.anchor, '原文片段', 1800)
  }
  if (input.type === 'translate' || (input.type === 'collect' && input.translationZh !== undefined)) event.translationZh = text(input.translationZh, '翻译', 2000)
  // Remember which text was translated, so a late response cannot undo an edit.
  if (input.type === 'translate' && input.text !== undefined) event.text = text(input.text, '待译例句', 800)
  if (input.type === 'daily') {
    const date = text(input.date, '日期', 10)
    const parsed = new Date(`${date}T12:00:00Z`)
    if (!/^\d{4}-\d\d-\d\d$/u.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new ExampleError('日期无效。')
    event.date = date
    if (input.replaces !== undefined) {
      if (typeof input.replaces !== 'string' || !/^ex-[a-f0-9]{64}$/u.test(input.replaces)) throw new ExampleError('被替换的例句编号无效。')
      event.replaces = input.replaces
    }
    // An empty library recommendation lives in this same stream, without
    // pretending the learner collected it. Favoriting promotes it to the library.
    if (input.text !== undefined) {
      event.text = text(input.text, '推荐例句', 800)
      event.anchor = text(input.anchor, '原文片段', 1800)
    }
  }
  if (input.type === 'review') {
    if (!['remembered', 'forgot'].includes(input.result)) throw new ExampleError('回想结果无效。')
    event.result = input.result
  }
  return event
}

export const REVIEW_DAYS = [1, 3, 7, 16, 35]
const later = (at, days) => new Date(Date.parse(at) + days * 86_400_000).toISOString()
export function exampleState(events, decisions = []) {
  const items = new Map(), daily = {}
  for (const raw of events) {
    let e
    try { e = validateExampleEvent(raw) } catch { continue }
    let item = items.get(e.exampleId)
    if (e.type === 'collect' || (e.type === 'daily' && e.text && !item)) {
      const old = item?.removed ? undefined : item
      item = { exampleId: e.exampleId, sourceRef: e.sourceRef, text: e.text, anchor: e.anchor,
        style: e.style ?? 'highlight', collected: e.type === 'collect', favorite: false,
        createdAt: e.at, updatedAt: e.at, reviewStep: 0, ...old, removed: false }
      if (e.type === 'collect') {
        if (item.text !== e.text) { item.translationZh = undefined; item.reviewStep = 0; if (item.favorite) item.dueAt = later(e.at, 1) }
        Object.assign(item, { collected: true, text: e.text, style: e.style, anchor: e.anchor, updatedAt: e.at })
        if (e.translationZh) item.translationZh = e.translationZh
      }
      items.set(e.exampleId, item)
    }
    if (e.type === 'daily' && (!daily[e.date] || e.replaces === daily[e.date])) {
      daily[e.date] = e.exampleId
      if (item) item.lastDaily = e.date
    }
    if (!item || item.removed) continue
    if (e.type === 'translate' && (!e.text || e.text === item.text)) item.translationZh = e.translationZh
    if (e.type === 'edit' && item.text !== e.text) {
      item.text = e.text; item.translationZh = undefined; item.reviewStep = 0
      if (item.favorite) item.dueAt = later(e.at, 1)
    }
    if (e.type === 'favorite' && !item.favorite) {
      item.favorite = true; item.collected = true; item.reviewStep = 0; item.dueAt = later(e.at, 1)
    }
    if (e.type === 'unfavorite') { item.favorite = false; item.dueAt = undefined; item.reviewStep = 0 }
    if (e.type === 'review' && item.favorite) {
      item.reviewStep = e.result === 'forgot' ? 0 : Math.min(item.reviewStep + 1, REVIEW_DAYS.length - 1)
      item.dueAt = later(e.at, REVIEW_DAYS[item.reviewStep])
    }
    if (e.type === 'remove') item.removed = true
    if (!['daily', 'collect'].includes(e.type)) item.updatedAt = e.at
  }
  return { examples: [...items.values()].filter((item) => !item.removed).map((item) => ({ ...item,
    ...(itemExcluded(decisions, item.exampleId) ? { pruned: true } : {}), ...(materialWithdrawn(decisions, item.sourceRef.kind, item.sourceRef.id) ? { recommendationHidden: true } : {}) })), daily }
}
export function chooseDaily(state, date) {
  if (state.daily[date]) return state.examples.find((item) => item.exampleId === state.daily[date] && !item.pruned && !item.recommendationHidden)
  const collected = state.examples.filter((item) => item.collected && !item.pruned && !item.recommendationHidden)
  const favorites = collected.filter((item) => item.favorite)
  return [...(favorites.length ? favorites : collected)].sort((a, b) =>
    (a.lastDaily ?? '').localeCompare(b.lastDaily ?? '') || a.createdAt.localeCompare(b.createdAt) || a.exampleId.localeCompare(b.exampleId))[0]
}

/** Uses the reader's already bundled public-domain texts, so the Mac runtime
 * does not need a second on-disk copy of content/literature. */
export function literatureExample(texts, date) {
  const candidates = []
  for (const doc of [...texts].sort((a, b) => a.id.localeCompare(b.id))) {
    for (const [paragraph, content] of doc.paragraphs.entries()) {
      const segmented = content.replace(/\b(M|Mme|Mlle|MM|Dr|Pr)\.(?=\s+\p{L})/gu, '$1\u00b7')
      for (const { segment, index } of new Intl.Segmenter('fr', { granularity: 'sentence' }).segment(segmented)) {
        const text = content.slice(index, index + segment.length).trim()
        const words = text.match(/\p{L}+(?:[’'-]\p{L}+)*/gu)?.length ?? 0
        if (words >= 12 && words <= 30 && text.length <= 800) candidates.push({ text, anchor: text, sourceRef: { kind: 'literature', id: doc.id, label: doc.title, paragraph } })
      }
    }
  }
  return rotateExample(candidates, date)
}
export function rotateExample(candidates, date) {
  return candidates[Math.floor(Date.parse(`${date}T12:00:00Z`) / 86_400_000) % candidates.length]
}
