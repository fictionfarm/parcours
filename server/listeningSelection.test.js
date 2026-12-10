// All text is authored here; model calls are test doubles, never real providers.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { cleanListeningQuestions, filterListeningCandidates, selectListeningQuestions, requireEnough } from './listeningQuestions.mjs'

vi.mock('./codex.mjs', () => ({ createCodexConnection: vi.fn(() => { throw new Error('禁止真实 Codex') }), friendlyCodexError: (e) => e.message }))
vi.mock('./readingProvider.mjs', () => ({ createReadingConnection: vi.fn(() => { throw new Error('禁止真实 DeepSeek') }), READING_MODEL: 'deepseek-flash' }))
afterEach(() => {
  expect(createCodexConnection).not.toHaveBeenCalled()
  expect(createReadingConnection).not.toHaveBeenCalled()
  vi.clearAllMocks()
})
const policy = { level: 'A1', gist: 2, minGist: 1, gaps: 5, minGaps: 3 }
const gap = (sentence, answer) => ({ sentence, answer, explanationZh: '自编词义。' })
const gist = (evidence, change = {}) => ({ question: 'Que fait cette personne ?', options: ['Elle arrive.', 'Elle dort.', 'Elle danse.'],
  answer: 0, evidence, explanationZh: '自编依据。', ...change })
const selected = (text, raw, counts = policy) => selectListeningQuestions(cleanListeningQuestions(raw, text, counts), text, counts)
// Serves fixed guesses in candidate order, however the blind check splits them into requests.
const inOrder = (all) => { const used = { gist: 0, discrimination: 0, gaps: 0 }
  return vi.fn(async (body) => { const p = JSON.parse(body.messages[1].content)
    const take = (k) => (all[k] ?? []).slice(used[k], used[k] += p[k].length)
    return { choices: [{ message: { content: JSON.stringify({ gist: take('gist'), discrimination: take('discrimination'), gaps: take('gaps') }) } }] } }) }
const sentAll = (fake) => fake.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content))
  .reduce((all, p) => ({ gist: [...all.gist, ...p.gist], discrimination: [...all.discrimination, ...p.discrimination], gaps: [...all.gaps, ...p.gaps] }), { gist: [], discrimination: [], gaps: [] })
const guesser = (gist, gaps) => ({ complete: inOrder({ gist, gaps, discrimination: [] }) })
/** Picks, for each shown question, the option text `pick(question)` names, wherever the round put it; gaps from `gaps` in order. */
const reader = (pick, gaps = []) => { let used = 0
  return { complete: vi.fn(async (body) => { const p = JSON.parse(body.messages[1].content)
    return { choices: [{ message: { content: JSON.stringify({ gist: p.gist.map((q) => q.options.indexOf(pick(q))), discrimination: [], gaps: gaps.slice(used, used += p.gaps.length) }) } }] } }) } }

describe('final level question selection', () => {
  it('keeps the first normalized answer in transcript order, not drafting order', () => {
    const text = 'Mina apporte un livre. Nino montre un LIVRE. Anna ouvre une fenêtre.'
    const raw = { gist: [], gaps: [gap('Anna ouvre une ___.', 'fenêtre'), gap('Nino montre un ___.', 'LIVRE'), gap('Mina apporte un ___.', 'livre')] }
    const result = selected(text, raw)
    expect(result.gaps.map((q) => q.answer)).toEqual(['livre', 'fenêtre'])
    expect(result.gaps[0].sentence).toBe('Mina apporte un ___.')
  })
  it('normalizes apostrophes and Unicode composition for duplicates, retaining accent distinctions', () => {
    const text = "Mina arrive aujourd’hui. Nino repart aujourd'hui. Anna adore l’été. Malo décrit l’été. Jade répète cote. Zoé répète côte."
    const result = selected(text, { gist: [], gaps: [gap('Mina arrive ___.', 'aujourd’hui'), gap('Nino repart ___.', "aujourd'hui"),
      gap('Anna adore ___.', 'l’été'), gap('Malo décrit ___.', 'l’été'), gap('Jade répète ___.', 'cote'), gap('Zoé répète ___.', 'côte')] })
    expect(result.gaps.map((q) => q.answer)).toEqual(['aujourd’hui', 'l’été', 'cote', 'côte'])
  })
  it.each([
    ['correct option', { options: ['Il est italien.', 'Il dort.', 'Il danse.'] }],
    ['distractor', { options: ['Il arrive.', 'Il est italien.', 'Il danse.'] }],
    ['question', { question: 'Qui est ITALIEN ?' }],
  ])('drops a gap exposed by a selected gist %s, returning gist-only below the minimum', (_label, change) => {
    const text = 'Il est italien.'
    const result = selected(text, { gist: [gist(text, change)], gaps: [gap('Il est ___.', 'italien')] })
    expect(result.gist).toHaveLength(1)
    expect(result.gaps).toEqual([])
  })
  it.each([
    ['été', 'ÉTÉ'], ['été', 'ete'], ['ete', 'été'], ['été', 'été'], ['été', 'l’ete'], ['été', "l'ete"],
    ['aujourd’hui', "aujourd'hui"], ['porte-monnaie', 'PORTE-MONNAIE'],
  ])('compares exposed answers without accents and across elisions: %s / %s', (answer, exposed) => {
    const text = `Le mot choisi est ${answer}.`
    const result = selected(text, { gist: [gist(text, { question: `Pourquoi ${exposed} ?` })], gaps: [gap('Le mot choisi est ___.', answer)] })
    expect(result.gaps).toEqual([])
    expect(result.gist).toHaveLength(1)
  })
  it('checks every selected gist, while ignoring unselected gists and hidden evidence/explanations', () => {
    const text = 'Elle apporte un livre.'
    const raw = { gist: [gist(text, { explanationZh: 'livre' }), gist(text, { question: 'Qui apporte le livre ?' })], gaps: [gap('Elle apporte un ___.', 'livre')] }
    expect(selected(text, raw).gaps).toEqual([])
    expect(selected(text, raw, { ...policy, gist: 1 }).gaps[0].answer).toBe('livre')
  })
  it('does not confuse a word with part of another word', () => {
    const text = 'Le mot choisi est an.'
    expect(selected(text, { gist: [gist(text, { question: 'Qui entre dans la maison ?' })], gaps: [gap('Le mot choisi est ___.', 'an')] }).gaps[0].answer).toBe('an')
  })
  it('uses later eligible candidates before applying the target count', () => {
    const text = 'Mina apporte un livre. Nino prend un livre. Anna ouvre une fenêtre. Malo choisit une chaise.'
    const raw = { gist: [gist(text, { options: ['Une fenêtre.', 'Un train.', 'Un avion.'] })], gaps: [gap('Mina apporte un ___.', 'livre'),
      gap('Nino prend un ___.', 'livre'), gap('Anna ouvre une ___.', 'fenêtre'), gap('Malo choisit une ___.', 'chaise')] }
    expect(selected(text, raw, { ...policy, gaps: 2 }).gaps.map((q) => q.answer)).toEqual(['livre', 'chaise'])
  })
  it('fails only when final uniqueness checks leave no question at all', () => {
    const text = 'Avant! Il est italien! Après! Avant. Il est belge. Après.'
    expect(() => requireEnough(selected(text, { gist: [], gaps: [gap('Il est ___!', 'italien')] }), policy)).toThrow('题目不足')
    expect(selected(text, { gist: [gist('Avant!')], gaps: [gap('Il est ___!', 'italien')] }).gaps).toEqual([])
  })
})

