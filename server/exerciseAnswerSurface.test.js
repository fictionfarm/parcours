import { describe, expect, it } from 'vitest'
import { decisionPrepositionIssue, needsElisionCheck } from './exerciseAnswerSurface.mjs'

const fill = (prompt, answer, acceptableAnswers = []) => ({ type: 'fill-blank', prompt, answer, acceptableAnswers })

describe('French word boundaries in elision checks', () => {
  it.each(['deuxième étage', 'troisième étage', 'quatrième étage', 'même idée', 'fidèle ami'])('does not split accented words in %s', (phrase) => {
    for (const text of [phrase.normalize('NFC'), phrase.normalize('NFD')]) {
      expect(needsElisionCheck(fill('Voici le ___.', text))).toBe(false)
      expect(needsElisionCheck({ type: 'rewrite', prompt: 'Réécrivez.', answer: `Nous parlons du ${text}.` })).toBe(false)
    }
  })
  it.each([['___ arrive.', 'je'], ['Je ___ aime pas.', 'ne'], ['Voici ___ amie.', 'la']])('still detects a separate unelided word in %s', (prompt, answer) => {
    expect(needsElisionCheck(fill(prompt, answer))).toBe(true)
  })
})

describe('décider construction at the accepted answer boundary', () => {
  it.each([
    ['Ils ___ déménager à Lyon.', 'ont décidé'],
    ['Elles ___ partir avant midi.', 'décidaient'],
    ['Ils ont décidé ___ à Lyon.', 'déménager'],
    ['Ils ont ___ à Lyon.', 'décidé déménager'],
    ['Ils ___ partir.', 'se sont décidés'],
    ['Ils ___ partir.', 'seront décidés'],
    ['Ils ___ consulter le médecin.', 'décideront'],
    ['Ils ___ lire ce livre.', 'décideraient'],
    ['Ils ___ déménager à Lyon.', 'ont décidé'],
  ])('rejects a missing preposition in %s + %s', (prompt, answer) => {
    expect(decisionPrepositionIssue(fill(prompt, answer))).toMatch(/缺少介词/)
  })
  it.each([
    ['Ils ___ de déménager à Lyon.', 'ont décidé'],
    ['Ils ont décidé ___ à Lyon.', 'de déménager'],
    ['Ils ___ à partir.', 'se sont décidés'],
    ['Cette nouvelle les ___ à partir.', 'a décidés'],
    ['Ils ___ à partir.', 'sont décidés'],
    ['Ils ___ hier de partir.', 'ont décidé'],
    ['Ils ___ que le voyage serait reporté.', 'ont décidé'],
    ['Le tribunal ___ une question de droit.', 'a décidé'],
    ['Ils ___ pour cette solution.', 'se sont décidés'],
    ['Ils ___ quand partir.', 'ont décidé'],
    ['Ils ___ de ne pas partir.', 'ont décidé'],
    ['Ils ___ de s’engager.', 'ont décidé'],
    ['Ils ___ le sort de cette affaire.', 'ont décidé'],
  ])('preserves a valid construction or a boundary outside the narrow lexicon: %s', (prompt, answer) => {
    expect(decisionPrepositionIssue(fill(prompt, answer))).toBeUndefined()
  })
  it('checks every accepted variant, but not incorrect distractors', () => {
    expect(decisionPrepositionIssue(fill('Ils ___ déménager.', 'ont décidé de', ['ont décidé']))).toMatch(/缺少介词/)
    expect(decisionPrepositionIssue({ ...fill('Ils ___ déménager.', 'ont décidé de'), type: 'multiple-choice', options: ['ont décidé de', 'ont décidé', 'décident', 'décidaient'] })).toBeUndefined()
  })
  it('does not scan an erroneous source that the rewrite corrects, or an unrelated instruction', () => {
    expect(decisionPrepositionIssue({ type: 'rewrite', prompt: 'Corrigez la préposition : « Ils ont décidé partir. »', answer: 'Ils ont décidé de partir.', acceptableAnswers: [] })).toBeUndefined()
    expect(decisionPrepositionIssue(fill('Exemple à corriger ailleurs : ils ont décidé partir. Complétez : Léa ___ son livre.', 'lit'))).toBeUndefined()
    expect(decisionPrepositionIssue({ type: 'rewrite', prompt: 'Mettez au passé composé : « Ils décident de partir. »', answer: 'Ils ont décidé partir.', acceptableAnswers: [] })).toMatch(/缺少介词/)
  })
})
