import { describe, expect, it, vi } from 'vitest'
import authored from '../../server/acfle/fixtures/mainline.json'
import { acfleContexts, acfleItemId, adaptAcfle, createAcfleCache, prepareAcfleExercise, type AcfleItem } from './acfle.mjs'
import { createUnitExerciseRegistry, exercisePool, unitExerciseSet } from './unitExercises.mjs'
import { grade } from '../v3/learn/answers'
import { emptyRecords } from './mainlineFixture'

const items = authored as AcfleItem[], context = { level: 'A1' as const }
describe('ac-fle reviewed unit adapter (authored examples only)', () => {
  it('filters unverified and omitted items in unit sets and practice pools, while allowing Claude decisions', () => {
    const variants: AcfleItem[] = ['pending', 'disagree', 'unclear', 'accent', 'omit', 'agree'].map((status, index) => ({
      ...items[0], id: `acfle:status-invente:${index + 1}`, blindCheck: { status },
    }))
    variants.push({ ...items[0], id: 'acfle:status-invente:7', blindCheck: undefined })
    for (const [index, decision] of ['agree', 'correct', 'omit'].entries()) variants.push({ ...items[0], id: `acfle:review-invente:${index + 1}`,
      blindCheck: { status: decision === 'omit' ? 'agree' : 'disagree' },
      review: { decision, reviewedBy: 'Claude', reviewedAt: '2026-11-04T00:00:00Z' } })
    const expected = ['acfle:status-invente:6', 'acfle:review-invente:1', 'acfle:review-invente:2'].map((id) => acfleItemId(id, 0))
    const cache = createAcfleCache(), registry = createUnitExerciseRegistry()
    registry.register('acfle', cache.provider); cache.set('latelier-a1', '0', variants)
    expect(adaptAcfle(variants, context).map((item) => item.id)).toEqual(expected)
    expect(unitExerciseSet('latelier-a1', '0', 'A1', { registry, bank: [] }).filter((i) => i.source === 'acfle').map((i) => i.id)).toEqual(expected)
    expect(exercisePool(emptyRecords(), 'latelier-a1', '0', 'A1', { registry, bank: [] }).filter((i) => i.source === 'acfle').map((i) => i.id)).toEqual(expected)
  })
  it('removes only leading exercise numbers without changing stable IDs or numbers inside sentences', () => {
    const item = { ...items[1], prompt: '1. Il arrive à 5 heures. Elle est {{1}}.\n2) Il est {{2}}.\n10. Elle est {{3}}.', blanks: 3, answers: [['prête'], ['prêt'], ['contente']] }
    const questions = adaptAcfle([item], context)
    expect(questions.map((q) => q.prompt)).toEqual(['Il arrive à 5 heures. Elle est ___.', 'Il est ___.', 'Elle est ___.'])
    expect(questions.map((q) => q.id)).toEqual([1, 2, 3].map((index) => acfleItemId(item.id, index)))
    const unnumbered = { ...item, prompt: item.prompt.replace(/(?:^|\n)\d+[.)]\s*/gu, '\n').trim() }
    expect(adaptAcfle([unnumbered], context).map((q) => q.id)).toEqual(questions.map((q) => q.id))
  })
  it('splits numbered blanks with each sentence context and preserves instruction/origin/source', () => {
    const questions = adaptAcfle(items, context)
    expect(questions).toHaveLength(6)
    expect(questions[1]).toMatchObject({ type: 'cloze', prompt: 'Hugo est sportif. Inès est ___.',
      instruction: 'Complétez les phrases au féminin.', origin: { id: items[1].id, blankIndex: 1 }, sourceRef: items[1].sourceRef })
    expect(questions[2].prompt).toBe('Luc est petit. Léa est ___.')
    expect(questions[5].prompt).toBe('Transformez au pluriel : « Il est prêt. »\n___')
  })
  it('falls back to lines and discards a whole multi-blank segment with a warning', () => {
    const warn = vi.fn(), item = { ...items[1], prompt: '1. Il est {{1}} et {{2}}.\n2) Elle est {{3}}.', answers: [['petit'], ['sportif'], ['prête']], blanks: 3 }
    const questions = adaptAcfle([item], context, warn)
    expect(questions).toHaveLength(1)
    expect(questions[0]).toMatchObject({ answer: 'prête', origin: { id: item.id, blankIndex: 3 } })
    expect(warn).toHaveBeenCalledOnce()
    expect(adaptAcfle([{ ...items[1], prompt: 'Il est {{1}}.\nElle est {{2}}.' }], context).map((q) => q.prompt)).toEqual(['Il est ___.', 'Elle est ___.'])
  })
  it('keeps stable short IDs, accepted choices, deduplicated drag options and unit level', () => {
    const questions = adaptAcfle(items, context)
    for (const question of questions) {
      expect(question.id).toMatch(/^[a-z0-9-]{2,41}$/u)
      expect(question.level).toBe('A1')
    }
    expect(questions[1].siteLevel).toBe('A1')
    expect(questions[3]).toMatchObject({ type: 'choice', options: ['sur', 'derrière'], answer: 'sur' })
    const shuffled = prepareAcfleExercise(questions[0], () => 0)
    expect(shuffled.options).not.toEqual(questions[0].options)
    expect(shuffled.id).toBe(questions[0].id)
    expect(shuffled.answer).toBe('pomme')
    expect(acfleItemId(`${items[0].id}-${'long'.repeat(50)}`, 1).length).toBeLessThanOrEqual(41)
    expect(adaptAcfle([...items].reverse(), context).map((q) => q.id).sort()).toEqual(questions.map((q) => q.id).sort())
  })
  it('feeds the unchanged unit validator and reconstructs previous-unit spaced reviews from cache', () => {
    const cache = createAcfleCache(), registry = createUnitExerciseRegistry()
    registry.register('acfle', cache.provider)
    cache.set('latelier-a1', '0', items)
    const questions = unitExerciseSet('latelier-a1', '0', 'A1', { registry, bank: [] })
    expect(questions.filter((q) => q.source === 'acfle')).toHaveLength(6)
    const records = emptyRecords()
    records.attempts.push({ itemId: questions[0].id, sourceRef: questions[0].sourceRef, unitRef: { kind: 'textbook', id: 'latelier-a1', unit: '0', label: 'Inventé' }, at: '2026-10-28T00:00:00Z', sessionId: 'invented', kind: 'first', answer: 'pomme', ms: 10, correct: true })
    expect(exercisePool(records, 'latelier-a1', '1', 'A1', { registry }).some((q) => q.id === questions[0].id)).toBe(true)
  })
  it('uses 7a punctuation/spacing/apostrophe rules, accepts alternatives, and distinguishes accents', () => {
    const question = adaptAcfle(items, context).at(-1)!
    for (const answer of ['Ils sont prêts', ' ILS  SONT PRÊTS !?… ', 'Ils sont tous prêts.']) expect(grade(question, answer)).toEqual({ correct: true })
    expect(grade(question, 'Ils sont prets.')).toEqual({ correct: false, nearMiss: 'accents' })
    expect(grade(question, 'Ils, sont prêts.')).toEqual({ correct: false })
    expect(grade({ ...question, answer: "C’est l’été." }, "c' est l' été!")).toEqual({ correct: true })
    const original = { ...question, origin: undefined, source: 'grammar', answer: 'Bonjour.' }
    expect(grade(original, 'Bonjour,').correct).toBe(true)
    expect(grade(original, 'Bonjour…').correct).toBe(false)
    expect(grade({ ...question, answer: 'Bonjour.' }, 'Bonjour,').correct).toBe(false)
  })
})

// 12-05: one listened record for a workbook unit stopped 今天, the main line and listening questions.
describe('acfleContexts', () => {
  it('keeps catalogue and recorded main-line units and skips any other textbook unit', () => {
    const ref = (id: string, unit: string) => ({ kind: 'textbook', id, unit })
    const records = {
      mainline: [{ type: 'listened', unitRef: ref('latelier-a1-cahier', '1') }, { type: 'listened', unitRef: ref('latelier-a1', '3') }],
      attempts: [{ sourceRef: ref('book-1234567890abcdef', '2') }, { sourceRef: ref('latelier-b1', 'x') }, { sourceRef: ref('latelier-a2', '0') }],
    } as unknown as Parameters<typeof acfleContexts>[1]
    const books = [{ id: 'latelier-a1', units: [{ unit: '0' }, { unit: '1' }] }] as unknown as Parameters<typeof acfleContexts>[0]
    expect(acfleContexts(books, records)).toEqual([['latelier-a1', '0'], ['latelier-a1', '1'], ['latelier-a1', '3'], ['latelier-a2', '0']])
  })
})
