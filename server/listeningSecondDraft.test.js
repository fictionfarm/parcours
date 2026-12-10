// @vitest-environment node
// 12-04 (.11): a textbook track short of its minimums is drafted once more, without the places the first draft lost.
// Authored French only; the drafting model and the blind guesser are fakes.
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { transcribeAudioPath } from './transcription.mjs'
import { createListeningTasks } from './listeningTasks.mjs'
import { cleanListeningQuestions, LISTENING_DIAGNOSTICS_FILE, listeningPolicy, listeningQuestions, SECOND_DRAFT_NOTE, secondDraftPolicy, slotListeningPolicy } from './listeningQuestions.mjs'
import { textbookListeningText } from './listeningMaterials.mjs'
import { numberedSentences } from './listeningEvidence.mjs'
import { transcript as rfiText, fixtureCandidates, fixtureInput, response } from '../scripts/listening-v2/fixture.mjs'

vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn(() => { throw new Error('禁止真实 Codex') }) }))
vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn(() => { throw new Error('禁止真实 DeepSeek') }) }))
vi.mock('./transcription.mjs', async (original) => ({ ...await original(), transcribeAudioPath: vi.fn(() => { throw new Error('禁止真实 Whisper') }) }))

const roots = []
afterEach(async () => {
  expect(createCodexConnection).not.toHaveBeenCalled()
  expect(createReadingConnection).not.toHaveBeenCalled()
  expect(transcribeAudioPath).not.toHaveBeenCalled()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  vi.clearAllMocks()
})

// A short invented A1 track: six sentences, under forty words (one comprehension question, no sentence dictation).
const text = 'Lucie prend son café. Son frère lit le journal. Le chat dort sur le tapis. À midi, ils mangent une soupe. Le soir, Paul ouvre la fenêtre. Marie range la chambre.'
const frequent = ['café', 'frère', 'journal', 'chat', 'tapis', 'midi', 'soupe', 'soir', 'fenêtre', 'chambre', 'mangent', 'dort', 'ouvre']
const medium = { id: 'audio-22', kind: 'audio', file: 'invented.wav', page: 2, piste: 22, unit: '0', locations: [] }
const sourceRef = { kind: 'textbook', id: 'latelier-a1', label: 'Livre inventé A1' }
const book = { id: 'latelier-a1', title: sourceRef.label, sourceRef, units: [{ unit: '0', title: 'Unité inventée', startPage: 2, endPage: 4 }], media: [medium] }
const transcripts = [{ kind: 'audio', mediaFile: medium.file, text, accuracy: 'ocr-verified', gradingEligible: true },
  { text: [1, 2, 3].map(() => `${frequent.join(' ')}.`).join(' '), accuracy: 'ocr-verified', gradingEligible: true }]
const input = { textbook: book.id, media: medium.id, level: 'A1' }

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'parcours-listening-second-')); roots.push(root)
  const content = join(root, 'content'), directory = join(root, 'learn'), folder = join(content, 'textbooks', book.id)
  await mkdir(join(folder, 'media'), { recursive: true })
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(book))
  await writeFile(join(folder, 'transcripts.json'), JSON.stringify(transcripts))
  await writeFile(join(folder, 'media', medium.file), Buffer.from('synthetic audio; never decoded'))
  return { content, directory }
}
// The policy the server builds for this track.
const serverPolicy = async (options) => { const track = await textbookListeningText(input, { ...options, level: 'A1' })
  return slotListeningPolicy(listeningPolicy('A1', track.reliable, track, track.text), track.text) }

const gist = (question, options, evidence) => ({ focus: 'detail', question, options, answer: 0, evidence, explanationZh: '自编' })
const marie = gist('Qui range la pièce du fond ?', ['Marie', 'Lucie', 'Inès'], 'Marie range la chambre.')
const cafe = gist('Que boit Lucie le matin ?', ['du café', 'du thé', 'du lait'], 'Lucie prend son café.')
const points = [{ summaryZh: '自编要点', evidence: ['Lucie prend son café.'] }]
const slotFor = (gapSlots, word) => gapSlots.find((slot) => slot.word === word)
const gapOn = (gapSlots, word) => ({ slot: slotFor(gapSlots, word).slot, word, explanationZh: '自编' })
const sentOf = (body) => JSON.parse(body.messages[1].content)
const isSecond = (body) => body.messages[0].content.includes(SECOND_DRAFT_NOTE)

/** `first(material)` and `second(material)` give the drafts; the server's own material (slots) is read back. */
const drafter = (first, second) => ({ complete: vi.fn(async (body) => response({ gist: [], gaps: [], discrimination: [], sentences: [], points: [],
  ...(isSecond(body) ? second(sentOf(body)) : first(sentOf(body))) })) })
