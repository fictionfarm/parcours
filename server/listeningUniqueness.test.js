// All text here is authored for these cases; no textbook excerpts.
import { describe, expect, it } from 'vitest'
import { cleanListeningQuestions, selectListeningQuestions, requireEnough } from './listeningQuestions.mjs'

const policy = { gist: 0, minGist: 0, gaps: 5, minGaps: 0 }
const clean = (text, sentence = 'Il est ___.', answer = 'italien') => selectListeningQuestions({ gist: [],
  gaps: [{ sentence, answer, explanationZh: '自编词义。' }] }, text, policy).gaps

describe('dictation position uniqueness', () => {
  it('keeps a unique exact and wildcard match unchanged', () => {
    expect(clean('Voici Malo. Il est italien. Il arrive demain.')[0].sentence).toBe('Il est ___.')
  })
  it('finds ambiguity between two identically restored sentences and adds the previous sentence', () => {
    const text = 'Voici Malo. Il est italien. Voici Nino. Il est italien.'
    const [gap] = clean(text)
    expect(gap.sentence).toBe('Voici Malo. Il est ___.')
    expect(gap.evidence).toBe(gap.sentence.replace('___', gap.answer))
    expect(text).toContain(gap.evidence)
  })
  it('detects wildcard ambiguity even when the answer-restored sentence occurs only once', () => {
    const [gap] = clean('Voici Malo. Il est italien. Voici Nino. Il est belge.')
    expect(gap.sentence).toBe('Voici Malo. Il est ___.')
  })
  it('does not use different final punctuation (including none) to disambiguate a gap', () => {
    const text = 'Voici Malo. Il est italien! Voici Nino. Il est belge. Voici Anna. Il est grec'
    const [gap] = clean(text, 'Il est ___!')
    expect(gap.sentence).toBe('Voici Malo. Il est ___!')
    expect(gap.evidence).toBe('Voici Malo. Il est italien!')
  })
  it('ignores case, internal punctuation, newlines and extra spaces while preserving the original output', () => {
    const text = 'Voici Malo. IL, est\n  italien! Voici Nino. Il est belge.'
    const [gap] = clean(text, 'IL, est\n  ___!')
    expect(gap.sentence).toBe('Voici Malo. IL, est\n  ___!')
    expect(gap.evidence).toBe('Voici Malo. IL, est\n  italien!')
  })
  it('drops a gap when only punctuation distinguishes both adjacent contexts', () => {
    expect(clean('Avant! Il est italien! Après! Avant. Il est belge. Après.', 'Il est ___!')).toEqual([])
  })
  it('counts overlapping word sequences, and never uses a substring or two words as the wildcard', () => {
    expect(clean('Allez allez allez.', 'Allez ___', 'allez')).toEqual([])
    expect(clean('Il est italien. Il est très heureux. Profil est belge.')[0].sentence).toBe('Il est ___. Il est très heureux.')
    expect(clean('Il est italien. Profil est belge.')[0].sentence).toBe('Il est ___.')
    expect(clean('Il reste italien ici. Il reste très heureux ici.', 'Il reste ___ ici.')[0].sentence).toBe('Il reste ___ ici.')
  })
  it('tries the next sentence when the previous context still matches twice', () => {
    const [gap] = clean('Il est italien. Malo arrive. Il est belge. Nino repart.')
    expect(gap.sentence).toBe('Il est ___. Malo arrive.')
  })
  it.each(['italien', 'belge'])('drops the gap when neither adjacent sentence resolves ambiguity (%s)', (other) => {
    expect(clean(`Le train arrive. Il est italien. Le train repart. Le train arrive. Il est ${other}. Le train repart.`)).toEqual([])
  })
  it('preserves exact original whitespace and apostrophes in the added context', () => {
    const text = 'C’est Malo.\n  Il\u202fest italien. C’est Nino. Il est belge.'
    const [gap] = clean(text)
    expect(gap.sentence).toBe('C’est Malo.\n  Il\u202fest ___.')
    expect(gap.evidence).toBe(text.slice(0, text.indexOf(' C’est Nino')))
  })
  it('treats regex punctuation literally and detects apostrophe, hyphen and numeric alternatives', () => {
    for (const [answer, other] of [['aujourd’hui', 'demain'], ['porte-monnaie', 'livre'], ['12', '14']]) {
      expect(clean(`Annonce. Mot (${answer}). Fin. Annonce. Mot (${other}). Fin.`, 'Mot (___).', answer)).toEqual([])
    }
  })
  it('enforces the minimum after ambiguous candidates are discarded', () => {
    expect(() => requireEnough(cleanListeningQuestions({ gist: [], gaps: [{ sentence: 'Il est ___.', answer: 'italien', explanationZh: '自编' }] },
      'Avant. Il est italien. Après. Avant. Il est belge. Après.', policy), { ...policy, minGaps: 1 })).toThrow('听写 0/1')
  })
  it('revalidates already-contextualized gaps without dropping a neighbour that shares the added context', () => {
    const text = 'Voici Malo. Il est italien. Voici Nino. Il est belge.'
    const raw = { gist: [], gaps: [
      { sentence: 'Voici ___.', answer: 'Malo', explanationZh: '自编' },
      { sentence: 'Il est ___.', answer: 'italien', explanationZh: '自编' },
    ] }
    const first = selectListeningQuestions(raw, text, policy)
    expect(first.gaps).toHaveLength(2)
    expect(selectListeningQuestions(first, text, policy)).toEqual(first)
  })
  it('still deduplicates different blanks using the same original quotation', () => {
    const text = 'Malo apporte un livre bleu.'
    const gaps = ['livre', 'bleu'].map((answer) => ({ sentence: text.replace(answer, '___'), answer, explanationZh: '自编' }))
    expect(cleanListeningQuestions({ gist: [], gaps }, text, policy).gaps).toHaveLength(1)
  })
})
