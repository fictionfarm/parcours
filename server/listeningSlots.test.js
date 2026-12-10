// @vitest-environment node
// Batch 3d (12-04): gaps and whole sentences drafted by slot number, the A1/A2 gap rule without the noun/verb/adjective
// rule, slot counts on failures, and twelve RFI discrimination drafts. Authored French only; every model is a fake.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { cleanListeningQuestions, draftingMaterial, GAP_SLOT_RULE, GAP_WORD_RULE, LISTENING_DIAGNOSTICS_FILE, LISTENING_PROMPT, levelPrompt, listeningPolicy,
  listeningQuestions, listeningSchema, slotListeningPolicy } from './listeningQuestions.mjs'
import { cleanSentenceDictations, numberedSentences } from './listeningEvidence.mjs'
import { frequencyWord } from './listeningMaterials.mjs'
import { listeningWords, questionCounts } from './listeningRules.mjs'
import { transcript as rfiText, fixtureCandidates, fixtureInput, response } from '../scripts/listening-v2/fixture.mjs'

vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn(() => { throw new Error('禁止真实 Codex') }) }))
vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn(() => { throw new Error('禁止真实 DeepSeek') }) }))

const roots = []
afterEach(async () => {
  expect(createCodexConnection).not.toHaveBeenCalled()
  expect(createReadingConnection).not.toHaveBeenCalled()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  vi.clearAllMocks()
})
const temp = async () => { const root = await mkdtemp(join(tmpdir(), 'parcours-listening-3d-')); roots.push(root); return root }

const tokens = (text) => listeningWords(text).map((m) => ({ start: m.index, end: m.index + m[0].length, accuracy: 'ocr-verified' }))
const textbookPolicy = (text, frequent, level = 'A1') => slotListeningPolicy(listeningPolicy(level, true,
  { transcript: { text, accuracy: 'ocr-verified', gradingEligible: true, tokens: tokens(text) }, frequentWords: new Set(frequent.map(frequencyWord)) }, text), text)

// Six sentences, A1 style.
const short = 'Le matin, Lucie prend son café dans la cuisine. Son frère lit un journal sur le canapé. Ensuite, Lucie ouvre la fenêtre de la chambre. '
  + 'Le chat dort sur le tapis. À midi, ils mangent une soupe chaude. Le soir, son frère dort sur le canapé.'
const shortFrequent = ['café', 'cuisine', 'frère', 'lit', 'la', 'fenêtre', 'chambre', 'tapis', 'midi', 'soupe', 'chaude', 'soir', 'canapé']

describe('gaps by slot number', () => {
  const policy = textbookPolicy(short, shortFrequent)
  const slotOf = (word) => policy.gapSlots.find((slot) => slot.word === word)
  it('numbers the slots from 1, offers them to the model and bounds the schema', () => {
    expect(policy.gapSlots.map((slot) => slot.slot)).toEqual(policy.gapSlots.map((_, index) => index + 1))
    expect(draftingMaterial({}, 'A1', short, policy).gapSlots).toEqual(policy.gapSlots)
    const items = listeningSchema(policy).properties.gaps.items
    expect(items.required).toEqual(['slot', 'word', 'explanationZh'])
    expect(items.properties.slot).toEqual({ type: 'integer', minimum: 1, maximum: policy.gapSlots.length })
    expect(items.properties).not.toHaveProperty('sentenceId')
  })
  it('maps a slot number to its sentence and word on the server', () => {
    const slot = slotOf('soupe'), sentence = numberedSentences(short)[slot.sentenceId - 1]
    const { gaps } = cleanListeningQuestions({ gaps: [{ slot: slot.slot, word: 'soupe', explanationZh: '自编' }] }, short, policy)
    expect(gaps).toHaveLength(1)
    expect(gaps[0].answer).toBe(sentence.words[slot.wordIndex].text)
    expect(gaps[0]).toMatchObject({ answer: 'soupe', sentence: 'À midi, ils mangent une ___ chaude.' })
  })
  it('records a number outside the slots as notInSlots and a different word as slotWordMismatch, never notFrequent', () => {
    const rejected = {}, n = policy.gapSlots.length
    const raw = { gaps: [{ slot: 0, word: 'café', explanationZh: '自编' }, { slot: n + 1, word: 'café', explanationZh: '自编' }, { slot: '2', word: 'café', explanationZh: '自编' },
      { slot: slotOf('café').slot, word: 'thé', explanationZh: '自编' }, { slot: slotOf('café').slot, explanationZh: '自编' },
      // By position, on a word that is no slot (« Lucie »): notInSlots too.
      { sentenceId: 1, wordIndex: 3, word: 'Lucie', explanationZh: '自编' },
      { slot: slotOf('café').slot, word: 'Café', explanationZh: '自编' }] }
    const { gaps } = cleanListeningQuestions(raw, short, policy, rejected)
    expect(rejected.gaps).toEqual({ notInSlots: 4, slotWordMismatch: 2 })
    expect(gaps.map((g) => g.answer)).toEqual(['café'])
  })
  it('keeps sentenceId/wordIndex drafting when there are no slots (B1 RFI)', () => {
    const b1 = slotListeningPolicy(listeningPolicy('B1', true, undefined, rfiText), rfiText)
    expect(b1.gapSlots).toBeUndefined()
    expect(listeningSchema(b1).properties.gaps.items.required).toEqual(['sentenceId', 'wordIndex', 'word', 'explanationZh'])
    const { gaps } = cleanListeningQuestions({ gaps: fixtureCandidates().gaps }, rfiText, b1)
    expect(gaps.length).toBeGreaterThan(0)
  })
})

