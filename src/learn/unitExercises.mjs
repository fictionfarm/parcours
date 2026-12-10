import syllabusA1 from '../../content/mainline/units-grammar.json' with { type: 'json' }
import syllabusA2 from '../../content/mainline/units-grammar-a2.json' with { type: 'json' }
import syllabusB1 from '../../content/mainline/units-grammar-b1.json' with { type: 'json' }
import syllabusB2 from '../../content/mainline/units-grammar-b2.json' with { type: 'json' }
import batch01 from '../../content/grammar/batch-01.json' with { type: 'json' }
import batch02 from '../../content/grammar/batch-02.json' with { type: 'json' }
import batch03 from '../../content/grammar/batch-03.json' with { type: 'json' }
import batch04 from '../../content/grammar/batch-04.json' with { type: 'json' }
import batch05 from '../../content/grammar/batch-05.json' with { type: 'json' }
import batch06 from '../../content/grammar/batch-06.json' with { type: 'json' }
import batch07 from '../../content/grammar/batch-07.json' with { type: 'json' }
import batch08 from '../../content/grammar/batch-08.json' with { type: 'json' }
import batch09 from '../../content/grammar/batch-09.json' with { type: 'json' }
import batch10 from '../../content/grammar/batch-10.json' with { type: 'json' }
import batch11 from '../../content/grammar/batch-11.json' with { type: 'json' }
import batch12 from '../../content/grammar/batch-12.json' with { type: 'json' }
import batch13 from '../../content/grammar/batch-13.json' with { type: 'json' }
import batch14 from '../../content/grammar/batch-14.json' with { type: 'json' }
import batch15 from '../../content/grammar/batch-15.json' with { type: 'json' }
import { PERSONS, TENSES, conjugate, withSubject } from './conjugation.mjs'
import { levelAllows } from './unitSteps.mjs'
import { sourceRef } from './sourceRef.mjs'
import { withGrammarTopic } from './bundledTopics.mjs'

export const GRAMMAR_BANK = [batch01, batch02, batch03, batch04, batch05, batch06, batch07, batch08, batch09, batch10, batch11, batch12, batch13, batch14, batch15].flatMap((batch) => batch.items).filter((item) => item.status === 'online').map(withGrammarTopic)
const normalize = (value) => String(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/gu, "'")
// Only explicit correspondences are used; a shared level alone is not a unit mapping.
const POINT_MATCHERS = [
  ['present-irreguliers', /au present|present.*irregulier/u],
  ['passe-compose-auxiliaire-accord', /passe compose/u],
  ['imparfait-formation', /imparfait/u],
  ['futur-simple', /futur simple/u],
  ['pronoms-complements', /pronom.*(?:complement|\by\b|\ben\b)/u],
  ['infinitif-apres-verbe', /(?:obligation|possibilite).*devoir.*pouvoir|infinitif/u],
  ['conditionnel-present', /conditionnel present/u],
  ['subjonctif-present', /subjonctif present/u],
  ['plus-que-parfait', /plus-que-parfait/u],
  ['passif', /passif/u],
  ['gerondif-participe-present', /gerondif|participe present/u],
  ['relatifs-dont-ce-qui', /relatif.*dont/u],
  ['discours-indirect-present', /discours indirect.*present/u],
  ['conditionnel-passe', /conditionnel passe/u],
  ['futur-anterieur', /futur anterieur/u],
]

// B1/B2 units name their grammar-bank points explicitly (the bank's own level still filters them).
export const SYLLABI = [syllabusA1, syllabusA2, syllabusB1, syllabusB2]

export function unitSyllabus(book, unit, syllabi = SYLLABI) {
  const id = typeof book === 'string' ? book : book.id
  const data = syllabi.find((entry) => entry.book === id)
  const entry = data?.units[String(unit)]
  const tenses = Object.entries(data?.tensesByUnit ?? {}).filter(([start]) => Number(start) <= Number(unit))
    .sort(([a], [b]) => Number(b) - Number(a))[0]?.[1] ?? []
  const known = (list) => list.map((tense) => tense === 'impératif' ? 'impératif présent' : tense).filter((tense) => TENSES.includes(tense))
  return { ...entry, grammar: entry?.grammar ?? [], verbs: entry?.verbs ?? [],
    points: entry?.points ?? POINT_MATCHERS.filter(([, pattern]) => entry?.grammar.some((point) => pattern.test(normalize(point)))).map(([key]) => key),
    // Fluency rounds use every learned tense; the unit's own drill may be narrower (e.g. past participles only).
    tenses: known(tenses), drillTenses: known(entry?.drillTenses ?? tenses), mapped: Boolean(entry) }
}

/** Empty verb units reuse only this book's earlier units, never the global verb pool. */
export function unitFluencyVerbs(book, unit, syllabi = SYLLABI) {
  const own = unitSyllabus(book, unit, syllabi).verbs
  if (own.length) return own
  const data = syllabi.find((entry) => entry.book === book)
  return [...new Set(Object.entries(data?.units ?? {}).filter(([key]) => Number(key) < Number(unit)).flatMap(([, entry]) => entry.verbs))]
}

