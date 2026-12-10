import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLearnStore, learnDirectory, validateFluency, validateReading, validateListening } from './learn.mjs'

const directories = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })
const store = () => {
  const directory = mkdtempSync(join(tmpdir(), 'learn-'))
  directories.push(directory)
  return createLearnStore(directory)
}

describe('learnDirectory', () => {
  it('writes to the learner folder only inside the Mac app', () => {
    expect(learnDirectory({ PARCOURS_MAC_APP: '1' })).toMatch(/Library\/Application Support\/Parcours\/learn$/u)
    expect(learnDirectory({})).toBe(join(tmpdir(), 'parcours-learn-dev'))
    expect(learnDirectory({ PARCOURS_MAC_APP: '1', PARCOURS_LEARN_DIR: '/tmp/x' })).toBe('/tmp/x')
  })
})

describe('fluency records', () => {
  const conjugation = { kind: 'conjugation', verb: 'aller', tense: 'passé composé', person: 'ils', gender: 'f', answer: 'elles sont allées', correct: true, ms: 1500, sessionId: 'f-test' }
  const shadow = { kind: 'shadow', textId: 'f-01', sentences: 7, seconds: 90.5, sessionId: 'f-test' }
  const reread = { kind: 'reread', textId: 'f-01', rep: 2, seconds: 40.2, words: 71, sessionId: 'f-test' }

  it('persists all three kinds and reopens them from disk with server timestamps', async () => {
    const learn = store()
    expect((await learn.records()).fluency).toEqual([])
    for (const record of [conjugation, shadow, reread]) await learn.addFluency({ ...record, at: 'untrusted', unexpected: 'ignored' })
    const reopened = await createLearnStore(learn.directory).records()
    expect(reopened.fluency.map(({ at, ...record }) => record)).toEqual([conjugation, shadow, reread])
    expect(reopened.fluency.every((record) => Number.isFinite(Date.parse(record.at)))).toBe(true)
    expect(readFileSync(join(learn.directory, 'fluency.jsonl'), 'utf8').trim().split('\n')).toHaveLength(3)
  })

  it('accepts future content and inclusive shape limits, and reads them back', async () => {
    const learn = store()
    const records = [
      { ...conjugation, verb: 'reconstruire' },
      { ...conjugation, verb: 'v'.repeat(40) },
      { ...shadow, textId: 'f-09', sentences: 1 },
      { ...shadow, textId: 'f-999', sentences: 500 },
      { ...reread, textId: 'f-00', words: 1 },
      { ...reread, textId: 'f-100', words: 5000 },
    ]
    for (const record of records) await learn.addFluency(record)
    expect((await createLearnStore(learn.directory).records()).fluency.map(({ at, ...record }) => record)).toEqual(records)
  })

  it.each([
    ['null', null],
    ['kind', { ...conjugation, kind: 'speech' }],
    ['verb type', { ...conjugation, verb: null }],
    ['verb empty', { ...conjugation, verb: '' }],
    ['verb whitespace', { ...conjugation, verb: '   ' }],
    ['verb length', { ...conjugation, verb: 'v'.repeat(201) }],
    ['tense', { ...conjugation, tense: 'temps inconnu' }],
    ['person', { ...conjugation, person: 'elle' }],
    ['gender', { ...conjugation, gender: 'x' }],
    ['answer', { ...conjugation, answer: '' }],
    ['answer length', { ...conjugation, answer: 'x'.repeat(301) }],
    ['correct', { ...conjugation, correct: 1 }],
    ['ms type', { ...conjugation, ms: '3' }],
    ['ms range', { ...conjugation, ms: -1 }],
    ['ms fraction', { ...conjugation, ms: 1.5 }],
    ['sessionId', { ...shadow, sessionId: ' ' }],
    ['sessionId length', { ...shadow, sessionId: 'x'.repeat(81) }],
    ['textId', { ...shadow, textId: '../f-01' }],
    ['textId short', { ...shadow, textId: 'f-1' }],
    ['textId long', { ...shadow, textId: 'f-1000' }],
    ['textId nonnumeric', { ...shadow, textId: 'f-ab' }],
    ['sentences', { ...shadow, sentences: 0 }],
    ['sentences maximum', { ...shadow, sentences: 501 }],
    ['sentences fraction', { ...shadow, sentences: 1.5 }],
    ['sentences type', { ...shadow, sentences: '7' }],
    ['seconds type', { ...shadow, seconds: '90' }],
    ['seconds range', { ...shadow, seconds: 0 }],
    ['seconds finite', { ...reread, seconds: Infinity }],
    ['rep', { ...reread, rep: 4 }],
    ['rep fraction', { ...reread, rep: 1.5 }],
    ['words minimum', { ...reread, words: 0 }],
    ['words maximum', { ...reread, words: 5001 }],
    ['words fraction', { ...reread, words: 1.5 }],
    ['words type', { ...reread, words: '71' }],
  ])('rejects invalid %s', async (_field, record) => {
    expect(() => validateFluency(record)).toThrow()
    await expect(store().addFluency(record)).rejects.toThrow()
  })

  it('skips truncated and structurally invalid lines without hiding good records', async () => {
    const learn = store()
    await learn.addFluency(conjugation)
    appendFileSync(join(learn.directory, 'fluency.jsonl'), 'null\n{}\n{"kind":"reread"}\n{"broken"\n')
    appendFileSync(join(learn.directory, 'fluency.jsonl'), `${JSON.stringify({ ...shadow, at: 'bad-date' })}\n`)
    await learn.addFluency(shadow)
    expect((await learn.records()).fluency).toHaveLength(2)
  })
})

