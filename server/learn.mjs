// Learning records of the new app: answers, flagged items and settings.
//
// They live as plain files in the app's support folder, apart from the old
// app's IndexedDB archive and its mirror, so the old records are never read or
// rewritten. Answers and flags are append-only lines; settings are one JSON file.
import { readPruningDecisions } from './pruning-store.mjs'
import { createMaterialAttemptsStore } from './materialAttempts.mjs'
import { readTaskEvents } from './taskStore.mjs'
import { isGenerationService } from './generationPreferences.mjs'
import { isVoiceService } from './voicePreferences.mjs'
import { readFile, rm } from 'node:fs/promises'
import { appendLineSafe as appendFile, damagedFiles, ensureDirectory, readJsonTolerant, serialized, writeFileAtomic } from './safeFiles.mjs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWordsStore } from './words.mjs'
import { TENSES } from '../src/learn/conjugation.mjs'
import { CORRECTION_TYPES, validStructure } from './writingText.mjs'
import { copyDebateStructure, validDebateStructure } from './speakingShape.mjs'
import { copyAudioAnalysis, validAudioAnalysis } from './audioAnalysisShape.mjs'
import { sourceRef } from '../src/learn/sourceRef.mjs'
import { dayOf, validMainlineHistory } from '../src/learn/coreSession.mjs'
import { START_LEVELS } from '../src/learn/mainline.mjs'
import { CHUNK_DAILY_NEW, newChunkCount, validChunkId, validChunkSource } from '../src/learn/chunks.mjs'
import { lookupHistory, planWordReviews, validLookupEvent, validWordReviewEntry, wordReviewView } from '../src/learn/wordReviews.mjs'
import { normalizeLemma } from '../src/learn/words.mjs'
const chunkWrites = new Map()
const wordReviewWrites = new Map()
const PERSONS = ['je', 'tu', 'il', 'nous', 'vous', 'ils']
const FLUENCY_TENSES = TENSES

export class LearnError extends Error {
  constructor(message, statusCode = 400) {
    super(message)
    this.statusCode = statusCode
  }
}

export const DAILY_MINUTES = [15, 25, 35]
export const DEFAULT_SETTINGS = {}

/**
 * Only the Mac app writes to the learner's folder (the trial's HOME is its own
 * profile). Dev servers, previews and tests use a temporary folder unless one
 * is named explicitly, so they can never touch real records.
 */
export function learnDirectory(env = process.env) {
  if (env.PARCOURS_LEARN_DIR) return env.PARCOURS_LEARN_DIR
  if (env.PARCOURS_MAC_APP === '1') return join(homedir(), 'Library', 'Application Support', 'Parcours', 'learn')
  return join(tmpdir(), 'parcours-learn-dev')
}

const ITEM_ID = /^[a-z0-9][a-z0-9-]{1,40}$/u
const EXPLANATION_ID = /^explain:([a-f0-9]{64})$/u
const text = (value, field, limit, { optional = false } = {}) => {
  if (value === undefined && optional) return undefined
  if (typeof value !== 'string' || value.length > limit) throw new LearnError(`${field}无效。`)
  return value
}

async function readLines(path) {
  let raw
  try { raw = await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return []; throw error }
  // A line cut short by a crash is skipped rather than failing every read.
  return raw.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)] } catch { return [] } })
}

const number = (value, field, min, max, integer = false) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new LearnError(`${field}无效。`)
  }
  return value
}

function learningContext(payload) {
  const context = {}
  if (payload.sourceRef !== undefined) {
    try { context.sourceRef = sourceRef(payload.sourceRef) } catch { throw new LearnError('学习出处无效。') }
  }
  if (payload.unitRef !== undefined) {
    try { context.unitRef = sourceRef(payload.unitRef) } catch { throw new LearnError('单元出处无效。') }
  }
  if (payload.activityId !== undefined) {
    context.activityId = text(payload.activityId, '任务编号', 160)
    if (!context.activityId.trim() || !context.sourceRef) throw new LearnError('任务需要学习出处。')
  }
  return context
}

const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/u
/** The page's own id for one record (records.tsx's retry queue); optional. */
/** The id a stored row was sent with (appendOnce): kept when the row is read back, so the page still recognizes it after a reload. */
const sentAs = (row) => (typeof row?.clientId === 'string' && CLIENT_ID.test(row.clientId) ? { clientId: row.clientId } : {})

export function clientIdOf(payload) {
  const id = payload?.clientId
  if (id === undefined) return undefined
  if (typeof id !== 'string' || !CLIENT_ID.test(id)) throw new LearnError('记录编号无效。')
  return id
}

