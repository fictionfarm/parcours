/** Normalization for scoring; accents deliberately remain significant. Sentence-final . ! ? … are dropped
 * (whole-sentence answers are often typed with a full stop); punctuation inside the answer still counts. */
export function normalizeAnswer(value) {
  return typeof value === 'string' ? value.normalize('NFC').toLocaleLowerCase('fr')
    .replace(/[’‘ʼ＇`]/gu, "'").replace(/\s+/gu, ' ').replace(/\s*'\s*/gu, "'").replace(/[\s.!?…]+$/u, '').trim() : ''
}

const withoutAccents = (value) => value.normalize('NFD').replace(/\p{M}/gu, '')

/**
 * Blank/drag: ordered string[] (a string is accepted for one blank).
 * Choice: option text or zero-based index in THIS item's choices array.
 * Does not mutate the item, response, or any learner records.
 */
export function gradeAcfle(item, response) {
  if (!['blank', 'drag', 'choice'].includes(item?.kind) || !Array.isArray(item.answers) || !item.answers.length ||
      item.answers.some((answers) => !Array.isArray(answers) || !answers.length || answers.some((a) => typeof a !== 'string' || !normalizeAnswer(a)))) {
    throw new TypeError('无效的 ac-fle 答案结构')
  }
  const choice = item.kind === 'choice'
  if (choice && (!Array.isArray(item.choices) || item.answers.length !== 1)) throw new TypeError('无效的 ac-fle 选项')
  let responses
  if (choice) {
    const selected = Number.isInteger(response) ? item.choices[response] : response
    responses = [typeof selected === 'string' && item.choices.includes(selected) ? selected : '']
  } else {
    if (item.blanks !== item.answers.length) throw new TypeError('空位数量与答案不符')
    responses = Array.isArray(response) ? response : typeof response === 'string' ? [response] : []
    if (responses.length > item.answers.length || responses.some((r) => typeof r !== 'string')) throw new TypeError('作答必须按空位顺序提供字符串')
  }
  const details = item.answers.map((answers, index) => {
    const value = responses[index] ?? '', normalized = normalizeAnswer(value)
    const correct = Boolean(normalized) && answers.some((a) => normalizeAnswer(a) === normalized)
    const accent = !choice && !correct && Boolean(normalized) && answers.some((a) => withoutAccents(normalizeAnswer(a)) === withoutAccents(normalized))
    const status = correct ? 'correct' : accent ? 'accent' : normalized ? 'incorrect' : 'unanswered'
    return { index, response: value, expected: [...answers], correct, status, label: accent ? '重音' : null }
  })
  const score = details.filter((d) => d.correct).length
  return { correct: score === details.length, score, maxScore: details.length, accentErrors: details.filter((d) => d.status === 'accent').map((d) => d.index), details }
}

/** Shuffle only when presenting an exercise; persisted source order stays intact. */
export function prepareAcfle(item, random = Math.random) {
  const result = structuredClone(item)
  if (!['choice', 'drag'].includes(result.kind)) return result
  const options = result.choices.map((text, originalIndex) => ({ text, originalIndex }))
  for (let i = options.length - 1; i > 0; i--) {
    const value = random()
    if (!(value >= 0 && value < 1)) throw new TypeError('随机数必须在 [0, 1) 内')
    const j = Math.floor(value * (i + 1))
    ;[options[i], options[j]] = [options[j], options[i]]
  }
  result.choices = options.map((o) => o.text)
  if (result.kind === 'choice') result.correctChoiceIndex = options.findIndex((o) => o.originalIndex === item.correctChoiceIndex)
  return result
}
