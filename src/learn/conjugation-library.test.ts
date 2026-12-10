import { describe, expect, it } from 'vitest'
import { analyzeForm, auxiliary, conjugate, hasRegularErSpelling, isKnownVerb, verbSource } from './conjugation.mjs'

describe('conservative regular -er fallback', () => {
  it('generates requested verbs and identifies model versus fallback', () => {
    expect(conjugate('porter', 'présent', 'nous')).toEqual(['portons'])
    expect(conjugate('porter', 'passé composé', 'je')).toEqual(['ai porté'])
    expect(conjugate('traverser', 'futur simple', 'ils')).toEqual(['traverseront'])
    expect(conjugate('regarder', 'imparfait', 'tu')).toEqual(['regardais'])
    expect(verbSource('porter')).toBe('regular-er')
    expect(verbSource('traverser')).toBe('regular-er')
    expect(verbSource('regarder')).toBe('model')
    expect(auxiliary('porter')).toBe('avoir')
    expect(isKnownVerb(' PORTER ')).toBe(true)
  })
  it.each(['lancer', 'nager', 'tutoyer', 'geler', 'racheter', 'haleter', 'célébrer', 'peser', 'bondir', 'tordre', 'constructor'])('does not guess %s', (verb) => {
    expect(verbSource(verb)).toBeNull()
    expect(isKnownVerb(verb)).toBe(false)
  })
  it.each([
    ['fermer', 'ferme', 'regular-er'], ['penser', 'pense', 'model'],
    ['traverser', 'traverse', 'regular-er'], ['verser', 'verse', 'regular-er'],
  ] as const)('allows the unchanged two-consonant stem in %s', (verb, present, source) => {
    expect(hasRegularErSpelling(verb)).toBe(true)
    expect(verbSource(verb)).toBe(source)
    expect(conjugate(verb, 'présent', 'je')).toEqual([present])
    expect(conjugate(verb, 'futur simple', 'nous')).toEqual([`${verb}ons`])
    expect(auxiliary(verb)).toBe('avoir')
  })
  it.each(['acheter', 'lever', 'préférer', 'céder', 'célébrer', 'régler'])('excludes the alternating e/é stem in %s from fallback', (verb) => {
    expect(hasRegularErSpelling(verb)).toBe(false)
    expect(verbSource(verb)).not.toBe('regular-er')
  })
  it('retains built-in models and does not reject a final vowel without a following consonant', () => {
    expect(verbSource('penser')).toBe('model')
    expect(verbSource('lever')).toBe('model')
    expect(conjugate('lever', 'présent', 'je')).toEqual(['lève'])
    expect(isKnownVerb('célébrer')).toBe(false)
    expect(isKnownVerb('céder')).toBe(false)
    expect(verbSource('créer')).toBe('regular-er')
    expect(conjugate('créer', 'présent', 'je')).toEqual(['crée'])
  })
})
describe('form analysis', () => {
  it('keeps ambiguous persons and imperative', () => {
    expect(analyzeForm(' COURS ! ', 'courir')).toEqual([{ tense: 'présent', person: 'je' }, { tense: 'présent', person: 'tu' }, { tense: 'impératif présent', person: 'tu' }])
  })
  it('recognizes infinitives, participles and their agreement', () => {
    expect(analyzeForm('étudié', 'étudier')).toContainEqual({ tense: 'participe passé', person: null, gender: 'm', plural: false })
    expect(analyzeForm('étudiées', 'étudier')).toContainEqual({ tense: 'participe passé', person: null, gender: 'f', plural: true })
    expect(analyzeForm('étudiant', 'étudier')).toContainEqual({ tense: 'participe présent', person: null })
    expect(analyzeForm('étudier', 'étudier')).toContainEqual({ tense: 'infinitif', person: null })
    expect(analyzeForm('prises', 'prendre')).toContainEqual({ tense: 'participe passé', person: null, gender: 'f', plural: true })
    expect(analyzeForm('suis allée', 'aller')).toContainEqual({ tense: 'passé composé', person: 'je', gender: 'f', plural: false })
    expect(analyzeForm('a sorti', 'sortir')).toContainEqual({ tense: 'passé composé', person: 'il' })
    expect(analyzeForm("m'habille", "s'habiller")).toContainEqual({ tense: 'présent', person: 'je' })
    expect(analyzeForm('rien', 'courir')).toEqual([])
    expect(analyzeForm('bondis', 'bondir')).toEqual([])
    expect(analyzeForm('', 'falloir')).toEqual([])
  })
})
