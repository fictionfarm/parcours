// @vitest-environment node
// Batch 3c (12-04): two gaps in one sentence on short textbook tracks, a partial textbook pass, and sentence slots.
// Authored French only; no model is called.
import { describe, expect, it, vi } from 'vitest'
import { cleanListeningQuestions, draftingMaterial, filterListeningCandidates, levelPrompt, listeningPolicy, listeningSchema, requireEnough, selectListeningQuestions, slotListeningPolicy } from './listeningQuestions.mjs'
import { cleanSentenceDictations, numberedSentences } from './listeningEvidence.mjs'
import { frequencyWord } from './listeningMaterials.mjs'
import { listeningWords } from './listeningRules.mjs'

const tokens = (text, unchecked = []) => listeningWords(text).map((m) => ({ start: m.index, end: m.index + m[0].length, accuracy: unchecked.includes(m[0]) ? 'ocr' : 'ocr-verified' }))
const textbookPolicy = (text, frequent, level = 'A1', unchecked = []) => slotListeningPolicy(listeningPolicy(level, true,
  { transcript: { text, accuracy: 'ocr-verified', gradingEligible: true, tokens: tokens(text, unchecked) }, frequentWords: new Set(frequent.map(frequencyWord)) }, text), text)
const gapAt = (text, sentenceId, word) => { const s = numberedSentences(text)[sentenceId - 1]
  return { sentenceId, wordIndex: s.words.findIndex((w) => w.text === word), word, explanationZh: '自编' } }
const shows = (text, word) => new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, 'iu').test(text)

// Six sentences, A1 style.
const short = 'Le matin, Lucie prend son café dans la cuisine. Son frère lit un journal sur le canapé. Ensuite, Lucie ouvre la fenêtre de la chambre. '
  + 'Le chat dort sur le tapis. À midi, ils mangent une soupe chaude. Le soir, son frère dort sur le canapé.'
const shortFrequent = ['café', 'cuisine', 'frère', 'lit', 'la', 'fenêtre', 'chambre', 'tapis', 'midi', 'soupe', 'chaude', 'soir', 'canapé']

describe('two gaps in one sentence on a short textbook track', () => {
  const policy = textbookPolicy(short, shortFrequent)
  it('is enabled when the slots cover fewer sentences than the gap candidates, and caps candidates and schema', () => {
    const sentences = new Set(policy.gapSlots.map((s) => s.sentenceId)).size
    expect(sentences).toBe(6)
    expect(policy).toMatchObject({ twoGapsPerSentence: true, slotCounts: { gapSentences: 6, twoGapsPerSentence: true, gapSlots: policy.gapSlots.length } })
    expect(policy.gapCandidates).toBe(Math.min(10, sentences * 2, policy.gapSlots.length))
    const gaps = listeningSchema(policy).properties.gaps
    expect(gaps.minItems).toBeLessThanOrEqual(policy.gapCandidates)
    expect(gaps.minItems).toBeLessThanOrEqual(policy.gapSlots.length)
    expect(gaps.maxItems).toBe(policy.gapCandidates)
    expect(levelPrompt(policy)).toContain('句子不够时同一句可挖两个不相邻的词')
    expect(draftingMaterial({}, 'A1', short, policy).gapSlots).toEqual(policy.gapSlots)
  })
  it('keeps a second gap two words away, cuts both contexts between the blanks, and rejects close, same-word and non-unique pairs', () => {
    const rejected = {}
    const raw = { gaps: [gapAt(short, 1, 'café'), gapAt(short, 1, 'cuisine'), // 3 apart
      gapAt(short, 2, 'frère'), gapAt(short, 2, 'lit'), // neighbours
      gapAt(short, 3, 'la'), { ...gapAt(short, 3, 'la'), wordIndex: 6 }, // « la » twice
      gapAt(short, 6, 'frère'), gapAt(short, 6, 'canapé'), // « dort sur le ___ » also fits « tapis »
      gapAt(short, 5, 'midi'), gapAt(short, 5, 'soupe'), gapAt(short, 5, 'chaude')] } // a third gap
    const { gaps } = cleanListeningQuestions(raw, short, policy, rejected)
    expect(rejected.gaps).toEqual({ pairTooClose: 1, sameWord: 1, pairNotUnique: 1, duplicate: 1 })
    const [cafe, cuisine] = gaps
    expect(cafe).toMatchObject({ answer: 'café', sentence: 'Le matin, Lucie prend son ___ dans la', evidence: 'Le matin, Lucie prend son café dans la' })
    expect(cuisine).toMatchObject({ answer: 'cuisine', sentence: 'dans la ___.' })
    const midi = gaps.find((g) => g.answer === 'midi'), soupe = gaps.find((g) => g.answer === 'soupe')
    expect(midi.sentence).toBe('À ___, ils mangent une')
    expect(soupe.sentence).toBe('ils mangent une ___ chaude.')
    for (const [a, b] of [[cafe, cuisine], [midi, soupe]]) {
      expect(shows(a.sentence, b.answer)).toBe(false)
      expect(shows(b.sentence, a.answer)).toBe(false)
    }
    // A sentence without a partner keeps its whole context.
    expect(gaps.find((g) => g.answer === 'frère').sentence).toBe('Son ___ lit un journal sur le canapé.')
    // Reading the kept group back (cache, selection) gives the same contexts.
    expect(cleanListeningQuestions({ gaps }, short, policy).gaps).toEqual(gaps)
  })
  it('shows the blind guesser exactly the cut contexts a learner sees', async () => {
    const { gaps } = cleanListeningQuestions({ gaps: [gapAt(short, 1, 'café'), gapAt(short, 1, 'cuisine')] }, short, policy)
    const guessProvider = { complete: vi.fn(async (body) => ({ choices: [{ message: { content: JSON.stringify({ gist: [], discrimination: [], gaps: JSON.parse(body.messages[1].content).gaps.map(() => 'inconnu') }) } }] })) }
    const result = await filterListeningCandidates({ gist: [], gaps, discrimination: [], sentences: [] }, 'Livre inventé', { policy: { ...policy, minGist: 0, minGaps: 1, minDiscrimination: 0, minSentences: 0 }, transcript: short, guessProvider })
    const sent = guessProvider.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content)).flatMap((p) => p.gaps)
    expect(sent).toEqual(gaps.map(({ sentence }) => ({ sentence })))
    expect(result.questions.filter((q) => q.kind === 'gap').map((q) => q.sentence)).toEqual(gaps.map((g) => g.sentence))
  })
})

