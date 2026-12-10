import { gradeAcfle } from '../../server/acfle/grade.mjs'
import { verifiedAcfle } from '../../server/acfle/verification.mjs'
import { BOOK_ORDER } from './unitSteps.mjs'

/** Stable across option shuffles, unit mappings and discarded neighbouring blanks. */
export function acfleItemId(id, blankIndex) {
  let hash = 14695981039346656037n
  for (const char of `${id}|${blankIndex}`) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0))) * 1099511628211n)
  return `af-${hash.toString(36)}`
}

export function acfleSegments(prompt) {
  const numbers = [...prompt.matchAll(/(?:^|\s)(\d+)[.)]\s*/gu)]
  if (numbers.length) {
    const starts = numbers.map((match) => match.index + (/^\s/u.test(match[0]) ? 1 : 0))
    // Preserve any introductory context before the first numbered sentence.
    starts[0] = 0
    return starts.map((start, index) => prompt.slice(start, starts[index + 1]).trim())
  }
  const result = [], context = []
  for (const line of prompt.split(/\r?\n/u).filter((text) => text.trim())) {
    context.push(line)
    if (/\{\{\d+\}\}/u.test(line)) { result.push(context.join('\n')); context.length = 0 }
  }
  if (context.length && result.length) result[result.length - 1] += `\n${context.join('\n')}`
  return result
}

/** Adapts reviewed local content; it neither fetches nor weakens unitExerciseSet validation. */
export function adaptAcfle(items, { level }, warn = console.warn) {
  return items.filter(verifiedAcfle).flatMap((item) => {
    // The site's own level decides; only an unlabelled item takes the unit's level.
    const base = { point: `acfle-${item.sourceRef.id}`, grammarTopic: item.grammarTopic, level: item.level ?? level, siteLevel: item.level, instruction: item.instruction,
      source: 'acfle', sourceRef: item.sourceRef, explanationZh: '', status: 'online' }
    const question = (blankIndex, prompt, type, answers, options) => ({ ...base,
      id: acfleItemId(item.id, blankIndex), origin: { id: item.id, blankIndex }, prompt, type,
      answer: answers[0], accept: answers.slice(1), ...(options ? { options } : {}) })
    if (item.kind === 'choice') return [question(0, item.prompt, 'choice', item.answers[0], [...item.choices])]
    if (!['blank', 'drag'].includes(item.kind)) throw new Error(`不支持的 ac-fle 题型：${item.id}`)
    return acfleSegments(item.prompt).flatMap((segment) => {
      const blanks = [...segment.matchAll(/\{\{([1-9]\d*)\}\}/gu)]
      if (blanks.length !== 1) {
        if (blanks.length > 1) warn(`ac-fle ${item.id}：同一段含多个空位，整段暂不收录。`)
        return []
      }
      const blankIndex = Number(blanks[0][1]), answers = item.answers[blankIndex - 1]
      if (!answers?.length) throw new Error(`ac-fle 空位缺少答案：${item.id} #${blankIndex}`)
      return [question(blankIndex, segment.replace(/^\d+[.)]\s*/u, '').replace(blanks[0][0], '___'), item.kind === 'drag' ? 'choice' : 'cloze', answers,
        item.kind === 'drag' ? [...new Set(item.choices)] : undefined)]
    })
  })
}

/** Each app/store owns its cache; planning only reads it synchronously. */
export function createAcfleCache() {
  const cache = new Map()
  return {
    has: (book, unit) => cache.has(`${book}:${unit}`),
    set: (book, unit, items) => { cache.set(`${book}:${unit}`, { items, levels: new Map() }) },
    clear: () => cache.clear(),
    provider: (context) => {
      const entry = cache.get(`${context.book}:${context.unit}`)
      if (!entry) return []
      if (!entry.levels.has(context.level)) entry.levels.set(context.level, adaptAcfle(entry.items, context))
      return entry.levels.get(context.level)
    },
  }
}

const MAIN_LINE_UNIT = /^(?:0|[1-9]\d*)$/u
const mainLineUnit = (book, unit) => BOOK_ORDER.includes(book) && MAIN_LINE_UNIT.test(String(unit))

/** Catalogue units plus earlier recorded units keep spaced reviews reconstructible. Only the four main-line books have
    unit exercises: a unit recorded for any other textbook (a workbook such as latelier-a1-cahier, an imported one) is
    skipped, since asking for its exercises fails and used to stop 今天, the main line and listening questions (12-05). */
export function acfleContexts(books, records = {}) {
  const units = new Set(books.flatMap((book) => book.units.filter((unit) => mainLineUnit(book.id, unit.unit)).map((unit) => `${book.id}:${unit.unit}`)))
  for (const event of [...(records.mainline ?? []), ...(records.attempts ?? [])]) {
    const ref = event.unitRef ?? event.sourceRef
    if (ref?.kind === 'textbook' && ref.unit !== undefined && mainLineUnit(ref.id, ref.unit)) units.add(`${ref.id}:${ref.unit}`)
  }
  return [...units].map((key) => key.split(':'))
}

export function gradeAcfleExercise(item, response) {
  const result = gradeAcfle({ kind: item.type === 'choice' ? 'choice' : 'blank', blanks: 1,
    answers: [[item.answer, ...item.accept]], choices: item.options }, response)
  return { correct: result.correct, ...(result.accentErrors.length ? { nearMiss: 'accents' } : {}) }
}

/** Shuffle at presentation, including when an exercise returns for a spaced review. */
export function prepareAcfleExercise(item, random = Math.random) {
  if (!['acfle', 'books'].includes(item.source) || item.type !== 'choice') return item
  const options = [...item.options]
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[options[i], options[j]] = [options[j], options[i]]
  }
  return { ...item, options }
}
