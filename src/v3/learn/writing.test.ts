import { describe, expect, it } from 'vitest'
import { afterBlank, CONNECTEURS, connecteursForLevel, correctedSentence, mainlineItemLabel, nextSujet, pieceTitle, recommendedConnecteurs, repeatedCorrection, reviewDue, SUJETS, unitWritingChunks, WRITING_WORDS, writingReviewItems } from './writing'
import beginnerConnecteurs from '../../../content/writing/connecteurs-a1a2.json'
import { grade } from './answers'
import { wordCount } from './fluency'
import { correctionRanges } from '../../../server/writingText.mjs'
import { itemStates, planSession, type SessionSource } from './schedule'
import { BANK, POINTS } from './bank'
import type { Attempt, WritingCorrection, WritingRecord } from './types'

const correction: WritingCorrection = { original: 'je pense', corrected: 'je pensais', type: 'conjugaison', explanationZh: '这里说的是过去的想法。' }
const piece = (changes: Partial<WritingRecord> = {}): WritingRecord => ({
  at: '2026-10-23T10:00:00', kind: 'piece', mode: 'daily', sujetId: 'w-01', text: 'Hier, je pense au cinéma. Maintenant, je lis.', words: 9, seconds: 50,
  corrections: [{ ...correction, accepted: true }], structure: { problematique: false, arguments: 1, exemples: true, connecteurs: [], conclusion: false, adviceZh: '保留例子。' },
  provider: 'deepseek', sessionId: 'w-test', ...changes,
})

describe('writing rotation and word targets', () => {
  it('alternates genres and levels, visits all 30 subjects once, then stops', () => {
    const records: WritingRecord[] = []
    for (let turn = 0; turn < 30; turn++) {
      const next = nextSujet(records)!
      expect(next.genre).toBe(['essai', 'lettre', 'critique'][turn % 3])
      expect(next.level).toBe(turn % 2 ? 'B2' : 'B1')
      expect(records.some((record) => record.sujetId === next.id)).toBe(false)
      records.push(piece({ sujetId: next.id, at: new Date(2026, 9, 1 + turn).toISOString() }))
    }
    expect(nextSujet(records)).toBeUndefined()
    expect(new Set(records.map((record) => record.sujetId)).size).toBe(SUJETS.length)
  })
  it('skips exam subjects without breaking the next daily genre/level', () => {
    expect(nextSujet([piece(), piece({ mode: 'exam', sujetId: 'w-16', at: '2026-10-24' })])?.id).toBe('w-17')
    expect(nextSujet([piece({ mode: 'exam', sujetId: 'w-01' })])?.id).toBe('w-02')
    expect(nextSujet([piece(), ...SUJETS.filter((sujet) => sujet.genre === 'lettre' && sujet.level === 'B2').map((sujet) => piece({ mode: 'exam', sujetId: sujet.id }))])?.id).toBe('w-11')
  })
  it('rotates one connector from each of the three groups and wraps', () => {
    const groups = ['opinion', 'ajouter', 'illustrer'].map((key) => CONNECTEURS.find((group) => group.key === key)!)
    for (let turn = 0; turn < 11; turn++) expect(recommendedConnecteurs(turn)).toEqual(groups.map((group) => group.items[turn % group.items.length]))
  })
  it('limits both beginner connector panels by subject level and rotates each required group', () => {
    for (const level of ['A1', 'A2'] as const) {
      const groups = beginnerConnecteurs.groups.map((group) => ({ ...group, items: group.items.filter((item) => level === 'A2' || item.level === 'A1') })).filter((group) => group.items.length)
      expect(connecteursForLevel(level)).toEqual(groups)
      for (let turn = 0; turn < 12; turn++) {
        const expected = ['relier', 'ordonner', 'opinion'].map((key) => {
          const group = groups.find((group) => group.key === key)!
          return group.items[turn % group.items.length]
        })
        expect(recommendedConnecteurs(turn, level)).toEqual(expected)
      }
    }
    expect(recommendedConnecteurs(2, 'A2').map((item) => item.fr)).toContain('Je pense que')
    for (const level of ['B1', 'B2'] as const) {
      expect(connecteursForLevel(level)).toBe(CONNECTEURS)
      expect(recommendedConnecteurs(3, level)).toEqual(recommendedConnecteurs(3))
    }
  })
  it('uses the step 3 count including elisions and hyphens, and the three daily targets', () => {
    expect(wordCount("L’école d’aujourd’hui, c'est-à-dire un lieu d’échange — 2026 !")).toBe(6)
    expect(wordCount('  \n 123 !')).toBe(0)
    expect(WRITING_WORDS).toEqual({ A1: 40, A2: 80, B1: 160, B2: 250 })
  })
})

