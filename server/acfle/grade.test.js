// @vitest-environment node
import { expect, it } from 'vitest'
import { gradeAcfle, normalizeAnswer, prepareAcfle } from './grade.mjs'

const item = { kind: 'blank', blanks: 3, answers: [["à l'école", 'au collège'], ['été'], ['bleu']] }
it('accepts case, apostrophe, redundant whitespace, Unicode accents and alternative answers', () => {
  expect(gradeAcfle(item, [" À   L’ ÉCOLE ", 'e\u0301té', ' BLEU ']).correct).toBe(true)
  expect(gradeAcfle(item, ['au collège', 'été', 'bleu']).correct).toBe(true)
  expect(normalizeAnswer('Lʼ\u00a0école')).toBe("l'école")
})

it('marks accents separately as wrong, with one result per blank and partial score', () => {
  const result = gradeAcfle(item, ['a l’école', 'été', 'rouge'])
  expect(result).toMatchObject({ correct: false, score: 1, maxScore: 3, accentErrors: [0] })
  expect(result.details.map((d) => d.status)).toEqual(['accent', 'correct', 'incorrect'])
  expect(result.details[0].label).toBe('重音')
})

it('ignores only sentence-final punctuation, and does not insert missing letters or accept an unanswered blank', () => {
  expect(gradeAcfle({ kind: 'blank', blanks: 1, answers: [['très bien']] }, 'trèsbien').correct).toBe(false)
  expect(gradeAcfle(item, []).details.every((d) => d.status === 'unanswered')).toBe(true)
  const sentence = { kind: 'blank', blanks: 1, answers: [['Je ne lis pas le journal']] }
  expect(gradeAcfle(sentence, 'Je ne lis pas le journal.').correct).toBe(true)
  expect(gradeAcfle(sentence, 'Je ne lis pas, le journal').correct).toBe(false)
  expect(gradeAcfle({ kind: 'blank', blanks: 1, answers: [['été']] }, '.').correct).toBe(false)
  expect(() => gradeAcfle(item, ['a', 'b', 'c', 'd'])).toThrow('空位')
})

it('grades drag blanks in order and does not mutate inputs', () => {
  const drag = { kind: 'drag', blanks: 2, answers: [['ici'], ['là']], choices: ['ici', 'là'] }, response = ['là', 'ici']
  const original = structuredClone(drag)
  expect(gradeAcfle(drag, response).score).toBe(0)
  expect(drag).toEqual(original)
  expect(response).toEqual(['là', 'ici'])
})

it('shuffles choices at presentation time and keeps text and current-index scoring correct', () => {
  const original = { kind: 'choice', choices: ['bleu', 'bleue', 'bleus'], answers: [['bleu']], correctChoiceIndex: 0 }
  const presented = prepareAcfle(original, () => 0)
  expect(presented.choices).toEqual(['bleue', 'bleus', 'bleu'])
  expect(presented.correctChoiceIndex).toBe(2)
  expect(gradeAcfle(presented, 2).correct).toBe(true)
  expect(gradeAcfle(presented, 'bleu').correct).toBe(true)
  expect(gradeAcfle(presented, 0).correct).toBe(false)
  expect(gradeAcfle(presented, 9).correct).toBe(false)
  expect(original.choices[0]).toBe('bleu')
})

it('rejects malformed answers and invalid randomness instead of silently scoring', () => {
  expect(() => gradeAcfle({ kind: 'blank', answers: [[]] }, 'a')).toThrow('结构')
  expect(() => gradeAcfle({ kind: 'blank', blanks: 2, answers: [['a']] }, 'a')).toThrow('数量')
  expect(() => prepareAcfle({ kind: 'drag', choices: ['a', 'b'] }, () => 1)).toThrow('随机数')
})
