import { describe, expect, it } from 'vitest'
import { acceptModelIssue, detectSpeakingErrors, isHomophoneOnly, phoneticKey } from './speakingRules.mjs'

const found = (text) => detectSpeakingErrors(text).map(({ ruleId, original, revised }) => [ruleId, original, revised])

describe('spoken French rule detectors', () => {
  it('finds the infinitive errors from the learner’s 2025 oral report', () => {
    expect(found('On peut s’adapte. Pour ne pas perdu leur emploi, ils doivent reste utiles.')).toEqual([
      ['inf-after-verb', 'adapte', 'adapter'],
      ['inf-after-verb', 'perdu', 'perdre'],
      ['inf-after-verb', 'reste', 'rester'],
    ])
    expect(found('Elle ne peut pas remplace un humain, ces métiers vont continuer d’existe.')).toEqual([
      ['inf-after-verb', 'remplace', 'remplacer'],
      ['inf-after-verb', 'existe', 'exister'],
    ])
  })

  it('stays quiet on correct speech and on nouns after prepositions', () => {
    expect(found('Un film de danse, pour la visite, je vais à la gare, il faut que je parte, on va voir, pourtant il reste.')).toEqual([])
    expect(found('Je peux pas venir, on ne peut pas la regarder, il a sorti les poubelles.')).toEqual([])
  })

  it('detects auxiliary, relative pronoun, celui/ceux and elision errors', () => {
    expect(found('J’ai allé au cinéma.')).toEqual([['aux-etre', 'ai allé', 'suis allé']])
    expect(found('C’est la rue laquelle vous prévoyez de transformer.')).toEqual([['relative-pronoun', 'laquelle vous', 'que vous']])
    expect(found('Le projet auquel je pense.')).toEqual([])
    expect(found('celui qui vivent ici')).toEqual([['ceux-celui', 'celui qui vivent', 'ceux qui vivent']])
    expect(found('En tant que habitant, si il pleut')).toEqual([['elision', 'que habitant', 'qu’habitant'], ['elision', 'si il', 's’il']])
  })

  it('marks tense concord as a suggestion, not an error', () => {
    expect(detectSpeakingErrors('J’ai trouvé que c’est beau.')).toMatchObject([{ ruleId: 'tense-concord', kind: 'suggestion', revised: 'c’était' }])
  })
})

describe('homophone guard', () => {
  it('treats spelling-only differences as inaudible', () => {
    expect(isHomophoneOnly('est sorti', 'est sortie')).toBe(true)
    expect(isHomophoneOnly('parlé', 'parler')).toBe(true)
    expect(isHomophoneOnly('a', 'à')).toBe(true)
    expect(isHomophoneOnly('reste', 'rester')).toBe(false)
    expect(phoneticKey('remplace')).not.toBe(phoneticKey('remplacer'))
  })

  it('rejects model issues that are unanchored, inaudible or outside the rule table', () => {
    const segments = ['Elle est sorti à huit heures et elle peut pas remplace son frère.']
    expect(acceptModelIssue({ segmentIndex: 0, original: 'est sorti', revised: 'est sortie', ruleId: 'aux-etre', kind: 'error' }, segments)).toBeUndefined()
    expect(acceptModelIssue({ segmentIndex: 0, original: 'il a mangé', revised: 'il mangeait', ruleId: 'pc-imp', kind: 'error' }, segments)).toBeUndefined()
    expect(acceptModelIssue({ segmentIndex: 0, original: 'remplace', revised: 'remplacer', ruleId: 'inf-after-verb', kind: 'error' }, segments)).toMatchObject({ kind: 'error', ruleId: 'inf-after-verb' })
    expect(acceptModelIssue({ segmentIndex: 0, original: 'son frère', revised: 'sa sœur', ruleId: 'made-up', kind: 'error', noteZh: '换个说法' }, segments)).toMatchObject({ kind: 'suggestion', ruleId: undefined })
  })
})

describe('suspect spots', async () => {
  const { findSuspectSpots } = await import('./speakingRules.mjs')
  it('points at forms Whisper tends to normalise', () => {
    const text = 'Les machines ne peuvent pas remplacer un réalisateur, le cinéma va continuer d’exister. Pour ne pas perdre le public, les salles doivent s’adapter. Je suis allé au cinéma.'
    expect(findSuspectSpots(text).map(({ heard, alternative }) => [heard, alternative])).toEqual([
      ['remplacer', 'remplace'], ['continuer', 'continue'], ['exister', 'existe'], ['perdre', 'perdu'], ['adapter', 'adapte'], ['suis allé', 'ai allé'],
    ])
  })
})