describe('accepted mistakes and review sentences', () => {
  it.each([
    ["Il aime ___ hiver.", "l'", "Il aime l'hiver."],
    ['Je pense ___ il arrive.', "qu'", "Je pense qu'il arrive."],
    ['Je pense ___\u00a0 il arrive.', 'qu’', 'Je pense qu’il arrive.'],
    ['Il est  ___  à Paris.', 'arrivé', 'Il est  arrivé  à Paris.'],
  ])('joins elision only in the displayed sentence: %s', (prompt, answer, expected) => {
    const item = { ...BANK[0], type: 'cloze' as const, prompt, answer }
    expect(correctedSentence(item)).toBe(expected)
    expect(prompt.split('___')[0] + answer + afterBlank(prompt.split('___')[1], answer)).toBe(expected)
    expect(item.prompt).toBe(prompt)
  })
  it('compares normalized originals or matching corrected text and type, accepted only', () => {
    const record = piece({ corrections: [{ ...correction, original: "qu’il\u00a0 pense", corrected: 'qu’il pense', accepted: true }] })
    expect(repeatedCorrection({ ...correction, original: "qu'il  pense" }, [record])).toBe(true)
    expect(repeatedCorrection({ ...correction, original: 'autre', corrected: 'quʼil pense' }, [record])).toBe(true)
    expect(repeatedCorrection({ ...correction, original: 'autre', corrected: 'qu’il pense', type: 'accord' }, [record])).toBe(false)
    expect(repeatedCorrection(correction, [piece({ corrections: [{ ...correction, accepted: false }] })])).toBe(false)
    expect(repeatedCorrection({ ...correction, original: 'Je pense', corrected: 'je penserais' }, [piece()])).toBe(false)
  })
  it('makes stable 12-digit IDs, extracts the exact sentence and marks the occurrence', () => {
    const [item] = writingReviewItems([piece()])
    expect(item.id).toMatch(/^wc-[a-f0-9]{12}$/)
    expect(writingReviewItems([piece(), piece()])).toEqual([item])
    expect(item.prompt).toBe('Hier, je pense au cinéma. ')
    expect(item.prompt.slice(item.correction!.start, item.correction!.end)).toBe('je pense')
    expect(item.source).toBe('你写过的句子')
    expect(correctedSentence(item)).toBe('Hier, je pensais au cinéma. ')
    expect(grade(item, 'JE PENSAIS')).toEqual({ correct: true })
    expect(grade({ ...item, answer: 'étais' }, 'etais')).toEqual({ correct: false, nearMiss: 'accents' })
    expect(grade(item, 'je pense')).toEqual({ correct: false })
  })
  it('assigns repeated excerpts to separate sentences and leaves rejected edits out', () => {
    const record = piece({ text: 'Je pense cela. Puis je pense autre chose. Enfin je pense encore.', corrections: [
      { ...correction, original: 'Je pense', accepted: true }, { ...correction, accepted: false }, { ...correction, accepted: true },
    ] })
    const items = writingReviewItems([record])
    expect(items.map((item) => item.prompt)).toEqual(['Je pense cela. ', 'Enfin je pense encore.'])
    expect(new Set(items.map((item) => item.id)).size).toBe(2)
    const text = "🎭 qu’il\u00a0\u202fpense. qu’il pense."
    expect(correctionRanges(text, [{ original: "qu'il pense" }, { original: "qu'il pense" }]).map(({ start, end }) => text.slice(start, end))).toEqual(['qu’il\u00a0\u202fpense', 'qu’il pense'])
  })
  it.each<SessionSource>([{ kind: 'today' }, { kind: 'point', point: BANK[0].point }, { kind: 'mistakes' }])('adds at most 3 eligible reviews ahead of grammar in $kind', (source) => {
    const reviews = writingReviewItems(Array.from({ length: 6 }, (_, index) => piece({ sessionId: `w-${index}` })))
    const attempts: Attempt[] = reviews.slice(0, 2).map((item, index) => ({ itemId: item.id, answer: '', correct: index === 0, at: '2026-10-23T10:30:00', ms: 100, sessionId: 's', kind: 'first' }))
    if (source.kind === 'mistakes') for (const item of reviews.slice(2)) attempts.push({ ...attempts[1], itemId: item.id })
    const states = itemStates(attempts)
    expect(reviewDue(reviews[0], states, '2026-10-23')).toBe(false)
    const plan = planSession({ bank: BANK, points: POINTS, writingItems: reviews, states, flagged: new Set([reviews[2].id]), today: '2026-10-23', size: 5, source })
    expect(plan.items.filter((item) => item.type === 'correction')).toHaveLength(3)
    expect(plan.items.slice(0, 3).map((item) => item.id)).toEqual([reviews[1].id, reviews[3].id, reviews[4].id])
    expect(plan.due).toBe(3)
    expect(plan.items.length).toBe(source.kind === 'mistakes' ? 3 : 5)
  })
  it('does not introduce reviews before creation day or before the next interval', () => {
    const [item] = writingReviewItems([piece()])
    const base = { bank: BANK, points: POINTS, writingItems: [item], flagged: new Set<string>(), size: 5, source: { kind: 'today' } as const }
    expect(planSession({ ...base, states: new Map(), today: '2026-10-22' }).items).not.toContain(item)
    const first: Attempt = { itemId: item.id, answer: item.answer, correct: true, at: '2026-10-23T10:00:00', ms: 100, kind: 'first', sessionId: 's' }
    expect(itemStates([first]).get(item.id)?.dueOn).toBe('2026-10-24')
    expect(itemStates([first, { ...first, at: '2026-10-24T10:00:00', sessionId: 's2' }]).get(item.id)?.dueOn).toBe('2026-10-27')
  })
})

