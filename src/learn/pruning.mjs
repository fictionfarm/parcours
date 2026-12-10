// One decision interpreter for Node and the browser. Learning facts are never changed.
export const PRUNING_RULES = Object.freeze({ generationDays: 14, retireFirsts: 4, retireIntervalDays: 16, unusedDays: 56, wrongFirsts: 3, accuracyBelow: 0.4 })
export const PRUNING_ACTIONS = Object.freeze({ retire: ['retire', 'keep'], withdraw: ['withdraw', 'keep'], repair: ['revise', 'remove', 'keep'] })
export const ACTION_LABELS = Object.freeze({ retire: '已会，不再复习', withdraw: '暂不推荐', revise: '待修改', remove: '不再出现', keep: '继续保留', undo: '已恢复' })
export const objectKey = (object) => JSON.stringify([object.kind, object.id])
export const candidateId = (category, object) => `${category}:${encodeURIComponent(objectKey(object))}`

/** Append order is authoritative, including two events with identical timestamps. */
export function activeDecisions(decisions = []) {
  const undone = new Set(decisions.filter((d) => d.action === 'undo').map((d) => d.undoOf)), latest = new Map()
  for (const decision of decisions) {
    if (decision.action !== 'undo' && !undone.has(decision.id)) latest.set(objectKey(decision.object), decision)
  }
  return [...latest.values()]
}
export function pruningState(decisions = []) {
  const active = activeDecisions(decisions)
  return {
    active,
    excluded: new Set(active.filter((d) => ['retire', 'remove'].includes(d.action)).map((d) => d.object.id)),
    withdrawn: new Set(active.filter((d) => d.action === 'withdraw').map((d) => objectKey(d.object))),
  }
}
export const itemExcluded = (decisions, id) => pruningState(decisions).excluded.has(id)
/** Only an explicit keep clears a learner flag; revise leaves a flagged item out until it is fixed. Flags stay for audit. */
export function practiceExclusions(flaggedIds = [], decisions = []) {
  const state = pruningState(decisions)
  const allowed = new Set(state.active.filter((d) => d.action === 'keep').map((d) => d.object.id))
  return new Set([...flaggedIds].filter((id) => !allowed.has(id)).concat([...state.excluded]))
}
export const materialWithdrawn = (decisions, kind, id) => pruningState(decisions).withdrawn.has(objectKey({ kind, id }))
// Display metadata is passed only by the local UI. CLI/list exports keep IDs.
export const materialName = (object, names) => names ? names[objectKey(object)] ?? `已不在题库里的题 · ${object.id}`
  : `${({ grammar: '练习题', chunk: '语块', example: '例句', literature: '精读文章', rfi: 'RFI 节目', magazine: '杂志', book: '书', exam: '考试样题', textbook: '教材', audio: '教材音轨' })[object.kind] ?? '学习内容'} · ${object.id}`
export function utilitySourceName(source, names) {
  const name = { textbook: '教材', book: '练习书', exam: '考试样题', literature: '文学', magazine: '杂志', rfi: 'RFI', acfle: 'ac-fle', connecteur: '连接词语块', free: '自编题库', unknown: '来源未记录' }[source?.kind] ?? '学习内容'
  const id = source?.id ?? source?.bookId ?? source?.group
  if (names) return `${names[JSON.stringify([source?.kind, id ?? 'unknown'])] ?? name}${source?.unit !== undefined ? ` · 单元 ${source.unit}` : ''}`
  return `${name}${id ? ` · ${id === 'grammar-bank' ? 'Parcours 语法' : /^latelier-/u.test(id) ? `L’atelier ${id.slice(9).toUpperCase()}` : id}` : ''}${source?.unit ? ` · 单元 ${source.unit}` : ''}`
}

/** Filter a saved selection in memory as well as new plans. Undo restores its original IDs. */
export function pruneTask(task, decisions = []) {
  const { excluded } = pruningState(decisions)
  const allowed = (id) => !excluded.has(id) && !excluded.has(task.rotations?.[id]?.forItemId)
  const result = { ...task, itemIds: task.itemIds.filter(allowed), reviewIds: task.reviewIds.filter(allowed),
    ...(task.chunkIds ? { chunkIds: task.chunkIds.filter(allowed) } : {}),
    ...(task.rotations ? { rotations: Object.fromEntries(Object.entries(task.rotations).filter(([id]) => allowed(id))) } : {}) }
  if (['textbook', 'textbook-listening', 'relisten', 'retell'].includes(task.kind) && task.bookId) {
    const parentWithdrawn = materialWithdrawn(decisions, 'textbook', task.bookId)
    result.media = task.media.filter((m) => !parentWithdrawn && !materialWithdrawn(decisions, 'audio', `${task.bookId}:${m.id}`))
    if (parentWithdrawn || task.kind !== 'textbook' && task.media.length > 0 && result.media.length === 0) {
      return { ...result, kind: 'input-complete', reason: '这份材料已暂不推荐，可从书架打开。' }
    }
  }
  if (['reading', 'listening', 'textbook-listening', 'relisten'].includes(task.kind)) {
    const withdrawn = task.kind === 'reading' ? materialWithdrawn(decisions, 'literature', task.itemId)
      : task.kind === 'listening' ? materialWithdrawn(decisions, 'rfi', task.sourceId)
        : materialWithdrawn(decisions, 'audio', `${task.bookId}:${task.media[0]?.id}`)
    if (withdrawn) return { ...result, kind: 'input-complete', reason: '这份材料已暂不推荐，可从书架打开。' }
  }
  return result
}