// Guesses a gap right when its answer is in `words`, and a comprehension key when its question is in `questions`.
const guesser = ({ words = [], questions = [] } = {}) => ({ complete: vi.fn(async (body) => {
  const p = sentOf(body)
  const fill = ({ sentence }) => {
    const [before, after] = sentence.split('___'), at = text.indexOf(before) + before.length
    const answer = text.slice(at, text.indexOf(after, at))
    return words.includes(answer) ? answer : 'inconnu'
  }
  const key = { [marie.question]: 'Marie', [cafe.question]: 'du café' }
  return response({ gist: p.gist.map((q) => q.options.findIndex((o) => questions.includes(q.question) ? o === key[q.question] : o !== key[q.question])),
    discrimination: [], gaps: p.gaps.map(fill) })
}) })
const diagnostics = async (directory) => (await readFile(join(directory, LISTENING_DIAGNOSTICS_FILE), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))

describe('one automatic second draft for textbook listening', () => {
  it('drafts again when every gap is lost, without the lost slots, and passes with the new gaps', async () => {
    const options = await fixture(), policy = await serverPolicy(options), events = []
    expect(policy).toMatchObject({ textbook: true, gist: 1, minGist: 1, minGaps: 3, twoGapsPerSentence: true })
    const lost = ['journal', 'tapis']
    const provider = drafter(({ gapSlots }) => ({ gist: [marie], gaps: lost.map((w) => gapOn(gapSlots, w)), points }),
      ({ gapSlots }) => ({ gaps: ['café', 'soupe', 'fenêtre'].map((w) => gapOn(gapSlots, w)) }))
    const result = await listeningQuestions(input, { ...options, provider, guessProvider: guesser({ words: lost }), onProgress: ({ stage }) => events.push(stage) })
    expect(provider.complete).toHaveBeenCalledTimes(2)
    expect(events).toEqual(['preparing', 'drafting', 'checking', 'filtering', 'redrafting', 'saving'])
    expect(result.questions.filter((q) => q.kind === 'gap').map((q) => q.answer)).toEqual(['café', 'soupe', 'fenêtre'])
    // The second request: same level prompt plus the note, gaps only, and none of the slots the first draft used.
    const [[firstBody], [secondBody, , schema]] = provider.complete.mock.calls
    const offered = sentOf(secondBody).gapSlots
    const at = (slot) => `${slot.sentenceId}:${slot.wordIndex}`
    for (const word of lost) expect(offered.map(at)).not.toContain(at(slotFor(sentOf(firstBody).gapSlots, word)))
    expect(offered.map((slot) => slot.slot)).toEqual(offered.map((_, index) => index + 1))
    expect(offered).toHaveLength(policy.gapSlots.length - 2)
    expect(schema.properties.gist).toMatchObject({ maxItems: 0 })
    expect(schema.properties.points).toMatchObject({ maxItems: 0 })
    expect(result.stages).toMatchObject({
      raw: { gist: 1, gaps: 5 }, verified: { gist: 1, gaps: 5 }, kept: { gist: 1, gaps: 3 },
      drafts: [{ raw: { gist: 1, gaps: 2 }, verified: { gist: 1, gaps: 2 }, kept: { gist: 1, gaps: 0 } },
        { raw: { gist: 0, gaps: 3 }, verified: { gist: 0, gaps: 3 }, kept: { gist: 0, gaps: 3 } }],
      secondDraft: { ran: true, short: ['gaps'], asked: ['gaps'], offeredGapSlots: policy.gapSlots.length - 2, excludedGaps: 2, excludedGist: 0 },
      rejected: { gaps: { guessed: 2 } }, slots: policy.slotCounts,
    })
    expect(result.points).toHaveLength(1)
  })

  it('fails only when the second draft is also short, with both drafts\' counts in the error and the diagnostics line', async () => {
    const options = await fixture()
    const provider = drafter(({ gapSlots }) => ({ gist: [marie], gaps: [gapOn(gapSlots, 'journal')], points }),
      ({ gapSlots }) => ({ gaps: [gapOn(gapSlots, 'soupe'), gapOn(gapSlots, 'café')] }))
    const error = await listeningQuestions(input, { ...options, provider, guessProvider: guesser({ words: ['journal', 'soupe', 'café'] }) }).catch((e) => e)
    expect(provider.complete).toHaveBeenCalledTimes(2)
    expect(error.message).toContain('这次没出成（已自动补出一次题）')
    expect(error.message).toContain('挖空听写 0/3')
    const counts = { drafts: [{ raw: { gaps: 1 }, kept: { gaps: 0 } }, { raw: { gaps: 2 }, verified: { gaps: 2 }, kept: { gaps: 0 } }],
      raw: { gist: 1, gaps: 3 }, kept: { gist: 1, gaps: 0 }, secondDraft: { ran: true, asked: ['gaps'], rejected: { gaps: { guessed: 2 } } } }
    expect(error.stages).toMatchObject(counts)
    const [line] = await diagnostics(options.directory)
    expect(line).toMatchObject({ failure: 'notEnough', secondDraft: true, material: 'textbook', stages: counts })
    expect(JSON.stringify(line)).not.toContain('journal')
  })

  it('drafts the comprehension question again for the partial-pass case, refusing the guessed one', async () => {
    const options = await fixture()
    const provider = drafter(({ gapSlots }) => ({ gist: [cafe], gaps: ['journal', 'tapis', 'soupe', 'fenêtre'].map((w) => gapOn(gapSlots, w)), points }),
      () => ({ gist: [cafe, marie] }))
    const result = await listeningQuestions(input, { ...options, provider, guessProvider: guesser({ questions: [cafe.question] }) })
    const [, [secondBody, , schema]] = provider.complete.mock.calls
    expect(sentOf(secondBody).excludedGist).toEqual([cafe.question])
    expect(schema.properties.gaps).toMatchObject({ maxItems: 0 })
    expect(result.questions.filter((q) => q.kind === 'gist').map((q) => q.question)).toEqual([marie.question])
    expect(result.questions.filter((q) => q.kind === 'gap')).toHaveLength(4)
    expect(result.stages.secondDraft).toMatchObject({ short: ['gist'], asked: ['gist'], excludedGist: 1, rejected: { gist: { excluded: 1 } } })
  })

  it('stops between the drafts when cancelled', async () => {
    const options = await fixture(), tasks = createListeningTasks()
    const provider = drafter(({ gapSlots }) => ({ gist: [marie], gaps: [gapOn(gapSlots, 'journal')], points }), ({ gapSlots }) => ({ gaps: [gapOn(gapSlots, 'soupe')] }))
    const blind = guesser({ words: ['journal'] }), guess = blind.complete
    blind.complete = vi.fn(async (body) => { const reply = await guess(body); if (sentOf(body).gaps.length) tasks.close(); return reply })
    await expect(listeningQuestions(input, { ...options, provider, guessProvider: blind, tasks })).rejects.toMatchObject({ name: 'AbortError' })
    expect(provider.complete).toHaveBeenCalledOnce()
    await expect(readFile(join(options.directory, LISTENING_DIAGNOSTICS_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('second draft limits', () => {
  it('never drafts RFI material twice', async () => {
    const root = await mkdtemp(join(tmpdir(), 'parcours-listening-second-rfi-')); roots.push(root)
    const raw = fixtureCandidates()
    const keys = new Set([...raw.gist, ...raw.discrimination].map((q) => q.options[q.answer]))
    const knows = { complete: async (body) => { const p = sentOf(body), hit = ({ options }) => options.findIndex((o) => keys.has(o))
      return response({ gist: p.gist.map(hit), discrimination: p.discrimination.map(hit), gaps: p.gaps.map(() => 'inconnu') }) } }
    const provider = { complete: vi.fn().mockResolvedValue(response({ ...raw, gaps: [], sentences: [] })) }
    const error = await listeningQuestions(fixtureInput(), { directory: root, provider, guessProvider: knows, fetchTranscript: async () => rfiText }).catch((e) => e)
    expect(error.message).toContain('这次没出成：')
    expect(provider.complete).toHaveBeenCalledOnce()
    expect(error.stages).not.toHaveProperty('secondDraft')
    expect(error.stages).not.toHaveProperty('drafts')
  })

  it('refuses positions the first draft lost even when drafted by number, and keeps the survivors', async () => {
    const options = await fixture(), policy = await serverPolicy(options)
    const numbered = numberedSentences(text)
    const startOf = (word) => { const slot = slotFor(policy.gapSlots, word); return numbered[slot.sentenceId - 1].words[slot.wordIndex].from }
    const kept = cleanListeningQuestions({ gaps: [gapOn(policy.gapSlots, 'soupe')] }, text, policy)
    const plan = secondDraftPolicy(policy, text, { kept: { ...kept, gaps: kept.gaps }, drafted: new Set([startOf('journal'), startOf('soupe')]), guessed: { gist: [] }, short: ['gaps'] })
    expect([...plan.policy.excludedGaps]).toEqual([startOf('journal')])
    // Neither used slot is offered; « midi » shares the kept gap's sentence two words away, so it is not offered either.
    const offeredWords = plan.policy.gapSlots.map((slot) => slot.word)
    expect(offeredWords).not.toContain('journal')
    expect(offeredWords).not.toContain('soupe')
    const journal = slotFor(policy.gapSlots, 'journal'), rejected = {}
    const merged = cleanListeningQuestions({ gaps: [...plan.keptRaw, ...plan.remap([{ slot: 99, word: 'x', explanationZh: '自编' }]),
      { sentenceId: journal.sentenceId, wordIndex: journal.wordIndex, word: 'journal', explanationZh: '自编' }] }, text, plan.mergePolicy([1, 2]), rejected)
    expect(merged.gaps.map((g) => g.answer)).toEqual(['soupe'])
    expect(rejected.gaps).toEqual({ notInSlots: 1, excluded: 1 })
  })
})
