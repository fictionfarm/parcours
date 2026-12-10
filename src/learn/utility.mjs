import { candidateId, PRUNING_RULES, materialName, ACTION_LABELS, itemExcluded } from './pruning.mjs'
import { answeredItemStates, itemStates, INTERVAL_DAYS, localDate } from './schedule.mjs'
import { exampleState } from './examples.mjs'

const DAY = 86_400_000
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
const validTime = (at) => typeof at === 'string' && Number.isFinite(Date.parse(at))
const unique = (rows, key) => {
  const seen = new Map()
  for (const row of [...rows].sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))) if (!seen.has(key(row))) seen.set(key(row), row)
  return [...seen.values()]
}
// Explicit allowlist: question text, answers, titles, transcripts and paths never enter a list.
export function utilitySource(ref) {
  if (!ref || typeof ref.kind !== 'string') return { kind: 'unknown' }
  return Object.fromEntries(['kind', 'id', 'bookId', 'group', 'unit', 'page', 'media'].filter((key) => ref[key] !== undefined).map((key) => [key, ref[key]]))
}
const sourceFor = (item) => item.sourceRef ?? (typeof item.source === 'object' ? item.source : { kind: 'free', id: item.source || 'grammar-bank' })
export const sourceGroup = (ref) => JSON.stringify([ref.kind, ref.id ?? ref.bookId ?? ref.group ?? 'unknown'])
const objectFor = (item, kind) => ({ kind, id: item.id, [kind === 'chunk' ? 'source' : 'sourceRef']: utilitySource(sourceFor(item)) })

export function itemUtility({ items = [], chunks = [], attempts = [], fluency = [], flags = [], examples = [] } = {}) {
  const grammar = new Map(items.map((item) => [item.id, item]))
  for (const row of [...attempts, ...flags.filter((f) => !f.itemId.startsWith('explain:'))]) {
    if (!grammar.has(row.itemId)) grammar.set(row.itemId, { id: row.itemId, sourceRef: row.sourceRef ?? { kind: 'unknown' } })
  }
  const chunkMap = new Map(chunks.map((chunk) => [chunk.id, chunk]))
  for (const row of fluency.filter((r) => r.kind === 'chunk')) if (!chunkMap.has(row.chunkId)) chunkMap.set(row.chunkId, { id: row.chunkId, source: row.source })
  const firsts = unique([...attempts].filter((r) => r.kind === 'first' && validTime(r.at)).sort((a, b) => a.at.localeCompare(b.at)), (r) => `${r.itemId}\0${r.sessionId}`)
  const chunkAttempts = unique(fluency.filter((r) => r.kind === 'chunk' && !r.retry && validTime(r.at)), (r) => `${r.chunkId}\0${r.sessionId}`)
    .map((r) => ({ itemId: r.chunkId, sessionId: r.sessionId, at: r.at, kind: 'first', correct: r.right && r.inTime }))
  const exampleAttempts = unique(examples.filter((r) => r.type === 'review' && validTime(r.at)), (r) => `${r.exampleId}\0${r.sessionId}`)
    .map((r) => ({ itemId: r.exampleId, sessionId: r.sessionId, at: r.at, kind: 'first', correct: r.result === 'remembered' }))
  const exampleItems = new Map(examples.filter((r) => r.exampleId).map((r) => [r.exampleId, { id: r.exampleId, sourceRef: r.sourceRef }]))
  const exampleStates = new Map(exampleState(examples).examples.map((item) => [item.exampleId, item]))
  const scheduled = itemStates(firsts)
  const summarize = (catalogue, rows, kind) => {
    const states = answeredItemStates(rows)
    return [...catalogue.values()].map((item) => {
      const own = rows.filter((r) => r.itemId === item.id).sort((a, b) => a.at.localeCompare(b.at)), state = states.get(item.id)
      const ownerId = own.at(-1)?.rotation?.forItemId ?? item.id
      const schedule = kind === 'grammar' ? scheduled.get(ownerId) : state
      const example = exampleStates.get(item.id)
      const marks = flags.filter((r) => r.itemId === item.id).map((r) => ({ at: r.at, ...(r.note ? { note: r.note } : {}) }))
      const correct = own.filter((r) => r.correct).length
      return { object: objectFor(item, kind), firsts: own.length, correct, wrong: own.length - correct,
        accuracy: own.length ? correct / own.length : null, firstAt: own[0]?.at ?? null, lastAt: own.at(-1)?.at ?? null,
        streak: state?.streak ?? 0, dueOn: kind === 'example' ? example?.dueAt ? localDate(example.dueAt) : null : schedule?.dueOn ?? null,
        intervalDays: kind === 'example' ? example?.dueAt && own.length ? Math.round((Date.parse(example.dueAt) - Date.parse(own.at(-1).at)) / DAY) : null
          : schedule ? schedule.lastCorrect ? INTERVAL_DAYS[Math.min(schedule.streak, INTERVAL_DAYS.length) - 1] : 0 : null,
        ...(kind === 'grammar' ? { scheduleOwnerId: ownerId } : {}), flags: marks, flagCount: marks.length,
        explanationRequested: null, ...(kind === 'example' ? { assessment: 'self-reported' } : {}) }
    })
  }
  return [...summarize(grammar, firsts, 'grammar'), ...summarize(chunkMap, chunkAttempts, 'chunk'), ...summarize(exampleItems, exampleAttempts, 'example')]
}

