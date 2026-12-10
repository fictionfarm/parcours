import points from '../content/grammar/points.json' with { type: 'json' }
import topics from '../content/grammar/topics.json' with { type: 'json' }
import beginner from '../content/writing/connecteurs-a1a2.json' with { type: 'json' }
import advanced from '../content/writing/connecteurs.json' with { type: 'json' }
import { objectKey, utilitySourceName } from '../src/learn/pruning.mjs'
import { sourceGroup } from '../src/learn/utility.mjs'

const pointNames = new Map(points.points.map((point) => [point.key, point.label]))
const topicNames = new Map(topics.topics.map((topic) => [topic.key, topic.labelZh]))
const sourceFor = (item) => item.sourceRef ?? item.source ?? { kind: 'free', id: 'grammar-bank' }
export const FREE_SOURCE_NAMES = {
  'grammar-bank': 'Parcours 语法题库 · 已排进单元',
  original: 'Parcours 语法题库 · 自编句子 · 未排进单元',
  literature: 'Parcours 语法题库 · 文学原句 · 未排进单元',
  'writing-corrections': '习作改错句',
  daily: '每日例句',
}
function questionNumber(item) {
  const book = /:e(\d+):(\d+)(?::(\d+))?$/u.exec(item.origin?.id ?? item.id)
  if (book) return `练习 ${book[1]} · 第 ${book[2]} 题${book[3] ? ` · 第 ${book[3]} 空` : ''}`
  const acfle = /^acfle:[^:]+:(\d+)$/u.exec(item.origin?.id ?? '')
  if (acfle) return `第 ${acfle[1]} 题${item.origin.blankIndex ? ` · 第 ${item.origin.blankIndex} 空` : ''}`
  const number = item.number ?? /(?:^|[-:])(\d+)$/u.exec(item.id)?.[1]
  return number === undefined ? '题号未标注' : `第 ${number} 题`
}

/** Response-only names. Never mutate a list/decision or pass these maps to the store. */
export function pruningDisplayNames(overview, { items = [], chunks = [], materials = [], units = [], bookQuestions = [], records = {} } = {}) {
  const objects = {}, sources = { [sourceGroup({ kind: 'free', id: 'grammar-bank' })]: 'Parcours 语法题库' }
  const available = new Map(), rawBooks = new Map(bookQuestions.map((item) => [item.id, item]))
  const rememberSource = (ref, title) => { if (ref && title) sources[sourceGroup(ref)] = title }
  for (const row of [...(records.attempts ?? []), ...(records.reading ?? []), ...(records.writing ?? []), ...(records.listening ?? [])]) {
    rememberSource(row.sourceRef, row.sourceRef?.label)
    rememberSource(row.unitRef, row.unitRef?.label)
  }
  for (const group of [...beginner.groups, ...advanced.groups]) rememberSource({ kind: 'connecteur', group: group.key }, `连接词语块 · ${group.labelZh}`)
  for (const item of [...items, ...chunks]) rememberSource(typeof sourceFor(item) === 'object' ? sourceFor(item) : undefined, item.sourceRef?.label)
  for (const material of materials) {
    const title = material.title ?? material.sourceRef?.label
    if (title) available.set(objectKey(material), title)
    rememberSource({ kind: material.kind, id: material.id }, title)
  }
  for (const chunk of chunks) if (chunk.fr && chunk.zh) available.set(objectKey({ kind: 'chunk', id: chunk.id }), `${chunk.fr} · ${chunk.zh}`)
  for (const item of items) {
    const raw = rawBooks.get(item.origin?.id), ref = typeof sourceFor(item) === 'object' ? sourceFor(item) : { kind: 'free', id: 'grammar-bank' }
    const point = topicNames.get(item.grammarTopic) ?? pointNames.get(item.point) ?? raw?.chapter?.title
      ?? (item.verb ? `变位 · ${item.verb.tense} · ${item.verb.inf}${item.verb.person ? ` · ${item.verb.person}` : ''}` : '语法练习（语法点未标注）')
    const unit = ref.unit !== undefined ? '' : raw?.chapter?.number !== undefined ? `第 ${raw.chapter.number} 章`
      : units.filter((entry) => entry.items.some((question) => question.id === item.id))
        .map((entry) => utilitySourceName({ kind: 'textbook', id: entry.bookId, unit: entry.unit }, sources)).join(' / ')
    available.set(objectKey({ kind: 'grammar', id: item.id }), [point, utilitySourceName(ref, sources), unit,
      ref.page !== undefined ? `第 ${ref.page} 页` : '', questionNumber(item)].filter(Boolean).join(' · '))
  }
  for (const example of records.examples ?? []) if (example.type === 'collect' && example.text) {
    available.set(objectKey({ kind: 'example', id: example.exampleId }), `例句 · ${example.text}`)
    rememberSource(example.sourceRef, example.sourceRef?.label)
  }
  // The same grammar bank reaches the stats as several "free" groups: items placed in a unit's exercise set carry
  // grammar-bank, the rest keep their batch's source string. Name each group so the rows can be told apart (QA 24).
  for (const [id, title] of Object.entries(FREE_SOURCE_NAMES)) sources[sourceGroup({ kind: 'free', id })] = title
  // Only return names needed by this overview, not the whole private catalogue.
  for (const row of [...overview.decisions, ...(overview.latest?.candidates ?? [])]) {
    const key = objectKey(row.object), name = available.get(key)
    if (name) objects[key] = name
  }
  const neededSources = [...overview.decisions.map((row) => row.object.sourceRef ?? row.object.source), ...(overview.latest?.sources ?? []).map((row) => row.source)]
  return { objects, sources: Object.fromEntries(neededSources.filter(Boolean).flatMap((ref) => {
    const key = sourceGroup(ref)
    return sources[key] ? [[key, sources[key]]] : []
  })) }
}