export function validateFluency(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new LearnError('流利度记录无效。')
  const sessionId = text(payload.sessionId, '练习编号', 80)
  if (!sessionId.trim()) throw new LearnError('练习编号无效。')
  const base = { kind: payload.kind, sessionId, ...learningContext(payload) }
  if (payload.kind === 'chunk') {
    if (!validChunkId(payload.chunkId) || !validChunkSource(payload.source)) throw new LearnError('语块编号或出处无效。')
    if (['right', 'inTime', 'retry'].some((key) => typeof payload[key] !== 'boolean')) throw new LearnError('语块判分无效。')
    const answer = text(payload.answer, '答案', 300)
    if (!answer.trim()) throw new LearnError('答案无效。')
    const ms = number(payload.ms, '用时', 0, 86_400_000, true), limitMs = number(payload.limitMs, '限时', 4000, 49_000, true)
    if (payload.inTime !== (ms <= limitMs)) throw new LearnError('语块用时与判分不符。')
    const source = payload.source.kind === 'connecteur' ? { kind: 'connecteur', group: payload.source.group }
      : { kind: 'textbook', bookId: payload.source.bookId, unit: payload.source.unit, ...(payload.source.page === undefined ? {} : { page: payload.source.page }) }
    return { ...base, chunkId: payload.chunkId, source, answer, right: payload.right, inTime: payload.inTime, retry: payload.retry, ms, limitMs }
  }
  if (payload.kind === 'round-complete') return { ...base, count: number(payload.count, '一轮题数', 10, 10, true) }
  if (payload.kind === 'conjugation') {
    const verb = text(payload.verb, '动词', 200)
    if (!verb.trim()) throw new LearnError('动词无效。')
    if (!FLUENCY_TENSES.includes(payload.tense)) throw new LearnError('时态无效。')
    if (!PERSONS.includes(payload.person)) throw new LearnError('人称无效。')
    if (payload.gender !== undefined && !['m', 'f'].includes(payload.gender)) throw new LearnError('性别无效。')
    if (typeof payload.correct !== 'boolean') throw new LearnError('缺少对错。')
    const answer = text(payload.answer, '答案', 300)
    if (!answer.trim()) throw new LearnError('答案无效。')
    return { ...base, verb, tense: payload.tense, person: payload.person,
      ...(payload.gender === undefined ? {} : { gender: payload.gender }),
      answer, correct: payload.correct, ms: number(payload.ms, '用时', 0, 86_400_000, true) }
  }
  if (payload.kind === 'retell') {
    if (!['literature', 'speaking', 'textbook'].includes(payload.source)) throw new LearnError('复述来源无效。')
    const sourceId = text(payload.sourceId, '复述内容编号', 200)
    if (!sourceId.trim() || !Array.isArray(payload.rounds) || payload.rounds.length !== 3) throw new LearnError('复述记录需要三轮用时。')
    let audioAnalyses
    if (payload.audioAnalyses !== undefined) {
      if (!Array.isArray(payload.audioAnalyses) || payload.audioAnalyses.length > 3) throw new LearnError('复述录音分析无效。')
      const seen = new Set()
      audioAnalyses = payload.audioAnalyses.map((entry) => {
        if (!entry || typeof entry !== 'object' || ![1, 2, 3].includes(entry.round) || seen.has(entry.round) || !validAudioAnalysis(entry.analysis)) {
          throw new LearnError('复述录音分析无效。')
        }
        seen.add(entry.round)
        return { round: entry.round, analysis: copyAudioAnalysis(entry.analysis) }
      })
    }
    return { ...base, source: payload.source, sourceId, rounds: payload.rounds.map((seconds, index) => number(seconds, '复述用时', 0, [240, 180, 120][index])),
      ...(audioAnalyses !== undefined ? { audioAnalyses } : {}) }
  }
  if (!['shadow', 'reread'].includes(payload.kind)) throw new LearnError('流利度类型无效。')
  if (typeof payload.textId !== 'string' || !/^f-\d{2,3}$/u.test(payload.textId)) throw new LearnError('短文编号无效。')
  const seconds = number(payload.seconds, '用时', 0.001, 86_400)
  if (payload.kind === 'shadow') {
    const sentences = number(payload.sentences, '句数', 1, 500, true)
    let audioAnalyses
    if (payload.audioAnalyses !== undefined) {
      if (!Array.isArray(payload.audioAnalyses) || payload.audioAnalyses.length > sentences) throw new LearnError('跟读录音分析无效。')
      const seen = new Set()
      audioAnalyses = payload.audioAnalyses.map((entry) => {
        if (!entry || typeof entry !== 'object' || !Number.isInteger(entry.sentenceIndex)
          || entry.sentenceIndex < 0 || entry.sentenceIndex >= sentences || seen.has(entry.sentenceIndex) || !validAudioAnalysis(entry.analysis)) {
          throw new LearnError('跟读录音分析无效。')
        }
        seen.add(entry.sentenceIndex)
        return { sentenceIndex: entry.sentenceIndex, analysis: copyAudioAnalysis(entry.analysis) }
      })
    }
    return { ...base, textId: payload.textId, seconds, sentences, ...(audioAnalyses !== undefined ? { audioAnalyses } : {}) }
  }
  let audioAnalysis
  if (payload.audioAnalysis !== undefined) {
    if (!validAudioAnalysis(payload.audioAnalysis)) throw new LearnError('朗读录音分析无效。')
    audioAnalysis = copyAudioAnalysis(payload.audioAnalysis)
  }
  return { ...base, textId: payload.textId, seconds,
    rep: number(payload.rep, '遍数', 1, 3, true), words: number(payload.words, '词数', 1, 5000, true),
    ...(audioAnalysis !== undefined ? { audioAnalysis } : {}) }
}