export function sourceUtility(items) {
  const sources = new Map()
  for (const item of items) {
    const source = item.object.sourceRef ?? item.object.source, key = sourceGroup(source)
    const row = sources.get(key) ?? { key, source: Object.fromEntries(Object.entries(source).filter(([name]) => !['unit', 'page', 'media'].includes(name))), items: 0, firsts: 0, correct: 0 }
    row.items++; row.firsts += item.firsts; row.correct += item.correct
    sources.set(key, row)
  }
  return [...sources.values()].map((row) => ({ ...row, accuracy: row.firsts ? row.correct / row.firsts : null })).sort((a, b) => a.key.localeCompare(b.key))
}

/** Static supply coverage, independent of a learner's cooldown/reservations. */
export function rotationCoverage(units = [], pool = [], decisions = []) {
  const eligible = pool.filter((i) => !itemExcluded(decisions, i.id) && Boolean(i.answer?.trim()) && Array.isArray(i.accept) && (i.type !== 'choice' || i.options?.includes(i.answer)) && i.status !== 'held' && !/^(ux|wc)-/u.test(i.id) && ['choice', 'cloze', 'form'].includes(i.type) && i.grammarTopic)
  return units.map((unit) => {
    const groups = new Map()
    for (const item of unit.items) {
      if (/^(ux|wc)-/u.test(item.id)) continue
      const topic = item.grammarTopic ?? item.point ?? 'unmapped', key = `${Boolean(item.grammarTopic)}:${topic}`
      const row = groups.get(key) ?? { topic, mapped: Boolean(item.grammarTopic), itemCount: 0 }
      row.itemCount++; groups.set(key, row)
    }
    return { bookId: unit.bookId, unit: unit.unit, level: unit.level, points: [...groups.values()].map((row) => {
      const types = [...new Set(eligible.filter((i) => row.mapped && i.grammarTopic === row.topic && LEVELS.indexOf(i.level) <= LEVELS.indexOf(unit.level)).map((i) => i.type))].sort()
      return { ...row, types, canRotate: types.length > 1, reason: !row.mapped ? '缺少已审核的同主题映射' : types.length < 2 ? types.length ? '同主题只有一种题型' : '当前等级没有可轮换题型' : null }
    }) }
  })
}

