import { db, type ParcoursDatabase } from '@/db/db'
import { lessonById, nextLessonId, type PathLesson } from '@/data/parcoursPath'
import { addLocalDays, toLocalISODate } from '@/lib/dates'
import { createId } from '@/lib/ids'
import { findSuspectSpots, phoneticKey, SPEAKING_RULES } from '../../server/speakingRules.mjs'
import type { CarryItem, SeanceMode, SeanceRecord, SeanceStep, SeanceVariation, SpeakingTake, SpeechSegment, SuspectSpot } from '@/types/seance'

export const AUDIO_RETENTION_DAYS = 30
const MAX_VARIATIONS = { full: 4, short: 2 } as const

export function stepsFor(record: Pick<SeanceRecord, 'recall'>): SeanceStep[] {
  return record.recall.length ? ['recall', 'input', 'speak', 'correct', 'vary', 'keep'] : ['input', 'speak', 'correct', 'vary', 'keep']
}

export const STEP_LABELS: Record<SeanceStep, string> = {
  recall: '回想', input: '输入', speak: '开口', correct: '纠正', vary: '变式', keep: '留一句',
}

export const STEP_MINUTES: Record<SeanceMode, Record<SeanceStep, number>> = {
  full: { recall: 3, input: 8, speak: 10, correct: 6, vary: 5, keep: 3 },
  short: { recall: 1, input: 3, speak: 4, correct: 3, vary: 3, keep: 1 },
}

export function nextStep(record: SeanceRecord): SeanceStep | undefined {
  const steps = stepsFor(record)
  return steps[steps.indexOf(record.step) + 1]
}

async function completedLessonIds(database: ParcoursDatabase): Promise<Set<string>> {
  const done = await database.seances.where('completedAt').above('').toArray()
  return new Set(done.map((record) => record.lessonId))
}

export async function dueCarryItems(today = toLocalISODate(), database: ParcoursDatabase = db): Promise<CarryItem[]> {
  const items = await database.carryItems.where('dueOn').belowOrEqual(today).toArray()
  return items.filter((item) => !item.archivedAt).sort((left, right) => left.dueOn.localeCompare(right.dueOn))
}

export async function openSeance(database: ParcoursDatabase = db): Promise<SeanceRecord | undefined> {
  const open = await database.seances.filter((record) => !record.completedAt).toArray()
  return open.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
}

export async function upcomingLesson(database: ParcoursDatabase = db): Promise<PathLesson> {
  return lessonById(nextLessonId(await completedLessonIds(database)))!
}

export async function startSeance(mode: SeanceMode, now = new Date(), database: ParcoursDatabase = db): Promise<SeanceRecord> {
  const existing = await openSeance(database)
  if (existing) return existing
  const lesson = await upcomingLesson(database)
  const due = (await dueCarryItems(toLocalISODate(now), database)).slice(0, mode === 'full' ? 2 : 1)
  const timestamp = now.toISOString()
  const record: SeanceRecord = {
    id: createId('seance'), lessonId: lesson.id, mode, step: due.length ? 'recall' : 'input',
    startedAt: timestamp, updatedAt: timestamp, skipped: [],
    recall: due.map((item) => ({ carryId: item.id, text: item.text, cueZh: item.cueZh })),
    chunkIds: lesson.chunks.map((chunk) => chunk.id),
    takes: [], followUps: [], corrections: [], variations: [],
  }
  await database.seances.add(record)
  return record
}

export async function updateSeance(id: string, change: Partial<SeanceRecord>, database: ParcoursDatabase = db): Promise<void> {
  await database.seances.update(id, { ...change, updatedAt: new Date().toISOString() })
}

export async function advance(record: SeanceRecord, options: { skip?: boolean } = {}, database: ParcoursDatabase = db): Promise<void> {
  const step = nextStep(record)
  const skipped = options.skip ? [...new Set([...record.skipped, record.step])] : record.skipped
  if (!step) {
    await updateSeance(record.id, { completedAt: new Date().toISOString(), skipped }, database)
    return
  }
  await updateSeance(record.id, { step, skipped }, database)
}

