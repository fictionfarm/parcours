// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { chooseDaily, exampleId, exampleState, literatureExample, validateExampleEvent, type ExampleEvent } from './examples.mjs'
import type { SourceRef } from './sourceRef.mjs'

const ref: SourceRef = { kind: 'literature', id: 'test-recital', label: 'Récit', paragraph: 0 }
const id = `ex-${'a'.repeat(64)}`, secondId = `ex-${'b'.repeat(64)}`
const at = '2026-10-24T04:00:00.000Z'
function event(type: ExampleEvent['type'], extra: Partial<ExampleEvent> = {}): ExampleEvent {
  return { type, exampleId: id, itemId: id, sourceRef: ref, at, sessionId: 'test', ...extra }
}
const collect = event('collect', { text: 'Elle attend près du fleuve.', anchor: 'Elle attend près du fleuve.', style: 'highlight' })
describe('example event stream', () => {
  it('selects only 12–30 word source sentences for an empty library, preserving paragraph and honorifics', () => {
    const sentence = 'M. Seguin regarde la montagne et pense aux amis qui sont partis vers la grande ville.'
    const texts = [{ id: 'test', title: 'Test', paragraphs: ['Trop court.', sentence] }]
    const candidate = literatureExample(texts, '2026-10-24')!
    expect(candidate.text).toBe(sentence)
    expect(candidate.sourceRef.paragraph).toBe(1)
    expect(literatureExample(texts, '2026-10-24')).toEqual(candidate)
    expect(literatureExample([{ ...texts[0], paragraphs: ['Trop court.'] }], '2026-10-24')).toBeUndefined()
  })
  it('hashes the source and normalized original, independent of display label', async () => {
    expect(await exampleId(ref, '  Un e\u0301te\u0301\n heureux. ')).toBe(await exampleId({ ...ref, label: 'Renamed' }, 'Un été heureux.'))
    expect(await exampleId(ref, 'Un été heureux.')).not.toBe(await exampleId({ ...ref, paragraph: 1 }, 'Un été heureux.'))
    expect(await exampleId(ref, 'été')).not.toBe(await exampleId(ref, 'ete'))
  })
  it('merges repeat collection, changes style, edits and invalidates stale translations', () => {
    const repeated = { ...collect, style: 'underline' as const, translationZh: '她在河边等待。' }
    let state = exampleState([collect, repeated])
    expect(state.examples).toHaveLength(1)
    expect(state.examples[0]).toMatchObject({ style: 'underline', translationZh: '她在河边等待。' })
    const edited = event('edit', { text: 'Il attend près du fleuve.' })
    state = exampleState([collect, repeated, edited, event('translate', { text: collect.text, translationZh: '过时的翻译' })])
    expect(state.examples[0]).toMatchObject({ exampleId: id, text: edited.text, anchor: collect.anchor })
    expect(state.examples[0].translationZh).toBeUndefined()
    expect(exampleState([collect, edited, event('translate', { text: edited.text, translationZh: '他在河边等待。' })]).examples[0].translationZh).toBe('他在河边等待。')
  })
  it('computes 1, 3, 7, 16, 35 day intervals and resets forgotten or newly favorited examples', () => {
    const events = [collect, event('favorite')]
    expect(exampleState(events).examples[0].dueAt).toBe('2026-10-25T04:00:00.000Z')
    // Repeated favorite requests do not postpone a review.
    expect(exampleState([...events, event('favorite', { at: '2026-10-25T00:00:00Z' })]).examples[0].dueAt).toBe('2026-10-25T04:00:00.000Z')
    for (const days of [3, 7, 16, 35, 35]) {
      events.push(event('review', { result: 'remembered' }))
      expect(exampleState(events).examples[0].dueAt).toBe(new Date(Date.parse(at) + days * 86400000).toISOString())
    }
    events.push(event('review', { result: 'forgot' }))
    expect(exampleState(events).examples[0]).toMatchObject({ reviewStep: 0, dueAt: '2026-10-25T04:00:00.000Z' })
    events.push(event('unfavorite'))
    expect(exampleState(events).examples[0]).toMatchObject({ favorite: false, dueAt: undefined })
    events.push(event('favorite'))
    expect(exampleState(events).examples[0].reviewStep).toBe(0)
  })
  it('removes without allowing a late translation to resurrect it, and recollects once', () => {
    const events = [collect, event('favorite'), event('remove'), event('translate', { translationZh: '迟来的翻译' })]
    expect(exampleState(events).examples).toEqual([])
    expect(exampleState([...events, collect]).examples).toHaveLength(1)
    expect(exampleState([...events, collect]).examples[0].favorite).toBe(false)
  })
  it('fixes the first daily choice and rotates least recommended favorites before other collected examples', () => {
    const second = { ...collect, exampleId: secondId, itemId: secondId, text: 'Il marche près de la mer.' }
    const events = [collect, second, event('favorite', { exampleId: secondId, itemId: secondId })]
    expect(chooseDaily(exampleState(events), '2026-10-24')?.exampleId).toBe(secondId)
    events.push(event('daily', { date: '2026-10-24', exampleId: secondId, itemId: secondId }), event('favorite'))
    expect(chooseDaily(exampleState(events), '2026-10-24')?.exampleId).toBe(secondId)
    expect(chooseDaily(exampleState(events), '2026-10-25')?.exampleId).toBe(id)
    const state = exampleState([...events, event('daily', { date: '2026-10-24' })])
    expect(state.daily['2026-10-24']).toBe(secondId)
    expect(state.examples.find((e) => e.exampleId === id)?.lastDaily).toBeUndefined()
    expect(chooseDaily(exampleState([collect]), '2026-10-24')?.exampleId).toBe(id)
  })
  it('caches an empty-library recommendation without counting it as collection; favoriting promotes it', () => {
    const suggestion = event('daily', { date: '2026-10-24', text: collect.text, anchor: collect.anchor })
    expect(exampleState([suggestion]).examples[0].collected).toBe(false)
    expect(exampleState([suggestion, event('favorite')]).examples[0]).toMatchObject({ favorite: true, collected: true })
  })
  it('replaces only the identified old daily selection, preserving unrelated history', () => {
    const original = event('daily', { date: '2026-10-24', text: collect.text, anchor: collect.anchor })
    const replacement = event('daily', { date: '2026-10-24', exampleId: secondId, itemId: secondId, replaces: id, text: 'Voici une phrase du livre.', anchor: 'Voici une phrase du livre.' })
    expect(exampleState([original, replacement, original]).daily['2026-10-24']).toBe(secondId)
    expect(exampleState([original, { ...replacement, replaces: secondId }]).daily['2026-10-24']).toBe(id)
    expect(exampleState([original, replacement]).examples).toHaveLength(2)
    expect(() => validateExampleEvent({ ...replacement, replaces: 'invalid' })).toThrow('编号')
  })
  it('checks shape and lengths without a content catalog, strips derived fields and ignores malformed lines', () => {
    expect(validateExampleEvent({ ...collect, sourceRef: { ...ref, id: 'future-text' }, xp: 20 })).not.toHaveProperty('xp')
    expect(exampleState([null, {}, collect, event('edit', { text: '' })]).examples).toHaveLength(1)
    for (const invalid of [{ at: 'yesterday' }, { sessionId: '' }, { itemId: 'different' }, { sourceRef: {} }, { text: 'x'.repeat(801) }, { anchor: '' }, { style: 'red' }]) {
      expect(() => validateExampleEvent({ ...collect, ...invalid })).toThrow()
    }
    for (const date of ['2026-99-01', '2026-02-30', '__proto__', '2026-10-240']) expect(() => validateExampleEvent(event('daily', { date }))).toThrow('日期')
  })
})