describe('readable titles for saved pieces', () => {
  it('never shows an internal mainline id', () => {
    const ref = { kind: 'textbook' as const, id: 'latelier-a1', unit: '0', label: "L'atelier A1" }
    expect(pieceTitle({ sujetId: 'mainline-latelier-a1-0-write', sourceRef: ref })).toBe("L'atelier A1 · U0 · 写作")
    expect(pieceTitle({ sujetId: 'mainline-latelier-a1-0-write' })).toBe("L'atelier A1 · U0 · 写作")
    expect(pieceTitle({ sujetId: 'mainline-latelier-b2-12-write' })).toBe("L'atelier B2 · U12 · 写作")
    expect(pieceTitle({ sujetId: SUJETS[0].id })).toBe(SUJETS[0].titleFr)
    expect(pieceTitle({ sujetId: 'retired-subject' })).toBe('习作')
    expect(mainlineItemLabel('mainline-latelier-a2-3-speak')).toBe("L'atelier A2 · U3 · 口语")
    expect(mainlineItemLabel('w-01')).toBeUndefined()
  })
})
describe('mainline writing suggestions', () => {
  const chunk = (id: string, unit = '0') => ({ id, fr: id, zh: id, level: 'A1' as const, source: { kind: 'textbook' as const, bookId: 'latelier-a1', unit } })
  it('uses three of this unit’s chunks, rotating by piece, and none from other units or connectors', () => {
    const chunks = [chunk('a'), chunk('b'), chunk('c'), chunk('d'), chunk('x', '1'), { ...chunk('mais'), source: { kind: 'connecteur' as const, group: 'relier' } }]
    expect(unitWritingChunks(chunks, 'latelier-a1', '0', 0).map((c) => c.fr)).toEqual(['a', 'b', 'c'])
    expect(unitWritingChunks(chunks, 'latelier-a1', '0', 1).map((c) => c.fr)).toEqual(['d', 'a', 'b'])
    expect(unitWritingChunks(chunks, 'latelier-a1', '2', 0)).toEqual([])
  })
})
