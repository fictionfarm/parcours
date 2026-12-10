import { afterEach, describe, expect, it } from 'vitest'
import libraryMap from '../../../content/grammar/library-map.json'
import { acfleCache } from './acfle'
import { POINTS, BANK } from './bank'
import { booksCache } from './books'
import { libraryPoint, libraryPracticeItems } from './library'
import { planSession, pointProgress } from './schedule'

// Authored examples only: no row of the private content library is used here.
const bookItem = (n: number, chapter: number) => ({ id: `book:gp-intermediaire:p${10 + n}:e1:${n}`, type: 'cloze' as const, prompt: `Exemple inventé ${n} : je ___ là.`, instruction: 'Complétez.',
  context: [], examples: [], answers: ['suis'], chapter: { number: chapter, title: 'Chapitre inventé' }, page: 10 + n, bookLevel: 'intermédiaire', level: 'A1',
  sourceRef: { kind: 'book' as const, id: 'gp-intermediaire', label: 'Livre inventé', page: 10 + n }, accuracy: 'blind-agreed' as const, blindCheck: { batch: 't', model: 't', status: 'agree' as const } })

afterEach(() => { booksCache.clear(); acfleCache.clear() })

describe('content-library questions under the grammar points of 练习', () => {
  it('maps every family to a grammar point that exists', () => {
    const keys = new Set(POINTS.map((point) => point.key))
    for (const [family, point] of Object.entries(libraryMap.families)) expect(keys.has(point), family).toBe(true)
  })

  it('lists a loaded chapter under its point, once, and leaves unlisted chapters out', () => {
    // The same chapter reaches two units; chapter 9 is in no family.
    booksCache.set('latelier-a1', '1', [bookItem(1, 1), bookItem(2, 9)] as never)
    booksCache.set('latelier-a1', '2', [bookItem(1, 1)] as never)
    const items = libraryPracticeItems()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ practicePoint: 'present-etre-avoir', point: 'books-gp-intermediaire', family: 'books-gp-intermediaire:1', source: 'books' })
    expect(libraryPoint({ point: 'acfle-page-inventee' })).toBeUndefined()
  })

  it('counts and plans them under the practice point without changing the item', () => {
    booksCache.set('latelier-a1', '1', [bookItem(1, 1), bookItem(3, 1)] as never)
    const items = libraryPracticeItems()
    const progress = pointProgress([...BANK, ...items], new Map(), '2026-12-10', new Set())
    expect(progress.get('present-etre-avoir')?.total).toBe(BANK.filter((item) => item.point === 'present-etre-avoir').length + 2)
    const plan = planSession({ bank: [...BANK, ...items], points: POINTS, states: new Map(), flagged: new Set(), today: '2026-12-10', size: 200, source: { kind: 'point', point: 'present-etre-avoir' } })
    expect(plan.items.filter((item) => item.source === 'books').map((item) => item.point)).toEqual(['books-gp-intermediaire', 'books-gp-intermediaire'])
  })
})
