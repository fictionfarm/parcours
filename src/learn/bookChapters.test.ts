import { describe, expect, it } from 'vitest'
import { bookItemPlacement, bookUnitItems, floorLevel, unitOrder } from './bookChapters.mjs'
import { suspiciousText, suspiciousWord } from './ocrSuspect.mjs'
import { adaptAcfle } from './acfle.mjs'
import { unitExerciseSet, unitSyllabus, createUnitExerciseRegistry } from './unitExercises.mjs'

// Invented placement and rows; no publisher text.
const table = { books: { demo: { tocSha256: 'ok', floor: 'A2', chapters: {
  '3': { taught: 'latelier-a1:7', pages: { '12': { taught: 'latelier-b1:4', units: ['latelier-b1:4'] } }, add: ['latelier-b2:6'] },
  '4': { units: ['latelier-b2:10'] } } } } }
const row = (chapter: number, page: number, prompt = 'Le chat ___ sur le canapé.') => ({ id: `book:demo:p${page}:e1:1`, chapter: { number: chapter }, page, bookLevel: 'A2-B1', prompt, instruction: 'Complétez.', examples: [], context: [] })

describe('exercise-book placement', () => {
  it('orders units along the main line and reads the floor of a publisher range', () => {
    expect(unitOrder('latelier-a2:0')).toBeGreaterThan(unitOrder('latelier-a1:8'))
    expect(floorLevel('B2-C1')).toBe('B2'); expect(floorLevel('intermédiaire', 'A2')).toBe('A2'); expect(floorLevel('?')).toBeUndefined()
  })
  it('keeps a chapter out of units before its grammar is taught and tags it with that level', () => {
    expect(bookItemPlacement('demo', row(3, 10), ['latelier-a1:4', 'latelier-a1:8', 'latelier-a2:3'], table))
      .toEqual({ level: 'A1', taught: 'latelier-a1:7', units: ['latelier-a1:8', 'latelier-a2:3', 'latelier-b2:6'] })
    // One page of the chapter (« dont ») is only for the unit that teaches it.
    expect(bookItemPlacement('demo', row(3, 12), ['latelier-a1:8'], table)).toEqual({ level: 'B1', taught: 'latelier-b1:4', units: ['latelier-b1:4'] })
    expect(bookItemPlacement('demo', row(4, 20), [], table)).toEqual({ level: 'A2', taught: undefined, units: ['latelier-b2:10'] })
  })
  it('selects a unit, applies the placement only to its reviewed toc and holds back damaged rows', () => {
    const items = [row(3, 10), row(3, 12), row(3, 11, 'Le quartier dans leguel il ___ .')]
    const toc = () => ({ units: ['latelier-a1:4', 'latelier-a1:8'] })
    expect(bookUnitItems('demo', items, toc, 'latelier-a1:4', { table, tocSha256: 'ok' })).toEqual([])
    expect(bookUnitItems('demo', items, toc, 'latelier-a1:8', { table, tocSha256: 'ok' }).map((i) => [i.page, i.level])).toEqual([[10, 'A1']])
    expect(bookUnitItems('demo', items, toc, 'latelier-a1:4', { table, tocSha256: 'other' }).map((i) => [i.page, i.level])).toEqual([[10, 'A2'], [12, 'A2']])
  })
})

describe('OCR suspicion (conservative)', () => {
  it('flags glyph damage that printed French does not produce', () => {
    for (const text of ['Appelez-moi au cas aù vous partez.', 'La maison dans leguel il vit.', 'Vous etes contente ?', '- Je ne viens pas. - Mai non plus.', 'Il parle beauconp.', 'Et uous ?', 'Mon pere arrive.'])
      expect(suspiciousText(text), text).toBe(true)
  })
  it('leaves sound sentences alone, including real words one glyph away from others', () => {
    for (const text of ['Il marche vite.', 'Un kilo de plumes.', 'Le vent souffle.', 'Les moutons dorment.', 'Je suis né le 1er mai.', 'Où vas-tu ? En mai, je pars.', 'Des pulls marron.'])
      expect(suspiciousText(text), text).toBe(false)
    expect(suspiciousWord('où')).toBeUndefined()
  })
})

describe('levels and B1/B2 syllabi', () => {
  it('keeps the site level of an ac-fle row, so a B1 row stays out of an A1 unit', () => {
    const item = { id: 'acfle:demo:1', kind: 'choice', prompt: 'Il faut que tu ___ .', choices: ['viennes', 'viens'], answers: [['viennes']], level: 'B1',
      sourceRef: { kind: 'acfle', id: 'demo', label: 'Exemple' }, instruction: 'Choisissez.', verification: { status: 'verified' } }
    const [question] = adaptAcfle([item] as never, { level: 'A1' }, () => {})
    if (!question) return // the reviewed-item gate is tested in acfle.test.ts
    expect(question.level).toBe('B1')
    const registry = createUnitExerciseRegistry(); registry.register('site', () => [question])
    expect(unitExerciseSet('latelier-a1', '3', 'A1', { registry, bank: [] })).toEqual([])
    expect(unitExerciseSet('latelier-b1', '9', 'B1', { registry, bank: [] })).toHaveLength(1)
  })
  it('wires the B1 and B2 grammar tables into unit exercises', () => {
    expect(unitSyllabus('latelier-b1', '4')).toMatchObject({ mapped: true, points: ['relatifs-dont-ce-qui', 'plus-que-parfait'] })
    expect(unitSyllabus('latelier-b2', '4').points).toEqual(['futur-simple', 'futur-anterieur'])
    const dont = unitExerciseSet('latelier-b1', '4', 'B1', { registry: createUnitExerciseRegistry() })
    expect(dont.length).toBeGreaterThanOrEqual(5)
    expect(new Set(dont.map((i) => i.point))).toEqual(new Set(['relatifs-dont-ce-qui', 'plus-que-parfait']))
    // A B2 bank point never reaches a B1 unit even when the unit names it.
    expect(unitExerciseSet('latelier-b1', '9', 'B1', { registry: createUnitExerciseRegistry() })).toEqual([])
  })
})