describe('one gap per sentence when sentences suffice', () => {
  const names = ['Lucie', 'Marc', 'Anna', 'Paul', 'Jade', 'Hugo', 'Léa', 'Tom', 'Nina', 'Max']
  const objects = ['livre', 'chapeau', 'vélo', 'gâteau', 'carton', 'panier', 'tableau', 'manteau', 'ballon', 'bureau']
  const long = names.map((name, i) => `${name} regarde souvent le ${objects[i]} dans la maison.`).join(' ')
  it('does not pair gaps on a track with as many slot sentences as candidates', () => {
    const policy = textbookPolicy(long, [...objects, 'regarde'])
    expect(policy).toMatchObject({ twoGapsPerSentence: false, gapCandidates: 10 })
    expect(levelPrompt(policy)).not.toContain('同一句可挖两个')
    const rejected = {}
    const { gaps } = cleanListeningQuestions({ gaps: [gapAt(long, 1, 'regarde'), gapAt(long, 1, 'livre'), gapAt(long, 2, 'chapeau')] }, long, policy, rejected)
    expect(gaps.map((g) => g.answer)).toEqual(['regarde', 'chapeau'])
    expect(rejected.gaps).toEqual({ duplicate: 1 })
  })
  it('never pairs RFI gaps', () => {
    const policy = slotListeningPolicy(listeningPolicy('B1', true, undefined, long), long)
    expect(policy.gapSlots).toBeUndefined()
    expect(policy.twoGapsPerSentence).toBeUndefined()
    const { gaps } = cleanListeningQuestions({ gaps: [gapAt(long, 1, 'regarde'), gapAt(long, 1, 'livre')] }, long, policy)
    expect(gaps).toHaveLength(1)
  })
})

describe('a textbook track may pass with fewer gaps', () => {
  const groups = (gaps, extra = {}) => ({ gist: [{}], discrimination: [], gaps: Array.from({ length: gaps }, () => ({})), sentences: [], ...extra })
  const textbook = { textbook: true, minGist: 1, minGaps: 3, minDiscrimination: 0, minSentences: 0 }
  it('warns instead of failing when only the gaps are short', () => {
    expect(requireEnough(groups(2), textbook)).toEqual(['这条音轨能出的挖空题较少（挖空 2/3）。'])
    expect(requireEnough(groups(3), textbook)).toEqual([])
  })
  it('still fails with no gap, with another kind short, and for RFI', () => {
    expect(() => requireEnough(groups(0), textbook)).toThrow('挖空听写 0/3')
    expect(() => requireEnough(groups(2, { gist: [] }), textbook)).toThrow('这次没出成')
    expect(() => requireEnough(groups(2), { ...textbook, minDiscrimination: 2 })).toThrow('听辨 0/2')
    expect(() => requireEnough(groups(2), { ...textbook, textbook: false })).toThrow('挖空听写 2/3')
  })
})

