import { describe, expect, it } from 'vitest'
import { SYLLABI, createUnitExerciseRegistry, exercisePool, unitExerciseSet, unitFluencyVerbs, unitSyllabus } from './unitExercises.mjs'
import { conjugate } from './conjugation.mjs'
import { grade } from '../v3/learn/answers'
import { emptyRecords } from './mainlineFixture'
import type { BankItem } from '../v3/learn/types'

const ref = { kind: 'acfle' as const, id: 'authored', label: '自编测试题' }
const item: BankItem & { sourceRef: typeof ref } = { id: 'authored-question', level: 'A1', point: 'salutation', type: 'choice', prompt: 'Bonjour ?', options: ['Bonjour', 'Au revoir'], answer: 'Bonjour', accept: [], explanationZh: '打招呼。', source: 'authored', sourceRef: ref }
describe('unit exercise contract', () => {
  it('merges providers, matching grammar and conjugation in order, deduplicating by stable ID', () => {
    const registry = createUnitExerciseRegistry()
    const remove = registry.register('authored', ({ book, unit }) => book === 'latelier-a1' && unit === '0' ? [item] : [])
    const bank = [{ ...item, id: 'authored-grammar', type: 'cloze' as const, point: 'present-irreguliers' }, { ...item, id: 'unrelated', point: 'passif' }, { ...item, id: 'too-hard', level: 'B2' as const, point: 'present-irreguliers' }, { ...item, point: 'present-irreguliers' }]
    const exercises = unitExerciseSet('latelier-a1', '0', 'A1', { registry, bank })
    expect(exercises.map((entry) => entry.exerciseKind)).toEqual(['external', 'grammar', ...Array<string>(6).fill('conjugation')])
    expect(exercises.slice(0, 2).map((entry) => entry.id)).toEqual([item.id, 'authored-grammar'])
    expect(exercises[0].sourceRef).toEqual(ref)
    for (const exercise of exercises) expect(grade(exercise, exercise.answer).correct).toBe(true)
    remove()
    expect(unitExerciseSet('latelier-a1', '0', 'A1', { registry, bank: [] })).toHaveLength(6)
  })
  it('does not use the entire grammar level when its unit mapping is missing', () => {
    expect(unitExerciseSet('latelier-b1', '9', 'B1', { bank: [item] })).toEqual([])
    expect(unitSyllabus('latelier-b1', '9')).toMatchObject({ mapped: true, points: [] })
    expect(unitSyllabus('latelier-c1', '1').mapped).toBe(false)
    expect(unitExerciseSet('latelier-a1', '7', 'A1')).toEqual([])
  })
  it('uses the unit verbs and only introduced tenses; IDs survive source registration', () => {
    const early = unitExerciseSet('latelier-a1', '0', 'A1')
    expect(new Set(early.map((entry) => entry.verb?.inf))).toEqual(new Set(["s'appeler"]))
    expect(new Set(early.map((entry) => entry.verb?.tense))).toEqual(new Set(['présent']))
    expect(early.find((entry) => entry.verb?.person === 'je')?.answer).toBe('je m’appelle')
    const later = unitExerciseSet('latelier-a1', '5', 'A1')
    expect(new Set(later.map((entry) => entry.verb?.tense))).toEqual(new Set(['présent', 'futur proche', 'passé composé']))
    expect(unitSyllabus('latelier-a1', '8').tenses).toContain('impératif présent')
    const registry = createUnitExerciseRegistry(); registry.register('authored', () => [item])
    expect(unitExerciseSet('latelier-a1', '0', 'A1', { registry }).slice(1).map((entry) => entry.id)).toEqual(early.map((entry) => entry.id))
  })
  it('maps L’atelier A2: unit drills stay narrow while fluency keeps every learned tense', () => {
    const participles = unitExerciseSet('latelier-a2', '4', 'A2', { bank: [] })
    expect(new Set(participles.map((entry) => entry.verb?.tense))).toEqual(new Set(['passé composé']))
    expect(participles).toHaveLength(3 * 6)
    expect(unitSyllabus('latelier-a2', '4').tenses).toEqual(expect.arrayContaining(['futur simple', 'imparfait', 'passé composé']))
    expect(unitSyllabus('latelier-a2', '8').tenses).toContain('conditionnel présent')
    expect(unitSyllabus('latelier-a2', '1').points).toEqual(['pronoms-complements', 'futur-simple'])
    expect(unitFluencyVerbs('latelier-a2', '1')).toEqual(['nettoyer'])
    expect(unitExerciseSet('latelier-a2', '6', 'A2', { bank: [] }).map((entry) => entry.answer)).toContain('assieds-toi')
    // Only verbs the engine can conjugate are listed.
    for (const syllabus of SYLLABI) for (const [unit, entry] of Object.entries(syllabus.units)) {
      for (const tense of unitSyllabus(syllabus.book, unit).drillTenses) for (const verb of entry.verbs) expect(() => conjugate(verb, tense, 'il')).not.toThrow()
    }
  })
  it('reconstructs old unit questions for spaced reviews, retaining their source', () => {
    const records = emptyRecords(), previous = unitExerciseSet('latelier-a1', '0', 'A1')[0]
    records.attempts.push({ at: '2026-10-28T10:00:00Z', itemId: previous.id, sessionId: 'old', answer: previous.answer, kind: 'first', correct: true, ms: 100, sourceRef: previous.sourceRef })
    expect(exercisePool(records, 'latelier-a1', '1', 'A1').find((entry) => entry.id === previous.id)?.sourceRef).toEqual(previous.sourceRef)
  })
  it('rejects an adapter without a gradable answer or structured source', () => {
    const registry = createUnitExerciseRegistry(); registry.register('broken', () => [{ ...item, answer: '' }])
    expect(() => unitExerciseSet('latelier-a1', '0', 'A1', { registry })).toThrow('不能判分')
  })
  it.each([
    ['manger', 'futur proche', 'je', 'vais manger'], ['s’appeler', 'futur proche', 'tu', 'vas t’appeler'],
    ['arriver', 'passé récent', 'il', 'vient d’arriver'], ['se coucher', 'passé récent', 'nous', 'venons de nous coucher'],
  ] as const)('grades taught periphrastic forms: %s, %s, %s', (verb, tense, person, answer) => {
    expect(conjugate(verb, tense, person)).toEqual([answer])
  })
})
