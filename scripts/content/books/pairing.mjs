export const STATUSES = ['paired', 'count-mismatch', 'no-answer', 'no-exercise', 'free']
const key = (record) => record.page === null ? null : `${record.page}:${record.number}`

export function pairExercises(exercises, answers, { scopePages = null } = {}) {
  const indexed = new Map(), used = new Set(), pairs = [], excludedAnswers = []
  for (const answer of answers) {
    if (scopePages && answer.page !== null && !scopePages.includes(answer.page)) { excludedAnswers.push(answer.id); continue }
    const k = key(answer)
    if (k) indexed.set(k, [...(indexed.get(k) ?? []), answer])
  }
  for (const exercise of exercises) {
    const found = indexed.get(key(exercise)) ?? []
    for (const answer of found) used.add(answer.id)
    const itemCount = exercise.items.length, blankCount = exercise.items.reduce((n, item) => n + item.blanks, 0), answerCount = found.length === 1 ? found[0].items.length : null
    const counts = { items: itemCount, blanks: blankCount, answers: answerCount }, reasons = []
    let status
    if (exercise.kind === 'free') status = 'free'
    else if (!found.length) { status = 'no-answer'; reasons.push('answer-key-missing') }
    else {
      const answer = found[0]
      if (found.length !== 1) reasons.push('duplicate-answer-key')
      if (!answerCount) reasons.push('answer-items-unsplit')
      if (!itemCount) reasons.push('exercise-items-unresolved')
      if ((exercise.warnings ?? []).some((w) => ['duplicate-exercise-key', 'duplicate-item-number', 'unassigned-body-lines', 'cross-column-line', 'circle-instruction-unresolved'].includes(w))) reasons.push('exercise-structure-ambiguous')
      if (answerCount !== itemCount && answerCount !== blankCount) reasons.push('different-counts')
      // Equal counts with different explicit labels are not a reliable pairing.
      if (answerCount === itemCount && exercise.items.every((i) => i.numbering !== 'unnumbered') && answer.items.every((i) => i.numbering !== 'sequence') && exercise.items.some((item, i) => item.n !== answer.items[i].n)) reasons.push('different-item-numbers')
      status = reasons.length ? 'count-mismatch' : 'paired'
    }
    const pairing = { status, answerIds: found.map((a) => a.id), counts, reasons }
    exercise.pairing = pairing
    for (const answer of found) answer.pairing = { status, exerciseId: exercise.id }
    pairs.push({ exerciseId: exercise.id, ...pairing, page: exercise.page, number: exercise.number,
      images: [exercise.layout.image, ...found.flatMap((a) => a.layout.images)] })
  }
  for (const answer of answers) {
    if (used.has(answer.id)) continue
    if (excludedAnswers.includes(answer.id)) { answer.scope = 'outside-selected-exercise-pages'; continue }
    answer.pairing = { status: 'no-exercise', exerciseId: null }
    pairs.push({ status: 'no-exercise', exerciseId: null, answerIds: [answer.id], reasons: ['exercise-key-missing'], page: answer.page, number: answer.number, images: answer.layout.images })
  }
  return { pairs, excludedAnswers, statistics: Object.fromEntries(STATUSES.map((s) => [s, pairs.filter((p) => p.status === s).length])) }
}