// A stable ID within the existing learn store's 41-character item-ID contract.
function cellId(book, unit, verb, tense, person) {
  let hash = 2166136261
  for (const code of `${book}|${unit}|${verb}|${tense}|${person}`) hash = Math.imul(hash ^ code.codePointAt(0), 16777619)
  return `ux-${(hash >>> 0).toString(36)}`
}
function conjugationItems(book, unit, level, syllabus) {
  const ref = { kind: 'textbook', id: book, unit: String(unit), label: `L'atelier ${level}` }
  return syllabus.verbs.flatMap((verb) => syllabus.drillTenses.flatMap((tense) => PERSONS.flatMap((person) => {
    const forms = conjugate(verb, tense, person).map((form) => tense === 'impératif présent' ? form : withSubject(person, form))
    if (!forms.length) return []
    return [{ id: cellId(book, unit, verb, tense, person), point: `unit-${book}-${unit}`, level, type: 'form',
      prompt: `${person} · ${verb} · ${tense}`, answer: forms[0], accept: forms.slice(1), verb: { inf: verb, tense, person },
      explanationZh: `${verb} · ${tense} · ${person}`, source: 'conjugation', sourceRef: ref, exerciseKind: 'conjugation' }]
  })))
}

/** Providers are synchronous, read-only adapters over loaded, reviewed content.
 * Register the same adapter on client/server; return its stable items for the requested unit.
 * No importing, downloading, model calls or record writes occur during planning.
 */
export function createUnitExerciseRegistry() {
  const providers = new Map()
  return {
    register(name, provider) {
      if (providers.has(name)) throw new Error(`练习题源已注册：${name}`)
      if (typeof provider !== 'function') throw new TypeError('练习题源需要读取函数。')
      providers.set(name, provider)
      return () => providers.delete(name)
    },
    items(context) { return [...providers.values()].flatMap((read) => read(context)) },
  }
}
export const unitExerciseRegistry = createUnitExerciseRegistry()
export const registerUnitExerciseSource = (name, provider) => unitExerciseRegistry.register(name, provider)

/** Source order: ac-fle/other registered sources → grammar → conjugation → books. */
export function unitExerciseSet(book, unit, level, { bank = GRAMMAR_BANK, registry = unitExerciseRegistry, syllabi } = {}) {
  const id = typeof book === 'string' ? book : book.id
  const syllabus = unitSyllabus(id, unit, syllabi)
  const grammar = bank.filter((item) => item.status !== 'held' && levelAllows(level, item.level) && syllabus.points.includes(item.point))
    .map((item) => ({ ...item, sourceRef: item.sourceRef ?? { kind: 'free', id: 'grammar-bank', label: 'Parcours 语法题库' }, exerciseKind: 'grammar' }))
  const external = registry.items({ book: id, unit: String(unit), level, syllabus }).filter((item) => item.status !== 'held' && levelAllows(level, item.level))
    .map((item) => ({ ...item, exerciseKind: 'external' }))
  const seen = new Set()
  return [...external.filter((item) => item.source !== 'books'), ...grammar, ...conjugationItems(id, unit, level, syllabus), ...external.filter((item) => item.source === 'books')].map((item) => {
    // Fail visibly for an invalid adapter instead of silently offering an ungradable question.
    if (!/^[a-z0-9-]{2,41}$/u.test(item.id) || !['form', 'cloze', 'choice', 'correction'].includes(item.type)
      || typeof item.prompt !== 'string' || typeof item.answer !== 'string' || !item.answer.trim() || !Array.isArray(item.accept)
      || item.type === 'choice' && !item.options?.includes(item.answer)) throw new Error(`练习题不能判分：${item.id}`)
    return { ...item, sourceRef: sourceRef(item.sourceRef) }
  }).filter((item) => { if (seen.has(item.id)) return false; seen.add(item.id); return true })
}

/** Reconstruct previous unit items too, so their spaced reviews stay available. */
export function exercisePool(records, book, unit, level, options) {
  const contexts = new Map([[`${book}:${unit}`, { book, unit, level }]])
  for (const event of records.mainline ?? []) {
    if (event.type === 'session-started') contexts.set(`${event.sourceRef.id}:${event.sourceRef.unit}`, { book: event.sourceRef.id, unit: event.sourceRef.unit, level: event.level })
  }
  for (const attempt of records.attempts ?? []) {
    const ref = attempt.unitRef ?? attempt.sourceRef
    const match = ref?.kind === 'textbook' && /^latelier-(a1|a2|b1|b2)$/u.exec(ref.id)
    if (match && ref.unit !== undefined) contexts.set(`${ref.id}:${ref.unit}`, { book: ref.id, unit: ref.unit, level: match[1].toUpperCase() })
  }
  return [...new Map([...contexts.values()].flatMap((entry) => unitExerciseSet(entry.book, entry.unit, entry.level, options)).map((item) => [item.id, item])).values()]
}