/** Paragraph numbers are one-based and inclusive; validate shape, not the bundled catalog. */
export function validateReading(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !['section', 'free'].includes(payload.kind) || payload.source !== 'literature') throw new LearnError('阅读记录无效。')
  const docId = text(payload.docId, '文本编号', 80)
  const sessionId = text(payload.sessionId, '阅读编号', 80)
  if (!docId.trim() || !sessionId.trim()) throw new LearnError('阅读编号或文本编号无效。')
  const from = number(payload.from, '起始段落', 1, 1_000_000, true)
  const to = number(payload.to, '结束段落', from, 1_000_000, true)
  return { ...learningContext(payload), kind: payload.kind, source: 'literature', docId, from, to,
    words: number(payload.words, '词数', 1, 1_000_000, true),
    seconds: number(payload.seconds, '用时', 0.001, 86_400),
    lookups: number(payload.lookups, '查词次数', 0, 1_000_000, true), sessionId }
}

/** Only shape is checked; programme catalog changes must not invalidate old records. */
export function validateListeningRetell(retell) {
  if (!retell || !['spoken', 'typed', 'skipped'].includes(retell.mode)) throw new LearnError('复述方式无效。')
  if (retell.mode === 'skipped') {
    if (['text', 'seconds', 'points', 'feedbackId'].some((key) => retell[key] !== undefined)) throw new LearnError('跳过复述不能带反馈。')
    return { mode: 'skipped' }
  }
  const value = { mode: retell.mode, text: text(retell.text, '复述文字', 6000) }
  if (!value.text.trim()) throw new LearnError('复述文字不能为空。')
  if (retell.seconds !== undefined) value.seconds = number(retell.seconds, '复述用时', 0, 86_400)
  if (retell.points !== undefined || retell.feedbackId !== undefined) {
    if (!/^[a-f0-9]{64}$/u.test(retell.feedbackId ?? '') || !retell.points) throw new LearnError('复述反馈编号无效。')
    value.feedbackId = retell.feedbackId
    value.points = Object.fromEntries(['covered', 'partial', 'missed', 'wrong'].map((key) => [key, number(retell.points[key], '复述要点数量', 0, 8, true)]))
    const total = Object.values(value.points).reduce((a, b) => a + b, 0)
    // RFI has 4–8 points; short textbook tracks may have as few as 1.
    if (total < 1 || total > 8) throw new LearnError('复述要点总数无效。')
  }
  return value
}

export function validateListening(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.kind !== 'blind') throw new LearnError('听力记录无效。')
  const fields = {}
  for (const [key, label, limit] of [['sourceId', '节目编号', 80], ['episodeId', '期数编号', 2000], ['title', '节目标题', 500], ['sessionId', '练习编号', 80]]) {
    fields[key] = text(payload[key], label, limit)
    if (!fields[key].trim()) throw new LearnError(`${label}无效。`)
  }
  const total = number(payload.total, '题数', 1, 100, true)
  const correct = number(payload.correct, '答对题数', 0, total, true)
  const gapCounts = {}
  // Older choice-only records stay readable without inventing gap statistics.
  if (payload.gaps !== undefined || payload.gapsCorrect !== undefined) {
    gapCounts.gaps = number(payload.gaps, '填空题数', 0, total, true)
    gapCounts.gapsCorrect = number(payload.gapsCorrect, '填空答对题数', 0, Math.min(gapCounts.gaps, correct), true)
    if (correct - gapCounts.gapsCorrect > total - gapCounts.gaps) throw new LearnError('填空答对题数无效。')
  }
  if (typeof payload.replayed !== 'boolean') throw new LearnError('重听记录无效。')
  const metrics = {}
  if (payload.dailyPractice !== undefined) {
    if (typeof payload.dailyPractice !== 'boolean') throw new LearnError('每日盲听入口标记无效。')
    metrics.dailyPractice = payload.dailyPractice
  }
  if (payload.questionMode !== undefined) {
    if (!['redo', 'new'].includes(payload.questionMode)) throw new LearnError('题组来源无效。')
    metrics.questionMode = payload.questionMode
  }
  if (payload.retellComparison !== undefined) {
    if (typeof payload.retellComparison !== 'boolean') throw new LearnError('复述对照标记无效。')
    metrics.retellComparison = payload.retellComparison
  }
  if (payload.questionCacheKey !== undefined) {
    if (!/^[a-f0-9]{64}$/u.test(payload.questionCacheKey)) throw new LearnError('听力题目缓存编号无效。')
    metrics.questionCacheKey = payload.questionCacheKey
  }
  if (payload.levelSource !== undefined) {
    if (!['programme', 'unit'].includes(payload.levelSource) || !payload.level) throw new LearnError('听力等级来源无效。')
    metrics.levelSource = payload.levelSource
  }
  if (payload.retell !== undefined) metrics.retell = validateListeningRetell(payload.retell)
  const categories = ['comprehension', 'discrimination', 'sentenceDictation']
  if (categories.some((key) => payload[key] !== undefined)) {
    for (const key of categories) {
      const count = number(payload[key]?.total, '分类题数', 0, total, true)
      metrics[key] = { total: count, correct: number(payload[key]?.correct, '分类答对数', 0, count, true) }
    }
    if (categories.reduce((n, key) => n + metrics[key].total, gapCounts.gaps ?? 0) !== total
      || categories.reduce((n, key) => n + metrics[key].correct, gapCounts.gapsCorrect ?? 0) !== correct) throw new LearnError('各类题目数量与总数不符。')
  }
  if (payload.responses !== undefined) {
    if (!Array.isArray(payload.responses) || payload.responses.length !== total
      || !payload.responses.every((value) => typeof value === 'string' ? value.length <= 6000 : Number.isInteger(value) && value >= 0 && value <= 2)) throw new LearnError('逐题答案的长度或类型无效。')
    // The cached pipeline orders comprehension, discrimination, gaps, then sentences.
    if (metrics.comprehension) {
      const choices = metrics.comprehension.total + metrics.discrimination.total
      if (!payload.responses.every((value, index) => typeof value === (index < choices ? 'number' : 'string'))) throw new LearnError('逐题答案类型与题型不符。')
    }
    metrics.responses = [...payload.responses]
  }
  if (payload.level !== undefined || payload.playCount !== undefined) {
    if (!['A1', 'A2', 'B1', 'B2'].includes(payload.level)) throw new LearnError('盲听等级无效。')
    metrics.level = payload.level
    metrics.playCount = number(payload.playCount, '播放次数', 0, 100_000, true)
    if (payload.transcriptVersion !== undefined) metrics.transcriptVersion = text(payload.transcriptVersion, '原文版本', 100)
    if (payload.itemId !== undefined) metrics.itemId = text(payload.itemId, '材料编号', 300)
  }
  return { ...learningContext(payload), kind: 'blind', ...fields, correct, total, ...gapCounts,
    ...metrics, seconds: number(payload.seconds, '用时', 0.001, 86_400), replayed: payload.replayed }
}