/** Earliest evidenced entry at a level; no backdating lower levels from a higher one. */
export function levelHistory(records = {}) {
  const reached = {}
  for (const row of records.mainline ?? []) {
    const level = row.type === 'session-started' ? row.level : undefined
    if (LEVELS.includes(level) && validTime(row.at) && (!reached[level] || row.at < reached[level])) reached[level] = row.at
  }
  // Manually opening an advanced book is not evidence of advancing the mainline.
  return { reached, current: LEVELS.includes(records.currentLevel) ? records.currentLevel : LEVELS.filter((level) => reached[level]).at(-1) ?? null }
}

const declaredLevel = (level) => [...(String(level ?? '').match(/\b(?:A1|A2|B1|B2|C1|C2)\b/gu) ?? [])].sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b)).at(-1) ?? null

export function materialUtility(materials = [], records = {}, now = new Date()) {
  const history = levelHistory(records), result = new Map()
  const parents = new Map(materials.flatMap((material) => material.parentId
    ? [[JSON.stringify([material.kind, material.id]), { kind: material.kind === 'audio' ? 'textbook' : material.kind, id: material.parentId }]] : []))
  for (const material of materials) result.set(JSON.stringify([material.kind, material.id]), { object: { kind: material.kind, id: material.id, sourceRef: utilitySource(material.sourceRef ?? { kind: material.kind, id: material.id }) },
    level: declaredLevel(material.level), reachedAt: history.reached[declaredLevel(material.level)] ?? null, opens: new Map(), completions: new Set(), lastAt: null,
    completionKnown: ['literature', 'rfi', 'exam', 'audio'].includes(material.kind), paragraphs: material.paragraphs })
  const use = (kind, id, row, done = false) => {
    if (!id || !validTime(row.at)) return
    const key = JSON.stringify([kind, id])
    const item = result.get(key) ?? { object: { kind, id, sourceRef: utilitySource(row.sourceRef ?? { kind, id }) }, level: null, reachedAt: null, opens: new Map(), completions: new Set(), lastAt: null, completionKnown: false }
    const session = row.sessionId ?? row.activityId ?? row.at
    item.opens.set(session, row.at)
    if (done) item.completions.add(session)
    if (!item.lastAt || row.at > item.lastAt) item.lastAt = row.at
    result.set(key, item)
    const parent = parents.get(key)
    if (parent && JSON.stringify([parent.kind, parent.id]) !== key) use(parent.kind, parent.id, row)
  }
  for (const row of records.usage ?? []) use(row.kind, row.id, row, row.type === 'completed')
  const readSections = new Map()
  for (const row of [...(records.reading ?? [])].sort((a, b) => a.at.localeCompare(b.at))) {
    const key = JSON.stringify(['literature', row.docId]), count = result.get(key)?.paragraphs
    const read = readSections.get(key) ?? new Set()
    if (count) for (let p = row.from; p <= Math.min(row.to, count); p++) read.add(p)
    const done = count > 0 && read.size >= count
    use('literature', row.docId, row, done)
    readSections.set(key, done ? new Set() : read)
  }
  for (const row of records.listening ?? []) {
    if (row.sourceRef?.kind === 'textbook' && row.sourceRef.media) use('audio', `${row.sourceRef.id}:${row.sourceRef.media}`, row, true)
    else use('rfi', row.sourceId, row, true)
  }
  for (const row of records.textbook ?? []) use('textbook', row.sourceRef?.id, row)
  for (const row of records.mainline ?? []) if (row.type === 'listened') use('audio', `${row.sourceRef.id}:${row.sourceRef.media}`, row, true)
  for (const row of records.exams ?? []) use('exam', row.sourceRef?.id, row, row.type === 'section-submitted')
  for (const row of records.materialAttempts ?? []) use(row.material.kind === 'cahiers' ? 'magazine' : row.material.kind, row.material.id, row)
  for (const row of [...(records.attempts ?? []), ...(records.examples ?? []), ...(records.writing ?? []), ...(records.speaking ?? [])]) {
    const ref = row.sourceRef
    if (['book', 'exam', 'literature', 'magazine', 'rfi', 'textbook'].includes(ref?.kind)) use(ref.kind, ref.id, row)
  }
  return [...result.values()].map(({ opens, completions, completionKnown, paragraphs: _paragraphs, ...row }) => ({ ...row,
    opened: opens.size, completed: completionKnown ? completions.size : null, usageBasis: 'recorded-sessions-lower-bound',
    daysAtLevel: row.reachedAt ? Math.floor((now.getTime() - Date.parse(row.reachedAt)) / DAY) : null, currentLevel: history.current }))
}