describe('createLearnStore', () => {
  it('starts empty without a duration preference', async () => {
    const records = await store().records()
    expect(records).toMatchObject({ settings: {}, attempts: [], flags: [] })
  })

  it('appends answers and flags and reads them back', async () => {
    const learn = store()
    await learn.addAttempt({ itemId: 'g1-001', answer: 'remplacer', correct: true, ms: 4200, kind: 'first', sessionId: 's1' })
    await learn.addAttempt({ itemId: 'g1-002', answer: 's’adaptent', correct: false, ms: 6000, kind: 'first', sessionId: 's1' })
    await learn.addFlag({ itemId: 'g1-002', answer: 's’adaptent', note: '我觉得两个都可以' })
    const records = await learn.records()
    expect(records.attempts.map((attempt) => [attempt.itemId, attempt.correct])).toEqual([['g1-001', true], ['g1-002', false]])
    expect(records.flags[0]).toMatchObject({ itemId: 'g1-002', note: '我觉得两个都可以' })
    expect(readFileSync(join(learn.directory, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
  })

  it('skips a line cut short by a crash instead of failing', async () => {
    const learn = store()
    await learn.addAttempt({ itemId: 'g1-001', answer: 'x', correct: true, ms: 1, kind: 'first', sessionId: 's1' })
    appendFileSync(join(learn.directory, 'attempts.jsonl'), '{"itemId":"g1-0')
    expect((await learn.records()).attempts).toHaveLength(1)
  })

  it('rejects invalid input', async () => {
    const learn = store()
    await expect(learn.addAttempt({ itemId: '../x', correct: true, ms: 1, kind: 'first', sessionId: 's' })).rejects.toThrow('题目编号无效')
    await expect(learn.addAttempt({ itemId: 'g1-001', answer: 'x', correct: 'yes', ms: 1, kind: 'first', sessionId: 's' })).rejects.toThrow('缺少对错')
    expect(await learn.saveSettings({ dailyMinutes: 40 })).not.toHaveProperty('dailyMinutes')
  })

  it('saves the drafting service and rejects unknown ones', async () => {
    const learn = store()
    await expect(learn.saveSettings({ generationService: 'mistral' })).rejects.toThrow('出题服务无效')
    await expect(learn.saveSettings({ generationService: 1 })).rejects.toThrow('出题服务无效')
    expect(await learn.settings()).toEqual({})
    for (const service of ['deepseek', 'claude', 'codex']) expect(await learn.saveSettings({ generationService: service })).toEqual({ generationService: service })
    expect(await learn.saveSettings({ reasoningEffort: 'high' })).toEqual({ generationService: 'codex', reasoningEffort: 'high' })
  })
  it('saves the start level, keeps every record and rejects unknown levels', async () => {
    const learn = store()
    await learn.addAttempt({ itemId: 'g1-001', answer: 'x', correct: true, ms: 1, kind: 'first', sessionId: 's1' })
    for (const startLevel of ['C1', 'a1', 1, null]) await expect(learn.saveSettings({ startLevel })).rejects.toThrow('起点级别无效')
    expect(await learn.settings()).toEqual({})
    for (const startLevel of ['B1', 'A2', 'B2', 'A1']) expect(await learn.saveSettings({ startLevel })).toEqual({ startLevel })
    expect(await learn.saveSettings({ generationService: 'claude' })).toEqual({ startLevel: 'A1', generationService: 'claude' })
    expect((await learn.records()).attempts).toHaveLength(1)
  })
  it('saves the AI chat service and model, rejects bad ones and clears with null', async () => {
    const learn = store()
    for (const aiChat of [{ service: 'mistral', model: 'x' }, { model: 'x' }, 'deepseek', ['deepseek', 'x']]) await expect(learn.saveSettings({ aiChat })).rejects.toThrow('服务无效')
    for (const model of ['', '   ', 3, undefined, 'm'.repeat(201)]) await expect(learn.saveSettings({ aiChat: { service: 'claude', model } })).rejects.toThrow('模型无效')
    expect(await learn.settings()).toEqual({})
    expect(await learn.saveSettings({ aiChat: { service: 'claude', model: 'm'.repeat(200), extra: true } })).toEqual({ aiChat: { service: 'claude', model: 'm'.repeat(200) } })
    expect(await learn.saveSettings({ reasoningEffort: 'low' })).toEqual({ aiChat: { service: 'claude', model: 'm'.repeat(200) }, reasoningEffort: 'low' })
    expect(await learn.saveSettings({ aiChat: null })).toEqual({ reasoningEffort: 'low' })
  })

  it('saves settings', async () => {
    const learn = store()
    await learn.saveSettings({ dailyMinutes: 25, reasoningEffort: 'medium' })
    expect((await learn.records()).settings).toEqual({ reasoningEffort: 'medium' })
    writeFileSync(join(learn.directory, 'settings.json'), JSON.stringify({ dailyMinutes: 15 }))
    await learn.saveSettings({ dailyMinutes: 35, reasoningEffort: 'high' })
    expect((await learn.records()).settings).toEqual({ dailyMinutes: 15, reasoningEffort: 'high' })
  })
  it('lands quick settings changes in a row, each on top of the last', async () => {
    const learn = store()
    await Promise.all([learn.saveSettings({ reasoningEffort: 'low' }), learn.saveSettings({ generationService: 'claude' }), learn.saveSettings({ reasoningEffort: 'high' })])
    expect(JSON.parse(readFileSync(join(learn.directory, 'settings.json'), 'utf8'))).toEqual({ reasoningEffort: 'high', generationService: 'claude' })
    expect(readdirSync(learn.directory).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
  it('reads a damaged settings.json as the defaults, keeps a copy and still loads the records', async () => {
    const learn = store()
    await learn.addReading({ kind: 'section', source: 'literature', docId: 'invented', from: 1, to: 2, words: 20, seconds: 10, lookups: 0, sessionId: 's' })
    writeFileSync(join(learn.directory, 'settings.json'), '{"reasoningEffort": ')
    const records = await learn.records()
    expect(records.settings).toEqual({})
    expect(records.reading).toHaveLength(1)
    expect(readdirSync(learn.directory).filter((name) => name.startsWith('settings.json.damaged-'))).toHaveLength(1)
    expect(await learn.saveSettings({ reasoningEffort: 'medium' })).toEqual({ reasoningEffort: 'medium' })
  })
  it('refuses to write through a learn folder that is a link to another profile', async () => {
    const root = mkdtempSync(join(tmpdir(), 'learn-link-'))
    directories.push(root)
    mkdirSync(join(root, 'other'))
    symlinkSync(join(root, 'other'), join(root, 'learn'))
    const learn = createLearnStore(join(root, 'learn'))
    await expect(learn.saveSettings({ reasoningEffort: 'high' })).rejects.toMatchObject({ code: 'ESYMLINK' })
    await expect(learn.addReading({ kind: 'section', source: 'literature', docId: 'invented', from: 1, to: 2, words: 20, seconds: 10, lookups: 0, sessionId: 's' })).rejects.toMatchObject({ code: 'ESYMLINK' })
    expect(readdirSync(join(root, 'other'))).toEqual([])
  })
})

describe('reading records', () => {
  const section = { kind: 'section', source: 'literature', docId: 'future-work', from: 1, to: 8, words: 427, seconds: 123.4, lookups: 3, sessionId: 'r-test' }
  it('preserves free reading alongside sections across reopening, skipping invalid kinds', async () => {
    const learn = store()
    await learn.addReading(section)
    await learn.addReading({ ...section, kind: 'free', to: 12, sessionId: 'r-free' })
    appendFileSync(join(learn.directory, 'reading.jsonl'), JSON.stringify({ ...section, kind: 'other', at: new Date().toISOString() }) + '\n')
    expect((await createLearnStore(learn.directory).records()).reading.map((record) => [record.kind, record.to])).toEqual([['section', 8], ['free', 12]])
  })
  it('accepts shape without a catalog lookup, appends on disk and skips bad lines on reopen', async () => {
    const learn = store()
    expect((await learn.records()).reading).toEqual([])
    const saved = await learn.addReading({ ...section, at: 'untrusted', extra: 1 })
    expect(saved).toEqual({ ...section, at: expect.any(String) })
    expect(Number.isFinite(Date.parse(saved.at))).toBe(true)
    appendFileSync(join(learn.directory, 'reading.jsonl'), 'null\n{}\n{"broken"\n')
    appendFileSync(join(learn.directory, 'reading.jsonl'), `${JSON.stringify({ ...section, at: 'bad-date' })}\n`)
    await learn.addReading({ ...section, from: 9, to: 9, lookups: 0 })
    const reopened = await createLearnStore(learn.directory).records()
    expect(reopened.reading).toHaveLength(2)
    expect(reopened.reading[0]).toEqual(saved)
    expect(reopened.reading[1]).toMatchObject({ from: 9, to: 9, lookups: 0 })
    expect(readFileSync(join(learn.directory, 'reading.jsonl'), 'utf8')).toContain('future-work')
  })
  it.each([
    null, [], {}, ...Object.entries({ kind: 'other', source: 'cahiers', docId: '', sessionId: ' ', from: 0, to: 0, words: 0, seconds: 0, lookups: -1 }).map(([key, value]) => ({ ...section, [key]: value })),
    { ...section, from: 4, to: 3 }, { ...section, to: 1.5 }, { ...section, lookups: 1.5 }, { ...section, words: '3' }, { ...section, seconds: Infinity },
    { ...section, docId: 'x'.repeat(81) }, { ...section, sessionId: 'x'.repeat(81) },
  ])('rejects invalid reading shape %#', async (record) => {
    expect(() => validateReading(record)).toThrow()
    await expect(store().addReading(record)).rejects.toThrow()
  })
})

describe('explanation flags', () => {
  it.each(['explain:../settings', `explain:${'a'.repeat(63)}`, `explain:${'a'.repeat(64)}.json`, `explain:${'z'.repeat(64)}`])('rejects invalid cache identifiers %s', async (itemId) => {
    await expect(store().addFlag({ itemId })).rejects.toThrow('题目或讲解编号无效')
  })
  it('does not report success or write a flag when the cache cannot be removed', async () => {
    const learn = store()
    const key = 'a'.repeat(64)
    mkdirSync(join(learn.directory, 'explanations', `${key}.json`), { recursive: true })
    await expect(learn.addFlag({ itemId: `explain:${key}` })).rejects.toThrow('缓存没有清除')
    expect((await learn.records()).flags).toEqual([])
  })
})

describe('listening records', () => {
  const input = { kind: 'blind', sourceId: 'future-source', episodeId: 'https://example.test/episode/1', title: 'Une histoire', correct: 4, total: 5, seconds: 190.5, replayed: true, sessionId: 'l-test' }
  it('persists the optional daily-entry identity without inferring it for old records', async () => {
    const learn = store()
    await learn.addListening(input)
    await learn.addListening({ ...input, sessionId: 'daily', dailyPractice: true })
    const saved = (await createLearnStore(learn.directory).records()).listening
    expect(saved[0]).not.toHaveProperty('dailyPractice')
    expect(saved[1]).toMatchObject({ sessionId: 'daily', dailyPractice: true })
    for (const dailyPractice of ['true', 1, null, {}]) expect(() => validateListening({ ...input, dailyPractice })).toThrow('每日盲听入口标记无效')
  })
  it('persists gap counts while retaining pre-v2 records without invented counts', async () => {
    const learn = store()
    await learn.addListening(input)
    const saved = await learn.addListening({ ...input, gaps: 4, gapsCorrect: 3, sessionId: 'l-v2' })
    expect(saved).toMatchObject({ gaps: 4, gapsCorrect: 3, total: 5, correct: 4 })
    const reopened = (await createLearnStore(learn.directory).records()).listening
    expect(reopened).toHaveLength(2)
    expect(reopened[0]).not.toHaveProperty('gaps')
    expect(reopened[1]).toEqual(saved)
  })
  it.each([
    { gaps: -1, gapsCorrect: 0 }, { gaps: 6, gapsCorrect: 3 }, { gaps: 3.5, gapsCorrect: 3 },
    { gaps: '4', gapsCorrect: 3 }, { gaps: 4 }, { gapsCorrect: 3 }, { gaps: 4, gapsCorrect: -1 },
    { gaps: 4, gapsCorrect: 5 }, { gaps: 4, gapsCorrect: 3.5 }, { gaps: 4, gapsCorrect: 2 },
  ])('rejects inconsistent gap count shapes %#', (counts) => {
    expect(() => validateListening({ ...input, ...counts })).toThrow()
  })
  it('validates shape without a catalog lookup, saves only fields and reads back from disk', async () => {
    const learn = store()
    expect((await learn.records()).listening).toEqual([])
    const saved = await learn.addListening({ ...input, at: 'untrusted', transcript: 'never save' })
    expect(saved).toEqual({ ...input, at: expect.any(String) })
    expect(Number.isFinite(Date.parse(saved.at))).toBe(true)
    const raw = readFileSync(join(learn.directory, 'listening.jsonl'), 'utf8')
    expect(raw).not.toContain('never save')
    appendFileSync(join(learn.directory, 'listening.jsonl'), 'null\n{}\n{"broken"\n')
    appendFileSync(join(learn.directory, 'listening.jsonl'), `${JSON.stringify({ ...input, at: 'bad-date' })}\n`)
    await learn.addListening({ ...input, replayed: false, correct: 0, sessionId: 'l-other' })
    const reopened = await createLearnStore(learn.directory).records()
    expect(reopened.listening).toHaveLength(2)
    expect(reopened.listening[0]).toEqual(saved)
    expect(reopened.listening[1]).toMatchObject({ replayed: false, correct: 0 })
  })
  it.each([
    null, [], {}, ...Object.entries({ kind: 'dictation', sourceId: '', episodeId: ' ', title: '', sessionId: ' ', correct: -1, total: 0, seconds: 0, replayed: 1 }).map(([key, value]) => ({ ...input, [key]: value })),
    { ...input, correct: 6 }, { ...input, correct: 1.5 }, { ...input, total: 5.5 }, { ...input, seconds: Infinity }, { ...input, seconds: '1' }, { ...input, episodeId: 'x'.repeat(2001) },
  ])('rejects malformed listening input %#', async (record) => {
    expect(() => validateListening(record)).toThrow()
    await expect(store().addListening(record)).rejects.toThrow()
  })
})

describe('writing records', () => {
  const piece = { kind: 'piece', mode: 'daily', sujetId: 'future-subject', text: 'Je suis allé.', words: 3, seconds: 35, provider: 'deepseek', sessionId: 'w-test',
    corrections: [{ original: 'allé', corrected: 'allée', type: 'accord', explanationZh: '主语是女性。', accepted: true }],
    structure: { problematique: false, arguments: 1, exemples: false, connecteurs: [], conclusion: false, adviceZh: '补一个例子。' } }
  it('persists both modes and decisions, validates shape without requiring bundled subjects', async () => {
    const learn = store()
    expect((await learn.records()).writing).toEqual([])
    const saved = await learn.addWriting({ ...piece, at: 'untrusted', ignored: true })
    await learn.addWriting({ ...piece, mode: 'exam', provider: 'codex', sessionId: 'w-exam', corrections: [{ ...piece.corrections[0], accepted: false }] })
    expect(saved).toEqual({ ...piece, at: expect.any(String) })
    expect((await createLearnStore(learn.directory).records()).writing).toHaveLength(2)
    expect(readFileSync(join(learn.directory, 'writing.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
  })
  it('keeps a piece whose redo ran on Claude, and reads it back', async () => {
    const learn = store()
    await learn.addWriting({ ...piece, provider: 'claude', sessionId: 'w-claude' })
    expect((await createLearnStore(learn.directory).records()).writing).toMatchObject([{ provider: 'claude', sessionId: 'w-claude' }])
  })
  it('accepts a 6000-character piece and zero corrections', async () => {
    const learn = store()
    await learn.addWriting({ ...piece, text: 'a'.repeat(6000), corrections: [] })
    expect((await learn.records()).writing[0].text).toHaveLength(6000)
  })
  it.each([
    null, {}, { kind: 'speech' }, { mode: 'today' }, { provider: 'other' }, { text: 'a'.repeat(6001) }, { text: '' },
    { seconds: -1 }, { words: 1.5 }, { sessionId: '' }, { corrections: {} },
    { corrections: [{ original: 'x', corrected: 'y', type: 'accord', explanationZh: '错', accepted: undefined }] },
    { structure: { problematique: false, arguments: -1, exemples: false, connecteurs: [], conclusion: false, adviceZh: 'x' } },
  ])('rejects malformed writing fields %j', async (changes) => {
    await expect(store().addWriting(changes === null ? null : { ...piece, ...changes, ...(Object.keys(changes).length === 0 ? { text: undefined } : {}) })).rejects.toThrow()
  })
  it('skips damaged records and reads correction attempts with safe IDs', async () => {
    const learn = store()
    await learn.addWriting(piece)
    appendFileSync(join(learn.directory, 'writing.jsonl'), 'null\n{}\n{"broken"\n')
    appendFileSync(join(learn.directory, 'writing.jsonl'), `${JSON.stringify({ ...piece, at: 'invalid' })}\n`)
    expect((await learn.records()).writing).toHaveLength(1)
    const attempt = { itemId: 'wc-abcdef012345', answer: 'a'.repeat(301), correct: true, ms: 100, kind: 'first', sessionId: 's' }
    await learn.addAttempt(attempt)
    expect((await createLearnStore(learn.directory).records()).attempts[0]).toMatchObject(attempt)
    for (const itemId of ['wc-ABCDEF012345', 'wc-../file', 'wc-é', 'wc_x', 12345]) await expect(learn.addAttempt({ ...attempt, itemId })).rejects.toThrow('题目编号无效')
  })
})

describe('debate and retell records', () => {
  const structure = { position: true, positionFr: 'Je suis pour.', arguments: [{ summaryZh: '一个论点', evidenceFr: '原话', hasExample: false }], conclusion: false, connecteurs: [], adviceZh: '再举个例子。' }
  const debate = { kind: 'debate', documentId: 'future-document', seconds: 125, transcript: 'Je suis pour.', recognized: 'ok', structure,
    followUps: [{ questionFr: 'Pourquoi ?', answerTranscript: 'Parce que…' }], sessionId: 's-test' }
  const retell = { kind: 'retell', source: 'literature', sourceId: 'future-document:2-8', rounds: [240, 120, 90], sessionId: 'f-retell-test' }
  it('roundtrips debate and retell records, stripping audio and unknown nested data', async () => {
    const learn = store()
    expect((await learn.records()).speaking).toEqual([])
    await learn.addSpeaking({ ...debate, audio: 'must not persist', structure: { ...structure, audio: 'no' }, followUps: [{ ...debate.followUps[0], audio: 'no' }] })
    await learn.addFluency({ ...retell, audio: 'must not persist' })
    const reopened = await createLearnStore(learn.directory).records()
    expect(reopened.speaking.map(({ at, ...record }) => record)).toEqual([debate])
    expect(reopened.fluency.map(({ at, ...record }) => record)).toEqual([retell])
    expect(readFileSync(join(learn.directory, 'speaking.jsonl'), 'utf8')).not.toContain('audio')
    expect(readFileSync(join(learn.directory, 'fluency.jsonl'), 'utf8')).not.toContain('audio')
  })
  it('keeps record-only attempts explicit, without inventing a recognition rating or analysis', async () => {
    const learn = store()
    await learn.addSpeaking({ ...debate, transcript: '', recognized: null, structure: null, followUps: [] })
    expect((await learn.records()).speaking[0]).toMatchObject({ recognized: null, structure: null, followUps: [] })
  })
  it('persists typed statements and follow-ups with zero recording time and no recognition rating', async () => {
    const learn = store()
    const typed = { ...debate, seconds: 0, recognized: null, followUps: [
      ...debate.followUps, { questionFr: 'Un exemple ?', answerTranscript: 'Hier au cinéma.' },
    ] }
    await learn.addSpeaking(typed)
    const reopened = await createLearnStore(learn.directory).records()
    expect(reopened.speaking.map(({ at, ...record }) => record)).toEqual([typed])
  })
  it('bounds transcripts and validates structure shape without checking the catalog or quote meaning', async () => {
    const learn = store()
    await learn.addSpeaking({ ...debate, transcript: 'x'.repeat(6000) })
    for (const change of [{ kind: 'other' }, { seconds: 241 }, { seconds: NaN }, { transcript: 'x'.repeat(6001) }, { recognized: 'unknown' }, { recognized: undefined }, { sessionId: ' ' },
      { structure: {} }, { structure: { ...structure, arguments: [{ hasExample: 'yes' }] } }, { followUps: [null] }, { followUps: [debate.followUps[0], debate.followUps[0], debate.followUps[0]] }]) {
      await expect(learn.addSpeaking({ ...debate, ...change })).rejects.toThrow()
    }
    appendFileSync(join(learn.directory, 'speaking.jsonl'), 'null\n{}\n{"broken"\n')
    appendFileSync(join(learn.directory, 'speaking.jsonl'), JSON.stringify({ ...debate, at: 'not-a-date' }) + '\n')
    expect((await createLearnStore(learn.directory).records()).speaking).toHaveLength(1)
  })
  it('requires exactly three finite round times within 4/3/2 limits, with future source IDs allowed', async () => {
    const learn = store()
    await learn.addFluency({ ...retell, source: 'speaking', rounds: [0, 180, 120] })
    for (const change of [{ rounds: [] }, { rounds: [1, 2] }, { rounds: [241, 180, 120] }, { rounds: [240, 181, 120] }, { rounds: [240, 180, 121] }, { rounds: [1, Infinity, 2] }, { rounds: [1, '2', 3] }, { source: 'other' }, { sourceId: '' }]) {
      await expect(learn.addFluency({ ...retell, ...change })).rejects.toThrow()
    }
  })
  it('persists optional Gemini audio analysis on shadow, reread, retell and speaking records while keeping old records readable', async () => {
    const learn = store()
    const analysis = {
      transcript: 'Bonjour tout le monde.',
      wordsPerMinute: 118,
      pauses: { count: 1, longestSeconds: 0.9, fillers: ['euh'] },
      pronunciation: [{ word: 'monde', heard: 'mon', expected: 'mɔ̃d', noteZh: '词尾 d 要发出来。' }],
      referenceDiffs: [{ kind: 'omitted', expected: 'aujourd’hui', actual: '' }],
      suggestionsZh: ['放慢词尾辅音，清晰收尾。'],
      model: 'gemini-4-carbon',
      analyzedAt: '2026-12-09T12:00:00.000Z',
    }
    const speakingAnalysis = { ...analysis, referenceDiffs: null }
    await learn.addFluency({ kind: 'shadow', textId: 'f-01', sentences: 3, seconds: 25, sessionId: 'f-shadow', audioAnalyses: [{ sentenceIndex: 0, analysis }] })
    await learn.addFluency({ kind: 'reread', textId: 'f-01', rep: 1, seconds: 40, words: 70, sessionId: 'f-reread' })
    const attached = await learn.attachFluencyAudioAnalysis('f-reread', 1, analysis)
    expect(attached.audioAnalysis).toEqual(analysis)
    await learn.addFluency({ ...retell, sessionId: 'f-retell-a', audioAnalyses: [{ round: 2, analysis: speakingAnalysis }] })
    await learn.addSpeaking({ ...debate, sessionId: 's-a', audioAnalysis: speakingAnalysis, followUps: [{ ...debate.followUps[0], audioAnalysis: speakingAnalysis }] })
    // Old records without audio analysis remain valid alongside analyzed ones.
    await learn.addFluency({ ...retell, sessionId: 'f-retell-old' })
    await learn.addSpeaking({ ...debate, sessionId: 's-old' })
    // Malformed attachment line is ignored without losing records.
    appendFileSync(join(learn.directory, 'fluency-audio-analyses.jsonl'), '{"broken"\n{"sessionId":"f-reread","rep":1,"audioAnalysis":{}}\n')

    const reopened = await createLearnStore(learn.directory).records()
    expect(reopened.fluency.find((r) => r.sessionId === 'f-shadow')?.audioAnalyses).toEqual([{ sentenceIndex: 0, analysis }])
    expect(reopened.fluency.find((r) => r.sessionId === 'f-reread')?.audioAnalysis).toEqual(analysis)
    expect(reopened.fluency.find((r) => r.sessionId === 'f-retell-a')?.audioAnalyses).toEqual([{ round: 2, analysis: speakingAnalysis }])
    expect(reopened.fluency.find((r) => r.sessionId === 'f-retell-old')).not.toHaveProperty('audioAnalyses')
    expect(reopened.speaking.find((r) => r.sessionId === 's-a')).toMatchObject({ audioAnalysis: speakingAnalysis, followUps: [{ ...debate.followUps[0], audioAnalysis: speakingAnalysis }] })
    expect(reopened.speaking.find((r) => r.sessionId === 's-old')).not.toHaveProperty('audioAnalysis')

    await expect(learn.attachFluencyAudioAnalysis('missing', 1, analysis)).rejects.toThrow('朗读记录不存在')
    await expect(learn.addFluency({ kind: 'shadow', textId: 'f-01', sentences: 2, seconds: 10, sessionId: 'bad', audioAnalyses: [{ sentenceIndex: 2, analysis }] })).rejects.toThrow('跟读录音分析无效')
    await expect(learn.addFluency({ ...retell, audioAnalyses: [{ round: 4, analysis: speakingAnalysis }] })).rejects.toThrow('复述录音分析无效')
    await expect(learn.addSpeaking({ ...debate, audioAnalysis: { ...speakingAnalysis, wordsPerMinute: 'fast' } })).rejects.toThrow('陈述录音分析无效')
  })
})

describe('a record the page sends again', () => {
  it('is written once per clientId, the stored row answering every copy; a bad id is refused', async () => {
    const learn = store()
    const attempt = { itemId: 'g1-001', answer: 'remplacer', correct: true, ms: 4200, kind: 'first', sessionId: 's1', clientId: 'retry-0001-abcd' }
    const [first, again] = await Promise.all([learn.addAttempt(attempt), learn.addAttempt(attempt)])
    expect(again).toEqual(first)
    expect(await learn.addAttempt(attempt)).toEqual(first)
    await learn.addFlag({ itemId: 'g1-001', note: 'x', clientId: 'flag-0001-abcd' })
    await learn.addFlag({ itemId: 'g1-001', note: 'x', clientId: 'flag-0001-abcd' })
    const reading = { kind: 'free', source: 'literature', docId: 'conte', sessionId: 'r1', from: 1, to: 2, words: 40, seconds: 30, lookups: 0, clientId: 'read-0001-abcd' }
    await learn.addReading(reading); await learn.addReading(reading)
    const records = await learn.records()
    expect(records.attempts).toHaveLength(1)
    expect(records.flags).toHaveLength(1)
    expect(records.reading).toHaveLength(1)
    await expect(learn.addAttempt({ ...attempt, clientId: '../x' })).rejects.toThrow('记录编号无效')
    // Without a clientId nothing changes: each call is a new row.
    const { clientId: _id, ...plain } = attempt
    await learn.addAttempt(plain); await learn.addAttempt(plain)
    expect((await learn.records()).attempts).toHaveLength(3)
  })

  it('keeps its clientId when the records are read back, so the page still recognizes it after a reload', async () => {
    const learn = store()
    const sent = (kind) => `${kind}-0001-abcd`
    await learn.addFluency({ kind: 'reread', textId: 'f-01', rep: 1, seconds: 30, words: 40, sessionId: 'f1', clientId: sent('fluency') })
    await learn.addReading({ kind: 'free', source: 'literature', docId: 'conte', sessionId: 'r1', from: 1, to: 2, words: 40, seconds: 30, lookups: 0, clientId: sent('reading') })
    const records = await learn.records()
    expect(records.fluency[0].clientId).toBe(sent('fluency'))
    expect(records.reading[0].clientId).toBe(sent('reading'))
  })
})

describe('a round completion sent right behind its last answer', () => {
  it('is checked and written under the same lock as the answers, once per clientId', async () => {
    const learn = store()
    const answer = (n) => ({ kind: 'conjugation', verb: 'aller', tense: 'passé composé', person: 'ils', gender: 'f', answer: 'elles sont allées', correct: true, ms: 1500, sessionId: 'f-round', clientId: `answer-000${n}-abcd` })
    for (let n = 0; n < 9; n++) await learn.addFluency(answer(n))
    const done = { kind: 'round-complete', sessionId: 'f-round', count: 10, clientId: 'round-0001-abcd' }
    const [last, round, again] = await Promise.all([learn.addFluency(answer(9)), learn.addFluency(done), learn.addFluency(done)])
    expect(last.kind).toBe('conjugation')
    expect(again).toEqual(round)
    expect((await learn.records()).fluency.filter((record) => record.kind === 'round-complete')).toHaveLength(1)
  })
})