/** A lookup: the lemma the translation gave, the form as selected, its sentence and where it was. */
export function validateLookup(payload) {
  if (!payload || typeof payload !== 'object') throw new LearnError('查词记录无效。')
  const lemma = normalizeLemma(text(payload.lemma, '原形', 200)), form = text(payload.form, '词形', 800).trim()
  if (!lemma || !form) throw new LearnError('查词记录无效。')
  const optional = (key, label, max) => payload[key] === undefined ? {} : { [key]: text(payload[key], label, max) }
  return { lemma, form, ...optional('context', '出处句子', 1800), ...optional('source', '来源', 300),
    ...optional('partOfSpeech', '词性', 40), ...optional('gender', '阴阳性', 20), ...optional('meaningZh', '释义', 500),
    ...learningContext({ sourceRef: payload.sourceRef }) }
}

/** Writing records validate shape only, so old subjects remain readable. `provider` is any service 设置 offers (a redo
    runs on the chosen one, Claude included). */
export function validateWriting(payload) {
  if (!payload || payload.kind !== 'piece' || !['daily', 'exam', 'material'].includes(payload.mode) || !isGenerationService(payload.provider)) throw new LearnError('写作记录无效。')
  const fields = {}
  for (const [key, label, limit] of [['sujetId', '题目编号', 80], ['sessionId', '写作编号', 80], ['text', '习作', 6000]]) {
    fields[key] = text(payload[key], label, limit)
    if (!fields[key].trim()) throw new LearnError(`${label}无效。`)
  }
  if (!Array.isArray(payload.corrections) || !validStructure(payload.structure)) throw new LearnError('批改记录无效。')
  const corrections = payload.corrections.map((entry) => {
    if (!entry || !CORRECTION_TYPES.includes(entry.type) || typeof entry.accepted !== 'boolean') throw new LearnError('修改的选择或类型无效。')
    const original = text(entry.original, '原文片段', 6000)
    const corrected = text(entry.corrected, '改法', 6000)
    const explanationZh = text(entry.explanationZh, '解释', 6000)
    if (!original.trim() || !corrected.trim()) throw new LearnError('修改片段不能为空。')
    return { original, corrected, explanationZh, type: entry.type, accepted: entry.accepted }
  })
  const { problematique, arguments: argumentsCount, exemples, connecteurs, conclusion, adviceZh } = payload.structure
  return { ...learningContext(payload), kind: 'piece', mode: payload.mode, ...fields, provider: payload.provider, corrections,
    words: number(payload.words, '词数', 0, 6000, true), seconds: number(payload.seconds, '用时', 0, 86_400),
    structure: { problematique, arguments: argumentsCount, exemples, connecteurs, conclusion, adviceZh } }
}