describe('whole sentences by slot number', () => {
  // Eight short sentences (over forty words, so the track gets whole-sentence dictation).
  const text = 'Le samedi, Hugo achète des pommes. Sa sœur choisit du pain frais. Le chien attend devant la porte. Tout le monde est content. '
    + 'Ensuite, ils rentrent à pied. Leur mère prépare une tarte. Le père lit le journal. Le soir, ils regardent un film ensemble.'
  const policy = textbookPolicy(text, ['pommes', 'pain'])
  it('maps a slot to its sentence, bounds the schema, and rejects numbers outside the list as notInSlots', () => {
    expect(policy.sentenceSlots).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(draftingMaterial({}, 'A1', text, policy).sentenceSlots).toEqual(policy.sentenceSlots.map((sentenceId, index) => ({ slot: index + 1, sentenceId })))
    const items = listeningSchema(policy).properties.sentences.items
    expect(items.required).toEqual(['slot', 'cue', 'explanationZh'])
    expect(items.properties.slot).toEqual({ type: 'integer', minimum: 1, maximum: 8 })
    const reasons = [], cue = (slot) => ({ slot, cue: '听这一句', explanationZh: '自编' })
    const kept = cleanSentenceDictations([cue(3), cue(0), cue(9), cue(1.5)], text, policy, (r) => reasons.push(r))
    expect(kept.map((q) => q.answer)).toEqual(['Le chien attend devant la porte.'])
    expect(reasons).toEqual(['notInSlots', 'notInSlots', 'notInSlots'])
  })
})

describe('the gap rule in the prompt', () => {
  it('leaves out the noun/verb/adjective rule for A1/A2 textbook gaps with slots, and keeps it elsewhere', () => {
    const noun = '只挖具体名词、动词或形容词'
    expect(LISTENING_PROMPT).not.toContain(noun)
    expect(GAP_WORD_RULE).toContain(noun)
    expect(GAP_SLOT_RULE).toBe('教材挖空只从 gapSlots 里挑（都是核对过的高频词），挑上下文里有好几个词都说得通、只有听清才能写对的位置。')
    const a1 = levelPrompt(textbookPolicy(short, shortFrequent))
    expect(a1).not.toContain(noun)
    expect(a1).toContain(GAP_SLOT_RULE)
    const a2 = levelPrompt(textbookPolicy(short, shortFrequent, 'A2'))
    expect(a2).not.toContain(noun)
    expect(a2).toContain(GAP_SLOT_RULE)
    const b1 = levelPrompt(slotListeningPolicy(listeningPolicy('B1', true, undefined, rfiText), rfiText))
    expect(b1).toContain(GAP_WORD_RULE)
    expect(b1).not.toContain(GAP_SLOT_RULE)
  })
})

describe('slot counts on failures', () => {
  const lines = async (directory) => (await readFile(join(directory, LISTENING_DIAGNOSTICS_FILE), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  const slots = slotListeningPolicy(listeningPolicy('B1', true, undefined, rfiText), rfiText).slotCounts
  it('puts slots in the error stages and in the diagnostics line when too few questions remain', async () => {
    const directory = await temp(), raw = fixtureCandidates()
    const keys = new Set([...raw.gist, ...raw.discrimination].map((q) => q.options[q.answer]))
    const knows = { complete: async (body) => { const p = JSON.parse(body.messages[1].content), hit = ({ options }) => options.findIndex((o) => keys.has(o))
      return response({ gist: p.gist.map(hit), discrimination: p.discrimination.map(hit), gaps: p.gaps.map(() => 'inconnu') }) } }
    const provider = { complete: vi.fn().mockResolvedValue(response({ ...raw, gaps: [], sentences: [] })) }
    const error = await listeningQuestions(fixtureInput(), { directory, provider, guessProvider: knows, fetchTranscript: async () => rfiText }).catch((e) => e)
    expect(error.message).toContain('这次没出成')
    expect(slots).toMatchObject({ sentenceSlots: expect.any(Number) })
    expect(error.stages.slots).toEqual(slots)
    const [line] = await lines(directory)
    expect(line).toMatchObject({ failure: 'notEnough', slots, stages: { slots } })
  })
  it('puts slots in the diagnostics line of an unreadable draft', async () => {
    const directory = await temp(), provider = { complete: vi.fn().mockResolvedValue({ choices: [{ message: { content: 'pas du JSON' }, finish_reason: 'stop' }] }) }
    await expect(listeningQuestions(fixtureInput(), { directory, provider, guessProvider: provider, fetchTranscript: async () => rfiText })).rejects.toThrow('不是有效 JSON')
    const [line] = await lines(directory)
    expect(line).toMatchObject({ failure: 'invalidJson', slots, stages: { slots } })
  })
})

describe('RFI discrimination drafts', () => {
  it('asks for twelve candidates for a target of four on RFI, eight on a textbook, with the same target and minimum', () => {
    expect(questionCounts('A2', { textbook: false }, 560)).toMatchObject({ discrimination: 4, minDiscrimination: 2, discriminationCandidates: 12 })
    expect(questionCounts('A2', { textbook: true }, 560)).toMatchObject({ discrimination: 4, minDiscrimination: 2, discriminationCandidates: 8 })
    const rfi = listeningPolicy('A2', true, undefined, Array.from({ length: 112 }, () => 'Les voisins arrosent le jardin.').join(' '))
    expect(rfi).toMatchObject({ discrimination: 4, discriminationCandidates: 12 })
    expect(listeningSchema(rfi).properties.discrimination).toMatchObject({ minItems: 12, maxItems: 12 })
    expect(levelPrompt(rfi)).toContain('听辨写 12 道候选，目标 4，最低 2')
  })
})