describe('blind filtering precedes final selection', () => {
  it('sends all checked candidates before deduplication, exposure checks and target truncation', async () => {
    const text = 'Mina apporte un livre. Nino prend un livre. Anna ouvre une fenêtre. Malo choisit une chaise.'
    const raw = { gist: [gist(text, { question: 'Qui prend un livre ?' }), gist(text, { question: 'Qui ouvre une fenêtre ?' })],
      gaps: [gap('Mina apporte un ___.', 'livre'), gap('Nino prend un ___.', 'livre'), gap('Anna ouvre une ___.', 'fenêtre'), gap('Malo choisit une ___.', 'chaise')] }
    const counts = { ...policy, gist: 1, gaps: 2, minGaps: 2 }
    const candidates = cleanListeningQuestions(raw, text, counts)
    // The first question's key is picked in every round; the second is missed at once.
    const guessProvider = reader((q) => q.question === 'Qui prend un livre ?' ? 'Elle arrive.' : 'Elle danse.', ['livre', 'inconnu', 'inconnu', 'inconnu'])
    const result = await filterListeningCandidates(candidates, '自编材料', { policy: counts, transcript: text, guessProvider })
    // Each comprehension question alone, then all gaps in one request; only the hit question is asked twice more.
    const bodies = guessProvider.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content))
    expect(bodies.map((b) => [b.gist.length, b.gaps.length])).toEqual([[1, 0], [1, 0], [0, 4], [1, 0], [1, 0]])
    expect(bodies.slice(3).map((b) => b.gist[0].question)).toEqual(['Qui prend un livre ?', 'Qui prend un livre ?'])
    const sent = sentAll(guessProvider)
    expect(sent.gist).toHaveLength(4)
    expect(sent.gaps[0].sentence).toBe('Mina apporte un ___.')
    // The first occurrence and leaking gist were guessed; retain the second occurrence.
    expect(result.questions.map((q) => q.kind)).toEqual(['gist', 'gap', 'gap'])
    expect(result.questions.slice(1).map((q) => q.answer)).toEqual(['livre', 'chaise'])
    expect(result.questions[1].sentence).toBe('Nino prend un ___.')
  })
  it('adds disambiguating context before the guesser, so blind guessing judges what the learner sees', async () => {
    const text = 'Voici Malo. Il est italien! Voici Nino. Il est belge.'
    const candidates = cleanListeningQuestions({ gist: [], gaps: [gap('Il est ___!', 'italien')] }, text, policy)
    const guessProvider = guesser([], ['inconnu'])
    const result = await filterListeningCandidates(candidates, '自编材料', { policy: { ...policy, minGist: 0, minGaps: 1 }, transcript: text, guessProvider })
    expect(sentAll(guessProvider).gaps).toEqual([{ sentence: 'Voici Malo. Il est ___!' }])
    expect(result.questions[0].sentence).toBe('Voici Malo. Il est ___!')
  })
})
