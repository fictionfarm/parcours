import { describe, expect, it } from 'vitest'
import { buildDotted, dottedIn } from './dotted'

const index = buildDotted([
  { key: 'regarder', lemma: 'regarder', verb: true },
  { key: 'lumiere', lemma: 'la lumière' },
  { key: 'pres', lemma: 'près de' },
  { key: 'plan', lemma: 'plan-séquence' },
  { key: 'auvent', lemma: 'l’auvent' },
  { key: 'de', lemma: 'de' },
  { key: 'installer', lemma: 's’installer', verb: true, forms: ['installés'] },
  { key: 'cheval', lemma: 'cheval' },
])
const words = (text: string) => dottedIn(text, index).map((match) => [text.slice(match.start, match.end), match.key])

describe('dotted words', () => {
  it('finds kept words in the forms a text writes them in', () => {
    expect(words('Ce soir, la lumière baisse vite. Camille regarde les affiches sous l’auvent, juste près de la librairie.'))
      .toEqual([['lumière', 'lumiere'], ['regarde', 'regarder'], ['auvent', 'auvent'], ['près de', 'pres']])
  })
  it('matches conjugated, agreed and plural forms', () => {
    expect(words('Nous nous sommes installés ; ils regardaient les chevaux.')).toEqual([['installés', 'installer'], ['regardaient', 'regarder'], ['chevaux', 'cheval']])
    expect(words('Regarde-t-il le plan-séquence ?')).toEqual([['Regarde', 'regarder'], ['plan-séquence', 'plan']])
  })
  it('marks only the first place a word appears in a paragraph', () => {
    expect(words('La lumière, encore la lumière.')).toEqual([['lumière', 'lumiere']])
  })
  it('never dots a function word on its own', () => {
    expect(words('Il parle de tout.')).toEqual([])
  })
  it('does not join a phrase across punctuation', () => {
    expect(words('Tout près, de la rue.')).toEqual([])
  })
  it('reads a paragraph whose accents are decomposed (NFD), and reports offsets in the text as written', () => {
    const text = 'Ce soir, la lumière baisse ; Camille regarde la scène.'.normalize('NFD')
    expect(text.length).toBeGreaterThan(text.normalize('NFC').length)
    expect(words(text)).toEqual([['lumière'.normalize('NFD'), 'lumiere'], ['regarde', 'regarder']])
  })
  it('finds a word kept with an elided word in front where the text has none, or another', () => {
    const elided = buildDotted([{ key: 'aborder', lemma: 'd’aborder', verb: true }, { key: 'homme', lemma: 'homme', forms: ["l'homme"] }])
    const found = (text: string) => dottedIn(text, elided).map((match) => text.slice(match.start, match.end))
    expect(found('Il faut aborder la question avec un homme.')).toEqual(['aborder', 'homme'])
    expect(found('Avant d’aborder, l’homme hésite.')).toEqual(['aborder', 'homme'])
  })
  it('is empty without kept words', () => {
    expect(dottedIn('Camille regarde.', buildDotted([]))).toEqual([])
  })
})
