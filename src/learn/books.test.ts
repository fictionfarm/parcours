import { describe, expect, it } from 'vitest'
import authored from '../../server/books/fixtures/mainline.json'
import { adaptBooks, bookContext, bookItemId, createBooksCache, type BookItem } from './books.mjs'
import { grade } from '../v3/learn/answers'
import { createUnitExerciseRegistry, unitExerciseSet, unitSyllabus } from './unitExercises.mjs'

const items = authored as BookItem[]
describe('books adapter', () => {
  it('keeps IDs stable within the store contract and keeps the item level instead of the unit level', () => {
    const one = adaptBooks(items, { level: 'A1' })[0], two = adaptBooks(items, { level: 'B2' })[0]
    expect(one.id).toBe(two.id)
    expect(bookItemId(items[0].id + 'long'.repeat(100))).toMatch(/^[a-z0-9-]{2,41}$/u)
    expect(one).toMatchObject({ level: 'A1', bookLevel: 'A1', sourceRef: items[0].sourceRef, context: [items[0].context[0], '→ 本题', '2. Nora prépare un … demain.'], examples: items[0].examples })
    expect(two.level).toBe('A1')
    expect(adaptBooks([{ ...items[0], bookLevel: 'B2-C1' }], { level: 'A1' })[0].level).toBe('B2')
    expect(adaptBooks([{ ...items[0], level: 'B1' } as BookItem], { level: 'A1' })[0].level).toBe('B1')
    expect(bookItemId(items[0].id + ':1')).not.toBe(bookItemId(items[0].id + ':2'))
  })
  it('masks the current row in legacy context, keeping the other rows and all split blanks hidden', () => {
    const item = { ...items[0], id: 'book:gp-intermediaire:p10:e1:2:1', prompt: 'Elle ___ ici et il … là.',
      context: ['Un récit inventé.', '1. Il reste ___.', '2. Elle ___ ici et il ___ là.', '3. Elle ___ ici et il ___ là.'] }
    expect(bookContext(item)).toEqual(['Un récit inventé.', '1. Il reste ….', '→ 本题', '3. Elle … ici et il … là.'])
    expect(bookContext({ ...item, context: ['→ 本题'] })).toEqual(['→ 本题'])
    expect(item.context[2]).toContain('Elle ___')
  })
  it('puts books after ac-fle, grammar and conjugation independently of registration order', () => {
    const cache = createBooksCache(), registry = createUnitExerciseRegistry()
    cache.set('latelier-a1', '0', items); registry.register('books', cache.provider)
    const site = { ...adaptBooks(items, { level: 'A1' })[0], source: 'acfle', id: 'af-invente' }
    registry.register('acfle', () => [site])
    const grammar = { ...site, id: 'grammar-invente', point: 'present-irreguliers', source: 'grammar' }
    const set = unitExerciseSet('latelier-a1', '0', 'A1', { registry, bank: [grammar] })
    expect(set.map((i) => i.source)).toEqual(['acfle', 'grammar', ...Array<string>(6).fill('conjugation'), 'books'])
    expect(cache.provider({ book: 'latelier-a1', unit: '0', level: 'A2', syllabus: unitSyllabus('latelier-a1', '0') })[0].level).toBe('A1')
    cache.clear(); expect(cache.has('latelier-a1', '0')).toBe(false)
  })
  it('uses ac-fle grading for alternate keys, spaces, apostrophes, accents and terminal punctuation', () => {
    const [item] = adaptBooks([{ ...items[0], type: 'sentence', prompt: 'Réécrivez.', answers: ['Elle aime l’été.', 'Elle adore l’été.'] }], { level: 'A1' })
    expect(item.type).toBe('form')
    expect(grade(item, " ELLE adore  l' été! ")).toEqual({ correct: true })
    expect(grade(item, "Elle aime l'ete")).toEqual({ correct: false, nearMiss: 'accents' })
    expect(grade(item, "Elle n'aime pas l'été").correct).toBe(false)
    const [choice] = adaptBooks([{ ...items[0], type: 'choice', options: ['cadeau', 'présent', 'demain'] }], { level: 'A1' })
    expect(grade(choice, 'présent')).toEqual({ correct: true })
    expect(grade(choice, 'demain')).toEqual({ correct: false })
  })
})