/** No catalog lookup or model checks here; absent analysis is stored explicitly. */
export function validateSpeaking(payload) {
  if (!payload || payload.kind !== 'debate' || !['ok', 'poor', null].includes(payload.recognized)) throw new LearnError('答辩记录无效。')
  const documentId = text(payload.documentId, '材料编号', 80)
  const sessionId = text(payload.sessionId, '练习编号', 80)
  const transcript = text(payload.transcript, '陈述', 6000)
  if (!documentId.trim() || !sessionId.trim()) throw new LearnError('答辩编号无效。')
  if (payload.structure !== null && !validDebateStructure(payload.structure)) throw new LearnError('答辩结构无效。')
  let audioAnalysis
  if (payload.audioAnalysis !== undefined) {
    if (!validAudioAnalysis(payload.audioAnalysis)) throw new LearnError('陈述录音分析无效。')
    audioAnalysis = copyAudioAnalysis(payload.audioAnalysis)
  }
  if (!Array.isArray(payload.followUps) || payload.followUps.length > 2) throw new LearnError('答辩追问无效。')
  const followUps = payload.followUps.map((item) => {
    const questionFr = text(item?.questionFr, '追问', 6000)
    if (!questionFr.trim()) throw new LearnError('追问不能为空。')
    let followUpAnalysis
    if (item.audioAnalysis !== undefined) {
      if (!validAudioAnalysis(item.audioAnalysis)) throw new LearnError('追问录音分析无效。')
      followUpAnalysis = copyAudioAnalysis(item.audioAnalysis)
    }
    return { questionFr, answerTranscript: text(item.answerTranscript, '回答', 6000), ...(followUpAnalysis !== undefined ? { audioAnalysis: followUpAnalysis } : {}) }
  })
  return { ...learningContext(payload), kind: 'debate', documentId, seconds: number(payload.seconds, '陈述用时', 0, 240), transcript,
    recognized: payload.recognized, structure: payload.structure === null ? null : copyDebateStructure(payload.structure),
    ...(audioAnalysis !== undefined ? { audioAnalysis } : {}), followUps, sessionId }
}

