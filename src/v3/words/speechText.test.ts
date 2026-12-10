import { expect, it } from 'vitest'
import { conjugationSpeech, tenseSpeech } from './speechText'
it.each([
  ['parler', 'présent', 'je', 'parle', 'je parle'],
  ['parler', 'présent', 'nous', 'parlons', 'nous parlons'],
  ['aimer', 'présent', 'je', 'aime', "j'aime"],
  ['être', 'imparfait', 'je', 'étais', "j'étais"],
  ['habiter', 'présent', 'je', 'habite', "j'habite"],
  ['haïr', 'présent', 'je', 'hais', 'je hais'],
  ['haïr', 'passé composé', 'je', 'ai haï', "j'ai haï"],
  ["s'habiller", 'présent', 'je', "m'habille", "je m'habille"],
  ['parler', 'impératif présent', 'tu', 'parle', 'parle'],
] as const)('reads %s / %s with its subject (%s)', (verb, tense, person, form, expected) => {
  expect(conjugationSpeech(verb, tense, person, form)).toBe(expected)
})
it('reads the complete tense in person order and preserves compound forms', () => {
  expect(tenseSpeech('parler', 'présent')).toBe('je parle. tu parles. il parle. nous parlons. vous parlez. ils parlent')
  expect(tenseSpeech('parler', 'passé composé')).toContain("j'ai parlé")
  expect(tenseSpeech('parler', 'impératif présent')).toBe('parle. parlons. parlez')
})