export function generationDue(latest, hasAnswers, now = new Date()) {
  return hasAnswers && (!latest || now.getTime() - Date.parse(latest.generatedAt) >= PRUNING_RULES.generationDays * DAY)
}
export function buildPruningList({ records = {}, items = [], chunks = [], units = [], materials = [], now = new Date(), limitations = [] } = {}) {
  const utility = itemUtility({ ...records, items, chunks }), sources = sourceUtility(utility)
  const usage = materialUtility(materials, records, now), candidates = []
  const add = (category, object, evidence, suggestedAction) => candidates.push({ id: candidateId(category, object), category, object, evidence, suggestedAction })
  for (const item of utility) {
    const { object, ...evidence } = item
    // A flag takes precedence over a mastery suggestion for the same object.
    if (item.flagCount || item.wrong >= PRUNING_RULES.wrongFirsts && item.accuracy < PRUNING_RULES.accuracyBelow) add('repair', object, evidence, 'revise')
    else if (item.firsts >= PRUNING_RULES.retireFirsts && item.wrong === 0 && item.intervalDays >= PRUNING_RULES.retireIntervalDays) add('retire', object, evidence, 'retire')
  }
  for (const item of usage) if (item.level && item.currentLevel && LEVELS.indexOf(item.level) <= LEVELS.indexOf(item.currentLevel)
    && item.daysAtLevel >= PRUNING_RULES.unusedDays && item.opened === 0) {
    const { object, ...evidence } = item
    add('withdraw', object, evidence, 'withdraw')
  }
  return { version: 1, id: localDate(now), generatedAt: now.toISOString(), rules: PRUNING_RULES, items: utility, materials: usage, sources,
    rotationCoverage: rotationCoverage(units, items, records.pruning), limitations, candidates }
}
const md = (value) => String(value ?? '未知').replace(/[\r\n|]/gu, ' ').replace(/[<>]/gu, '')
export function pruningMarkdown(list) {
  return `# ${list.id} 修剪清单\n\n仅供审核；生成不会改变学习行为。数字仅表示已有记录。\n\n` +
    list.candidates.map((c) => `- ${md(c.id)} · ${materialName(c.object)} · 建议：${ACTION_LABELS[c.suggestedAction]}\n  - 来源：${md(JSON.stringify(c.object.sourceRef ?? c.object.source))}\n  - 依据：${md(JSON.stringify(c.evidence))}`).join('\n') +
    '\n\n## 来源统计（参考）\n\n| 来源 | 条目 | 首答 | 正确率 |\n| --- | ---: | ---: | ---: |\n' +
    list.sources.map((s) => `| ${md(s.key)} | ${s.items} | ${s.firsts} | ${s.accuracy === null ? '无记录' : `${Math.round(s.accuracy * 100)}%`} |`).join('\n') +
    '\n\n## 换题型覆盖（参考）\n\n' + list.rotationCoverage.map((u) => `- ${md(u.bookId)} · U${md(u.unit)}\n` + (u.points.length ? u.points.map((p) => `  - ${md(p.topic)}：${p.canRotate ? `可轮换（${p.types.join(' / ')}）` : p.reason}`).join('\n') : '  - 没有可统计的语法题')).join('\n') +
    '\n\n## 记录限制\n\n' + list.limitations.map((line) => `- ${md(line)}`).join('\n') + '\n'
}