describe('sentence slots', () => {
  // Nine sentences: one heading without final punctuation, one of 14 words, one with an unchecked word.
  const text = 'Une journée au marché\nLe samedi, Hugo achète des pommes. Sa sœur choisit du pain frais. '
    + 'Ensuite, ils prennent un café avec leurs amis du quartier près de la grande fontaine. '
    + 'Le vendeur sourit. La sœur de Hugo paie avec une pièce. Ils rentrent à pied. Le chien attend devant la porte. Tout le monde est content.'
  const numbered = numberedSentences(text)
  const id = (start) => numbered.find((s) => s.text.startsWith(start)).id
  it('lists only complete, checked sentences of at most sentenceMaxWords words, and rejects the others', () => {
    const policy = textbookPolicy(text, ['pommes', 'pain'], 'A1', ['sourit'])
    const long = numbered.find((s) => s.text.startsWith('Ensuite'))
    expect(listeningWords(long.text).length).toBeGreaterThan(policy.sentenceMaxWords)
    expect(policy.sentenceSlots).not.toContain(id('Une journée'))
    expect(policy.sentenceSlots).not.toContain(long.id)
    expect(policy.sentenceSlots).not.toContain(id('Le vendeur'))
    expect(policy.sentenceSlots).toEqual([id('Le samedi'), id('Sa sœur'), id('La sœur'), id('Ils rentrent'), id('Le chien'), id('Tout le monde')])
    expect(policy).toMatchObject({ sentences: 2, minSentences: 2, sentenceCandidates: 4, slotCounts: { sentenceSlots: 6 } })
    expect(draftingMaterial({}, 'A1', text, policy).sentenceSlots).toEqual(policy.sentenceSlots.map((sentenceId, index) => ({ slot: index + 1, sentenceId })))
    expect(levelPrompt(policy)).toContain('只能从 sentenceSlots')
    const reasons = []
    const cue = (sentenceId) => ({ sentenceId, cue: '听这一句', explanationZh: '自编' })
    const kept = cleanSentenceDictations([cue(id('Une journée')), cue(long.id), cue(id('Le vendeur')), cue(id('Le chien'))], text, policy, (r) => reasons.push(r))
    expect(kept.map((q) => q.answer)).toEqual(['Le chien attend devant la porte.'])
    expect(reasons).toEqual(['notWholeSentence', 'notInSlots', 'notInSlots'])
  })
  it('drops whole-sentence dictation, without failing, when fewer sentences qualify than the minimum', () => {
    // An A2 RFI programme with a single short sentence: the others run past twelve words.
    const rfi = 'Aujourd’hui, nous parlons des petits jardins partagés qui apparaissent dans beaucoup de villes françaises depuis quelques années. '
      + 'Les habitants cultivent ensemble des légumes, des fleurs et parfois des herbes aromatiques pour toute la rue. '
      + 'Ils se retrouvent souvent le dimanche matin pour arroser, discuter et partager les récoltes avec leurs voisins. '
      + 'Une retraitée explique qu’elle a rencontré beaucoup de nouvelles personnes grâce à ce jardin collectif du quartier. '
      + 'C’est une belle idée.'
    const base = listeningPolicy('A2', true, undefined, rfi)
    expect(base.minSentences).toBe(2)
    const policy = slotListeningPolicy(base, rfi)
    expect(policy).toMatchObject({ sentenceSlots: [5], sentences: 0, minSentences: 0, sentenceCandidates: 0 })
    expect(listeningSchema(policy).properties.sentences).toMatchObject({ minItems: 0, maxItems: 0 })
    const gist = Array.from({ length: policy.minGist }, () => ({}))
    expect(requireEnough({ gist, gaps: [], discrimination: Array.from({ length: policy.minDiscrimination }, () => ({})), sentences: [] }, policy)).toEqual([])
    // Applying it twice changes nothing.
    expect(slotListeningPolicy(policy, rfi)).toBe(policy)
  })
})