/** Builds a take from a transcription and marks forms Whisper may have normalised. */
export function buildTake(input: {
  role: SpeakingTake['role']; question: string; segments: { text: string; t0Ms: number; t1Ms: number }[]
  durationMs: number; voicedMs: number; pauseCount: number; pauseRatio: number; modelId?: string; audioId?: string
}): SpeakingTake {
  const segments: SpeechSegment[] = input.segments.map((segment) => ({ heard: segment.text, t0Ms: segment.t0Ms, t1Ms: segment.t1Ms }))
  const suspects: SuspectSpot[] = segments.flatMap((segment, segmentIndex) => findSuspectSpots(segment.heard)
    .map(({ ruleId, heard, alternative }) => ({ segmentIndex, ruleId, heard, alternative })))
  return {
    id: createId('take'), role: input.role, question: input.question, createdAt: new Date().toISOString(),
    durationMs: input.durationMs, voicedMs: input.voicedMs, pauseCount: input.pauseCount, pauseRatio: input.pauseRatio,
    modelId: input.modelId, segments, suspects, audioId: input.audioId,
  }
}

/** The text the learner says she actually produced, with suspect choices applied. */
export function confirmedText(take: SpeakingTake, segmentIndex: number): string {
  const segment = take.segments[segmentIndex]
  let text = segment.confirmed ?? segment.heard
  if (segment.confirmed === undefined) {
    for (const spot of take.suspects.filter((item) => item.segmentIndex === segmentIndex && item.choice === 'alternative')) {
      text = text.replace(spot.heard, spot.alternative)
    }
  }
  return text
}

export function takeIsConfirmed(take: SpeakingTake): boolean {
  return take.segments.every((segment) => segment.confirmed !== undefined)
    && take.suspects.every((spot) => spot.choice !== undefined)
}

