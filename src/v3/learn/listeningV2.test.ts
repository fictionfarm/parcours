import { describe, expect, it } from 'vitest'
import { gradeListeningGap, gradeListeningSentence, gradeListeningAnswer, listeningByLevel, listeningCategoryResults, listeningCategoryProgress } from './listening'
import type { ListeningRecord } from './types'

describe('whole sentence dictation word alignment', () => {
  it('folds superscripts with NFKC on both sides without accepting lost accents', () => {
    expect(gradeListeningGap('XIXᵉ', 'XIXe').correct).toBe(true)
    expect(gradeListeningGap('XIXe', 'XIXᵉ').correct).toBe(true)
    expect(gradeListeningSentence('Au XIXᵉ siècle.', 'au XIXe siècle').correct).toBe(true)
    expect(gradeListeningSentence('Au XIXᵉ siècle.', 'au XIXe siecle').correct).toBe(false)
    expect(gradeListeningGap('élève', 'eleve')).toEqual({ correct: false, nearMiss: true })
  })
  it('uses identical category names for progress and scores, omitting empty categories', () => {
    const questions = [{ kind: 'gap' as const, sentence: 'Un ___.', answer: 'élève', evidence: 'Un élève.', explanationZh: '' },
      { kind: 'sentence' as const, answer: 'Il vient.', evidence: 'Il vient.', cue: '自编', explanationZh: '' }]
    expect(listeningCategoryProgress(questions, 1)).toBe('挖空 1/1 · 整句 0/1')
    expect(listeningCategoryResults(questions, ['élève', 'Il part.'])).toBe('挖空 1/1 · 整句 0/1')
  })
  it.each(['DEMAIN NOUS OUVRIRONS PLUS TÔT', 'Demain, nous ouvrirons plus tôt !', 'Demain nous ouvrirons plus tôt.'])('ignores case and punctuation, preserving composed accents: %s', (value) => {
    expect(gradeListeningSentence('Demain, nous ouvrirons plus tôt.', value).correct).toBe(true)
  })
  it('ignores apostrophe/hyphen punctuation while keeping word boundaries', () => {
    expect(gradeListeningSentence('L’élève a un porte-monnaie.', 'l eleve a un porte monnaie').words.find((w) => w.kind === 'wrong')).toMatchObject({ expected: 'élève', actual: 'eleve' })
    expect(gradeListeningSentence('L’élève a un porte-monnaie.', 'l élève a un porte monnaie').correct).toBe(true)
  })
  it('distinguishes wrong, missing, extra and unchanged words without shifting the rest', () => {
    const result = gradeListeningSentence('Demain nous ouvrirons plus tôt.', 'Vraiment demain ouvrirons plus tot')
    expect(result.correct).toBe(false)
    expect(result.words).toEqual([
      { kind: 'extra', actual: 'Vraiment' }, { kind: 'equal', expected: 'Demain', actual: 'demain' },
      { kind: 'missing', expected: 'nous' }, { kind: 'equal', expected: 'ouvrirons', actual: 'ouvrirons' },
      { kind: 'equal', expected: 'plus', actual: 'plus' }, { kind: 'wrong', expected: 'tôt', actual: 'tot' },
    ])
    expect(result.correctWords).toBe(3)
  })
  it('marks empty input as missing, duplicated words as extra, and accents as wrong', () => {
    expect(gradeListeningSentence('Il vient.', '').words.map((w) => w.kind)).toEqual(['missing', 'missing'])
    expect(gradeListeningSentence('Il vient.', 'Il il vient.').words.filter((w) => w.kind === 'extra')).toHaveLength(1)
    expect(gradeListeningSentence('Elle a été ici.', 'Elle a ete ici.').correct).toBe(false)
    expect(gradeListeningAnswer({ kind: 'sentence', answer: 'Il vient.', evidence: 'Il vient.', cue: '自编', explanationZh: '' }, 'IL VIENT!').correct).toBe(true)
  })
  it('does not include new discrimination/sentence scores in the old gist metric', () => {
    const r = { level: 'B1', at: new Date().toISOString(), total: 9, correct: 5, gaps: 2, gapsCorrect: 1,
      comprehension: { total: 3, correct: 1 }, discrimination: { total: 2, correct: 1 }, sentenceDictation: { total: 2, correct: 2 } } as ListeningRecord
    expect(listeningByLevel([r])[0].gist).toBeCloseTo(1 / 3)
  })
})