export function createLearnStore(directory = learnDirectory(), { now = () => new Date() } = {}) {
  const materialStore = createMaterialAttemptsStore(directory)
  const wordsStore = createWordsStore(directory)
  const paths = {
    attempts: join(directory, 'attempts.jsonl'),
    flags: join(directory, 'flags.jsonl'),
    settings: join(directory, 'settings.json'),
    fluency: join(directory, 'fluency.jsonl'),
    fluencyAudioAnalyses: join(directory, 'fluency-audio-analyses.jsonl'),
    reading: join(directory, 'reading.jsonl'),
    listening: join(directory, 'listening.jsonl'),
    listeningRetells: join(directory, 'listening-retells.jsonl'),
    writing: join(directory, 'writing.jsonl'),
    speaking: join(directory, 'speaking.jsonl'),
    wordReviews: join(directory, 'word-reviews.jsonl'),
    // 查两次进复习: every lookup (翻译 on a word), saved to the library or not. In the learn folder, so it is backed up with it.
    lookups: join(directory, 'lookups.jsonl'),
  }
  // Every write below goes through ensureDirectory / appendFileSafe: a link anywhere on the way is refused (safeFiles.mjs).
  const ready = () => ensureDirectory(directory)

  const lookupEvents = async () => (await readLines(paths.lookups)).filter(validLookupEvent)
  /** The queue with each entry's word; a word deleted later drops out. */
  async function wordReviews(entries) {
    entries ??= (await readLines(paths.wordReviews)).filter(validWordReviewEntry)
    if (!entries.length) return []
    const byId = new Map((await wordsStore.words().catch(() => [])).map((word) => [word.id, word]))
    const events = await lookupEvents()
    const seen = new Set()
    return entries.flatMap((entry) => seen.has(entry.wordId) || !seen.add(entry.wordId) ? [] : wordReviewView(entry, byId.get(entry.wordId), events) ?? [])
  }
  /** 查两次进复习: queue the words looked up twice that are not queued yet (wordReviews.mjs), one
      writer at a time. Reading the records never writes; this runs when a word is saved and
      when the app loads its records (index.mjs), which is also how an old profile's words join. */
  function syncWordReviews() {
    const operation = (wordReviewWrites.get(paths.wordReviews) ?? Promise.resolve()).then(async () => {
      const entries = (await readLines(paths.wordReviews)).filter(validWordReviewEntry)
      const at = now()
      const added = planWordReviews(await wordsStore.words(), entries, dayOf(at.toISOString()), { at: at.toISOString(), lookups: await lookupEvents() })
      if (added.length) {
        await ready()
        await appendFile(paths.wordReviews, added.map((entry) => `${JSON.stringify(entry)}\n`).join(''))
      }
      return wordReviews([...entries, ...added])
    })
    const settled = operation.catch(() => {})
    wordReviewWrites.set(paths.wordReviews, settled)
    void settled.then(() => { if (wordReviewWrites.get(paths.wordReviews) === settled) wordReviewWrites.delete(paths.wordReviews) })
    return operation
  }

  /** A damaged settings.json reads as the defaults (its copy is kept beside it), so the records still load. */
  /**
   * A record the page sends again (its retry queue, records.tsx) carries the same `clientId`: written once,
   * and the stored row is answered to every later copy. Without one the record is appended as before.
   */
  function appendOnce(path, record, clientId) {
    if (!clientId) return ready().then(() => appendFile(path, `${JSON.stringify(record)}\n`)).then(() => record)
    // In the lock before anything is awaited: records reach it in the order they were sent.
    return serialized(`learn-once\0${path}`, async () => {
      await ready()
      const previous = (await readLines(path)).find((row) => row?.clientId === clientId)
      if (previous) return previous
      const stored = { ...record, clientId }
      await appendFile(path, `${JSON.stringify(stored)}\n`)
      return stored
    })
  }

  async function settings() {
    return { ...DEFAULT_SETTINGS, ...await readJsonTolerant(paths.settings, {}) }
  }

  return {
    directory,
    ...wordsStore,
    /** A lookup saved from a reader may be the word's second: queue it at once, so the margin can say so. */
    async addWord(payload) {
      const word = await wordsStore.addWord(payload)
      await syncWordReviews().catch(() => undefined)
      return word
    },
    syncWordReviews,
    /** Every lookup is recorded, saved or not. A word's second lookup (lookupHistory: another place or another day)
        files it in the library from its lookups, so it can join the review queue as w-<word id>. */
    async addLookup(payload) {
      const event = { ...validateLookup(payload), at: now().toISOString() }
      await ready()
      await appendFile(paths.lookups, `${JSON.stringify(event)}\n`)
      const events = (await lookupEvents()).filter((entry) => normalizeLemma(entry.lemma) === event.lemma)
      const saved = (await wordsStore.words()).find((word) => word.lemma === event.lemma)
      const lookups = lookupHistory(saved ?? { lemma: event.lemma, forms: [] }, events).length
      if (!saved && lookups >= 2) {
        const latest = events.at(-1) ?? event
        await wordsStore.addWord({ lemma: event.lemma, partOfSpeech: latest.partOfSpeech ?? '', gender: latest.gender ?? '', meaningZh: latest.meaningZh ?? '',
          forms: events.map(({ form, context, source, sourceRef, at }) => ({ form, context: context ?? '', source: source ?? '', at, ...(sourceRef ? { sourceRef } : {}) })) })
      }
      const reviews = await syncWordReviews().catch(() => [])
      return { lookups, review: reviews.find((review) => review.lemma === event.lemma) }
    },
    ...materialStore,
    settings,
    flags: () => readLines(paths.flags),
    async records() {
      const fluency = (await readLines(paths.fluency)).flatMap((record) => {
        try {
          const clean = validateFluency(record)
          if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) return []
          return [{ ...clean, at: record.at, ...sentAs(record) }]
        } catch { return [] }
      })
      // Audio analysis run after a reread rep was saved is an append-only attachment.
      // It never rewrites old fluency rows or changes their practice timestamp.
      for (const patch of await readLines(paths.fluencyAudioAnalyses)) {
        if (typeof patch?.sessionId !== 'string' || !Number.isInteger(patch?.rep) || !validAudioAnalysis(patch?.audioAnalysis)) continue
        const row = fluency.find((record) => record.kind === 'reread' && record.sessionId === patch.sessionId && record.rep === patch.rep)
        if (row) row.audioAnalysis = copyAudioAnalysis(patch.audioAnalysis)
      }
      const reading = (await readLines(paths.reading)).flatMap((record) => {
        try {
          const clean = validateReading(record)
          if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) return []
          return [{ ...clean, at: record.at, ...sentAs(record) }]
        } catch { return [] }
      })
      const listening = (await readLines(paths.listening)).flatMap((record) => {
        try {
          const clean = validateListening(record)
          if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) return []
          return [{ ...clean, at: record.at, ...sentAs(record) }]
        } catch { return [] }
      })
      // Feedback arriving/retried after submission is an append-only attachment.
      // It never rewrites old listening rows or changes their practice timestamp.
      for (const patch of await readLines(paths.listeningRetells)) {
        const row = listening.find((record) => record.sessionId === patch.sessionId)
        if (!row || !row.retell || row.retell.mode === 'skipped') continue
        try {
          const retell = validateListeningRetell(patch.retell)
          if (retell.text === row.retell.text && retell.mode === row.retell.mode) row.retell = retell
        } catch { /* Ignore incomplete attachments without losing the base result. */ }
      }
      const writing = (await readLines(paths.writing)).flatMap((record) => {
        try {
          const clean = validateWriting(record)
          if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) return []
          return [{ ...clean, at: record.at, ...sentAs(record) }]
        } catch { return [] }
      })
      const speaking = (await readLines(paths.speaking)).flatMap((record) => {
        try {
          const clean = validateSpeaking(record)
          if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) return []
          return [{ ...clean, at: record.at, ...sentAs(record) }]
        } catch { return [] }
      })
      return { directory, tasks: await readTaskEvents(directory), pruning: await readPruningDecisions(directory), materialAttempts: await materialStore.materialAttempts().catch(() => []), settings: await settings(), attempts: await readLines(paths.attempts), flags: await readLines(paths.flags), fluency, reading, listening, writing, speaking,
        textbook: (await readLines(join(directory, 'textbook.jsonl'))).filter((r) => r?.type === 'page-view' && r.sourceRef?.id && Number.isInteger(r.sourceRef.page)),
        mainline: validMainlineHistory(await readLines(join(directory, 'mainline.jsonl'))), wordReviews: await wordReviews(),
        // Files found unreadable and kept beside themselves (safeFiles.mjs): 设置 › 学习记录 says so.
        damagedFiles: await damagedFiles(directory) }
    },
    async addSpeaking(payload) {
      const clientId = clientIdOf(payload)
      const record = { ...validateSpeaking(payload), at: new Date().toISOString() }
      await ready()
      return appendOnce(paths.speaking, record, clientId)
    },
    async addWriting(payload) {
      const clientId = clientIdOf(payload)
      const record = { ...validateWriting(payload), at: new Date().toISOString() }
      await ready()
      return appendOnce(paths.writing, record, clientId)
    },
    async addListening(payload) {
      const clientId = clientIdOf(payload)
      const record = { ...validateListening(payload), at: new Date().toISOString() }
      await ready()
      return appendOnce(paths.listening, record, clientId)
    },
    async attachListeningRetell(sessionId, feedback) {
      text(sessionId, '练习编号', 80)
      const record = (await readLines(paths.listening)).find((row) => row.sessionId === sessionId)
      if (!record?.retell || record.retell.mode === 'skipped' || record.retell.text !== feedback.text || record.questionCacheKey !== feedback.cacheKey) throw new LearnError('复述反馈与这次练习不匹配。')
      const retell = validateListeningRetell({ ...record.retell, feedbackId: feedback.id, points: feedback.points })
      await ready()
      await appendFile(paths.listeningRetells, `${JSON.stringify({ sessionId, retell })}\n`)
      return { ...validateListening(record), at: record.at, retell }
    },
    async addReading(payload) {
      const clientId = clientIdOf(payload)
      const record = { ...validateReading(payload), at: new Date().toISOString() }
      await ready()
      return appendOnce(paths.reading, record, clientId)
    },
    async attachFluencyAudioAnalysis(sessionId, rep, analysis) {
      const id = text(sessionId, '练习编号', 80)
      if (!id.trim()) throw new LearnError('练习编号无效。')
      const repNumber = number(rep, '遍数', 1, 3, true)
      if (!validAudioAnalysis(analysis)) throw new LearnError('录音分析结果无效。')
      const record = (await readLines(paths.fluency)).find((row) => row?.kind === 'reread' && row.sessionId === id && row.rep === repNumber)
      if (!record) throw new LearnError('朗读记录不存在，无法保存录音分析。', 404)
      const audioAnalysis = copyAudioAnalysis(analysis)
      await ready()
      await appendFile(paths.fluencyAudioAnalyses, `${JSON.stringify({ sessionId: id, rep: repNumber, audioAnalysis })}\n`)
      return { ...validateFluency(record), at: record.at, ...sentAs(record), audioAnalysis }
    },
    async addFluency(payload) {
      const clientId = clientIdOf(payload)
      const record = { ...validateFluency(payload), at: new Date().toISOString() }
      if (record.kind === 'chunk') {
        // Serialize the daily introduction cap, including two windows and retried requests.
        const operation = (chunkWrites.get(paths.fluency) ?? Promise.resolve()).then(async () => {
          const lines = await readLines(paths.fluency)
          const same = clientId && lines.find((r) => r?.clientId === clientId)
          if (same) return same
          const history = lines.filter((r) => {
            try { return r?.kind === 'chunk' && Boolean(validateFluency(r)) && Number.isFinite(Date.parse(r.at)) } catch { return false }
          })
          if (!record.retry) {
            const previous = history.find((r) => !r.retry && r.chunkId === record.chunkId && r.sessionId === record.sessionId && r.activityId === record.activityId)
            if (previous) return previous
            const seen = history.some((r) => !r.retry && r.chunkId === record.chunkId)
            if (!seen && newChunkCount(history, dayOf(record.at), dayOf) >= CHUNK_DAILY_NEW) throw new LearnError('今天已练满 5 个新语块，请明天再练这个语块。', 409)
          }
          await ready()
          const stored = clientId ? { ...record, clientId } : record
          await appendFile(paths.fluency, `${JSON.stringify(stored)}\n`)
          return stored
        })
        const settled = operation.catch(() => {})
        chunkWrites.set(paths.fluency, settled)
        void settled.then(() => { if (chunkWrites.get(paths.fluency) === settled) chunkWrites.delete(paths.fluency) })
        return operation
      }
      if (record.kind === 'round-complete') {
        // Checked and written under the file's one lock (appendOnce's): a copy sent again, or answers still
        // being written, cannot slip between the check and the write.
        return serialized(`learn-once\0${paths.fluency}`, async () => {
          await ready()
          const history = await readLines(paths.fluency)
          const same = clientId && history.find((r) => r?.clientId === clientId)
          if (same) return same
          const previous = history.find((r) => r.kind === 'round-complete' && r.sessionId === record.sessionId)
          if (previous) return previous
          const answers = history.filter((r) => r.kind === 'conjugation' && r.sessionId === record.sessionId && r.activityId === record.activityId)
          if (answers.length < record.count) throw new LearnError('这一轮还没有完成 10 题。')
          const stored = clientId ? { ...record, clientId } : record
          await appendFile(paths.fluency, `${JSON.stringify(stored)}\n`)
          return stored
        })
      }
      return appendOnce(paths.fluency, record, clientId)
    },
    async addAttempt(payload = {}) {
      const clientId = clientIdOf(payload)
      if (typeof payload?.itemId !== 'string' || !ITEM_ID.test(payload.itemId)) throw new LearnError('题目编号无效。')
      if (typeof payload.correct !== 'boolean') throw new LearnError('缺少对错。')
      const ms = Number(payload.ms)
      if (!Number.isInteger(ms) || ms < 0 || ms > 3_600_000) throw new LearnError('用时无效。')
      if (!['first', 'retry'].includes(payload.kind)) throw new LearnError('作答类型无效。')
      if (payload.rotation !== undefined && (!payload.rotation || typeof payload.rotation !== 'object' || Array.isArray(payload.rotation)
        || typeof payload.rotation.forItemId !== 'string' || !ITEM_ID.test(payload.rotation.forItemId) || payload.rotation.forItemId === payload.itemId)) throw new LearnError('轮换原题编号无效。')
      const attempt = {
        ...(payload.rotation ? { rotation: { forItemId: payload.rotation.forItemId } } : {}),
        ...learningContext(payload),
        at: new Date().toISOString(),
        itemId: payload.itemId,
        answer: text(payload.answer, '答案', payload.itemId.startsWith('wc-') ? 6000 : 300),
        correct: payload.correct,
        ms,
        kind: payload.kind,
        sessionId: text(payload.sessionId, '练习编号', 80),
      }
      await ready()
      return appendOnce(paths.attempts, attempt, clientId)
    },
    async addFlag(payload = {}) {
      const clientId = clientIdOf(payload)
      const explanation = typeof payload?.itemId === 'string' ? EXPLANATION_ID.exec(payload.itemId) : null
      if (!explanation && (typeof payload?.itemId !== 'string' || !ITEM_ID.test(payload.itemId))) throw new LearnError('题目或讲解编号无效。')
      const flag = {
        at: new Date().toISOString(),
        itemId: payload.itemId,
        answer: text(payload.answer, '答案', payload.itemId.startsWith('wc-') ? 6000 : 300, { optional: true }),
        note: text(payload.note, '说明', 500, { optional: true }),
      }
      await ready()
      // Only a full SHA-256 cache name is accepted, never a client-provided path.
      if (explanation) {
        try { await rm(join(directory, 'explanations', `${explanation[1]}.json`), { force: true }) }
        catch { throw new LearnError('这一段的讲解缓存没有清除，标记未完成，请重试。', 500) }
      }
      return appendOnce(paths.flags, flag, clientId)
    },
    /** One write at a time per file, each under its own temporary name: quick changes in a row all land. */
    saveSettings(payload = {}) {
      return serialized(paths.settings, () => writeSettings(payload))
    },
  }

  async function writeSettings(payload) {
    // Read for writing: a damaged settings file is kept beside itself first, or nothing is written.
    const next = { ...DEFAULT_SETTINGS, ...await readJsonTolerant(paths.settings, {}, { forWrite: true }) }
    // Legacy dailyMinutes stays on disk unchanged; new requests cannot set it.
    if (payload.reasoningEffort !== undefined) next.reasoningEffort = text(payload.reasoningEffort, '推理强度', 20)
    if (payload.generationService !== undefined) {
      if (!isGenerationService(payload.generationService)) throw new LearnError('出题服务无效，请在设置中重新选择。')
      next.generationService = payload.generationService
    }
    // 设置 › 语音与朗读: this Mac or Google for the learner's own recordings and for clicked read-aloud (voicePreferences.mjs).
    for (const [field, label] of [['transcriptionService', '语音转写'], ['speechService', '法语朗读'], ['oralExaminerService', '口语考官']]) {
      if (payload[field] === undefined) continue
      if (!isVoiceService(payload[field])) throw new LearnError(`${label}的服务无效，请在设置中重新选择。`)
      next[field] = payload[field]
    }
    // Where the main line begins; changing it rewrites no learning record.
    if (payload.startLevel !== undefined) {
      if (!START_LEVELS.includes(payload.startLevel)) throw new LearnError('起点级别无效，请重新选择。')
      next.startLevel = payload.startLevel
    }
    // AI 侧栏's chosen service and model; null clears it. The model is checked against the service's list when a chat is sent.
    if (payload.aiChat !== undefined) {
      if (payload.aiChat === null) delete next.aiChat
      else {
        const { service, model } = payload.aiChat ?? {}
        if (typeof payload.aiChat !== 'object' || Array.isArray(payload.aiChat) || !isGenerationService(service)) throw new LearnError('AI 对话的服务无效，请重新选择。')
        if (typeof model !== 'string' || !model.trim() || model.length > 200) throw new LearnError('AI 对话的模型无效，请重新选择。')
        next.aiChat = { service, model }
      }
    }
    await ready()
    await writeFileAtomic(paths.settings, JSON.stringify(next, null, 2))
    return next
  }
}