function normalizeTyped(value: string): string {
  return value.normalize('NFC').replace(/[’`]/gu, '\'').replace(/\s+/gu, ' ').replace(/[.!?。]+$/u, '').trim().toLocaleLowerCase('fr')
}

export function buildVariations(record: SeanceRecord, lesson: PathLesson): SeanceVariation[] {
  const errorRules = [...new Set(record.corrections.filter((item) => item.kind === 'error' && item.ruleId).map((item) => item.ruleId!))]
  const limit = MAX_VARIATIONS[record.mode]
  const items: SeanceVariation[] = []
  const add = (item: { ruleId?: string; prompt: string; answer: string; accept?: string[]; why?: string }) => {
    if (items.length >= limit || items.some((existing) => existing.prompt === item.prompt)) return
    items.push({ id: createId('variation'), ruleId: item.ruleId, prompt: item.prompt, answer: item.answer, accept: [...(item.accept ?? [])], why: item.why })
  }
  // This lesson's own situation first, the learner's own errors before the rest.
  const practice = lesson.practice ?? []
  for (const item of practice.filter((entry) => errorRules.includes(entry.ruleId))) add(item)
  // Her errors from today also get the generic drills for that rule.
  for (let round = 0; round < 4; round += 1) {
    for (const ruleId of errorRules) {
      const seed = SPEAKING_RULES[ruleId as keyof typeof SPEAKING_RULES]?.seeds[round]
      if (seed) add({ ruleId, ...seed })
    }
  }
  for (const item of practice) add(item)
  for (let round = 0; round < 4; round += 1) {
    for (const ruleId of lesson.focus) {
      const seed = SPEAKING_RULES[ruleId as keyof typeof SPEAKING_RULES]?.seeds[round]
      if (seed) add({ ruleId, ...seed })
    }
  }
  return items
}

export function checkVariation(item: SeanceVariation, response: string): boolean {
  const given = normalizeTyped(response)
  return [item.answer, ...item.accept].some((answer) => normalizeTyped(answer) === given)
}

function phoneticWords(value: string): string[] {
  return value.split(/[\s,.;:!?«»"()]+/u).filter(Boolean).map(phoneticKey)
}

/** Word-level similarity on spoken forms, 0–1. */
export function spokenSimilarity(target: string, spoken: string): number {
  const left = phoneticWords(target)
  const right = phoneticWords(spoken)
  if (!left.length) return 0
  const table = Array.from({ length: left.length + 1 }, (_, i) => Array.from({ length: right.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      table[i][j] = Math.min(table[i - 1][j] + 1, table[i][j - 1] + 1, table[i - 1][j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1))
    }
  }
  // Extra words around the target are fine: only score the target's coverage.
  let best = Infinity
  for (let j = 0; j <= right.length; j += 1) best = Math.min(best, table[left.length][j])
  return Math.max(0, 1 - best / left.length)
}

export async function recordRecall(carryId: string, spoken: string, today = toLocalISODate(), database: ParcoursDatabase = db): Promise<'pass' | 'miss'> {
  const item = await database.carryItems.get(carryId)
  if (!item) return 'miss'
  const result: 'pass' | 'miss' = spokenSimilarity(item.text, spoken) >= 0.8 ? 'pass' : 'miss'
  const history = [...item.history, { on: today, result, spoken }]
  if (result === 'miss') {
    await database.carryItems.update(carryId, { passes: 0, dueOn: addLocalDays(today, 1), history })
    return result
  }
  const newDay = item.lastPassedOn !== today
  const passes = newDay ? item.passes + 1 : item.passes
  await database.carryItems.update(carryId, {
    passes, lastPassedOn: today, history,
    dueOn: addLocalDays(today, passes >= 2 ? 7 : 2),
    ...(passes >= 2 ? { archivedAt: new Date().toISOString() } : {}),
  })
  return result
}

export async function keepSentence(record: SeanceRecord, text: string, cueZh: string, ruleId?: string, database: ParcoursDatabase = db): Promise<CarryItem> {
  const today = toLocalISODate()
  const item: CarryItem = {
    id: createId('carry'), text: text.trim(), cueZh: cueZh.trim(), ruleId, sourceSeanceId: record.id,
    createdAt: new Date().toISOString(), dueOn: addLocalDays(today, 1), passes: 0, history: [],
  }
  await database.transaction('rw', database.carryItems, database.seances, async () => {
    await database.carryItems.add(item)
    await database.seances.update(record.id, { kept: { text: item.text, carryId: item.id }, updatedAt: new Date().toISOString() })
  })
  return item
}

export async function storeAudio(seanceId: string, blob: Blob, database: ParcoursDatabase = db): Promise<string> {
  const id = createId('audio')
  await database.seanceAudio.add({ id, seanceId, createdAt: new Date().toISOString(), keep: false, blob })
  return id
}

export async function purgeExpiredAudio(now = new Date(), database: ParcoursDatabase = db): Promise<number> {
  const cutoff = new Date(now.getTime() - AUDIO_RETENTION_DAYS * 86_400_000).toISOString()
  const expired = await database.seanceAudio.where('createdAt').below(cutoff).filter((audio) => !audio.keep).primaryKeys()
  await database.seanceAudio.bulkDelete(expired)
  return expired.length
}

export interface MishearingHint {
  said: string
  heard: string
}

function tokens(value: string): string[] {
  return value.split(/\s+/u).map((word) => word.replace(/^[«"“(]+|[»"”).,;:!?]+$/gu, '')).filter(Boolean)
}

/**
 * Where the learner corrected the machine transcript, the recogniser heard
 * something else: a pronunciation clue (never scored). Word-level LCS diff.
 */
export function mishearingHints(heard: string, confirmed: string): MishearingHint[] {
  const left = tokens(heard)
  const right = tokens(confirmed)
  const same = (a: string, b: string) => a.toLocaleLowerCase('fr') === b.toLocaleLowerCase('fr')
  const table = Array.from({ length: left.length + 1 }, () => new Array<number>(right.length + 1).fill(0))
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      table[i][j] = same(left[i], right[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const hints: MishearingHint[] = []
  let heardRun: string[] = []
  let saidRun: string[] = []
  const flush = () => {
    // Only substitutions are clues; words she added or the recogniser invented alone are not.
    if (heardRun.length && saidRun.length && heardRun.length <= 4 && saidRun.length <= 4) hints.push({ said: saidRun.join(' '), heard: heardRun.join(' ') })
    heardRun = []
    saidRun = []
  }
  let i = 0
  let j = 0
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && same(left[i], right[j])) { flush(); i += 1; j += 1 }
    // On ties consume the recogniser's words first, so a repeated word aligns with its later occurrence.
    else if (i < left.length && (j >= right.length || table[i + 1][j] >= table[i][j + 1])) { heardRun.push(left[i]); i += 1 }
    else { saidRun.push(right[j]); j += 1 }
  }
  flush()
  return hints
}
