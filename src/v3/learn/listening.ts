import { localDate } from './schedule'
import type { ListeningRecord, ListeningRetell, ReadingRecord } from './types'
import type { SourceRef } from '../../learn/sourceRef.mjs'
import type { MainlineLevel } from '../../learn/mainline.mjs'

export interface BlindListening {
  source: { id: string; name: string; minutes: number; levelRange?: string }
  episode: { id: string; title: string; pageUrl: string; audioUrl: string; publishedAt: string; duration: string }
  textbook?: string
  media?: string
  sourceRef?: SourceRef
  dictation?: boolean
  gist?: boolean
  listenOnly?: boolean
  accuracy?: string
  level?: MainlineLevel
  levelSource?: 'programme' | 'unit'
  lastResult?: { at: string; correct: number; total: number }
}
export interface ListeningBook { id: string; title: string; units: { unit: string | null; title: string; tracks: BlindListening[] }[] }
export interface ListeningGist {
  kind: 'gist'
  focus?: 'gist' | 'detail'
  question: string
  options: [string, string, string]
  answer: number
  evidence: string
  explanationZh: string
}
export interface ListeningGap {
  kind: 'gap'
  sentence: string
  answer: string
  evidence: string
  explanationZh: string
}
export interface ListeningDiscrimination extends Omit<ListeningGist, 'kind' | 'question' | 'focus'> {
  kind: 'discrimination'; sentence: string
}
export interface ListeningSentence {
  kind: 'sentence'; answer: string; evidence: string; cue: string; explanationZh: string
}
export interface ListeningPoint {
  id: string; summaryZh: string; evidence: string[]; positions: { start: number; end: number }[]
}
export interface ListeningRetellFeedback {
  id: string; points: NonNullable<ListeningRetell['points']>; warnings: string[]
  items: { pointId: string; status: 'covered' | 'partial' | 'missed' | 'wrong'; quote: string; explanationZh: string }[]
}
export const RETELL_LABELS = { covered: '说到了', partial: '说了一部分', missed: '漏了', wrong: '听错了' }
export const isListeningChoice = (q: ListeningQuestion): q is ListeningGist | ListeningDiscrimination => q.kind === 'gist' || q.kind === 'discrimination'
export type ListeningQuestion = ListeningGist | ListeningGap | ListeningDiscrimination | ListeningSentence
export interface ListeningQuestions {
  material?: BlindListening
  questions: ListeningQuestion[]; filtered: boolean; level?: MainlineLevel
  listenOnly?: boolean
  retellComparison?: boolean
  levelSource?: 'programme' | 'unit'; points?: ListeningPoint[]; warnings?: string[]; promptVersion?: string
  transcript?: { text: string; accuracy: string }; transcriptVersion?: string; cacheKey?: string
}

export const listeningPlayLimit = (level: string) => level === 'B1' ? 3 : level === 'B2' ? 2 : Infinity
export const textbookListeningUrl = (book: string, media: string, context: Record<string, string> = {}) =>
  `/listening?${new URLSearchParams({ textbook: book, media, ...context })}`

/** Recent per-session means; old rows without a level/count never invent observations. */
export function listeningByLevel(records: ListeningRecord[], now = new Date()) {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13).getTime()
  const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
  return (['A1', 'A2', 'B1', 'B2'] as const).map((level) => {
    const recent = records.filter((r) => r.level === level && Date.parse(r.at) >= cutoff && Date.parse(r.at) <= now.getTime())
    return { level, count: recent.length,
      gist: mean(recent.flatMap((r) => r.comprehension ? r.comprehension.total ? [r.comprehension.correct / r.comprehension.total] : [] : r.gaps !== undefined && r.total > r.gaps ? [(r.correct - (r.gapsCorrect ?? 0)) / (r.total - r.gaps)] : [])),
      dictation: mean(recent.flatMap((r) => r.gaps ? [(r.gapsCorrect ?? 0) / r.gaps] : [])),
      plays: mean(recent.flatMap((r) => r.playCount === undefined ? [] : [r.playCount])) }
  }).filter((summary) => summary.count)
}

const normalizeGap = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('fr').replace(/['ʼ]/gu, '’')
const gapLetters = (value: string) => normalizeGap(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/’/gu, '')
export function gradeListeningGap(answer: string, response: string) {
  if (normalizeGap(answer) === normalizeGap(response)) return { correct: true, nearMiss: false }
  return { correct: false, nearMiss: Boolean(response.trim()) && gapLetters(answer) === gapLetters(response) }
}
export function gradeListeningAnswer(question: ListeningQuestion, response: number | string) {
  return isListeningChoice(question)
    ? { correct: response === question.answer, nearMiss: false }
    : typeof response === 'string' ? question.kind === 'sentence' ? gradeListeningSentence(question.answer, response) : gradeListeningGap(question.answer, response) : { correct: false, nearMiss: false }
}
export interface DictationWord {
  kind: 'equal' | 'wrong' | 'missing' | 'extra'; expected?: string; actual?: string
}
// NFKC folds compatibility characters and retains accents; all punctuation (including elisions/hyphens) is a separator.
export const dictationWords = (text: string) => text.normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
export function gradeListeningSentence(answer: string, response: string) {
  const expected = dictationWords(answer), actual = dictationWords(response)
  const same = (a: string, b: string) => a.toLocaleLowerCase('fr') === b.toLocaleLowerCase('fr')
  const distance = Array.from({ length: expected.length + 1 }, () => Array<number>(actual.length + 1).fill(0))
  for (let i = 0; i <= expected.length; i++) distance[i][0] = 2 * i
  for (let j = 0; j <= actual.length; j++) distance[0][j] = 2 * j
  for (let i = 1; i <= expected.length; i++) for (let j = 1; j <= actual.length; j++) {
    distance[i][j] = Math.min(distance[i - 1][j] + 2, distance[i][j - 1] + 2, distance[i - 1][j - 1] + (same(expected[i - 1], actual[j - 1]) ? 0 : 3))
  }
  const words: DictationWord[] = []
  let i = expected.length, j = actual.length
  while (i || j) {
    if (i && j && distance[i][j] === distance[i - 1][j - 1] + (same(expected[i - 1], actual[j - 1]) ? 0 : 3)) {
      words.unshift({ kind: same(expected[i - 1], actual[j - 1]) ? 'equal' : 'wrong', expected: expected[--i], actual: actual[--j] })
    } else if (i && distance[i][j] === distance[i - 1][j] + 2) words.unshift({ kind: 'missing', expected: expected[--i] })
    else words.unshift({ kind: 'extra', actual: actual[--j] })
  }
  return { correct: distance[expected.length][actual.length] === 0, nearMiss: false, words,
    correctWords: words.filter((w) => w.kind === 'equal').length, totalWords: expected.length }
}
export const LISTENING_CATEGORIES = [
  { kind: 'gist', label: '理解' }, { kind: 'discrimination', label: '听辨' },
  { kind: 'gap', label: '挖空' }, { kind: 'sentence', label: '整句' },
] as const
function categoryLine(questions: ListeningQuestion[], counted: (index: number) => boolean) {
  return LISTENING_CATEGORIES.flatMap(({ kind, label }) => {
    const total = questions.filter((q) => q.kind === kind).length
    return total ? [`${label} ${questions.filter((q, i) => q.kind === kind && counted(i)).length}/${total}`] : []
  }).join(' · ')
}
export const listeningCategoryProgress = (questions: ListeningQuestion[], answered: number) => categoryLine(questions, (i) => i < answered)
export const listeningCategoryResults = (questions: ListeningQuestion[], responses: (number | string)[]) => categoryLine(questions, (i) => gradeListeningAnswer(questions[i], responses[i]).correct)
export function listeningRecordCategories(record: ListeningRecord) {
  return [record.comprehension, record.discrimination, record.gaps === undefined ? undefined : { total: record.gaps, correct: record.gapsCorrect ?? 0 }, record.sentenceDictation]
    .flatMap((count, i) => count?.total ? [`${LISTENING_CATEGORIES[i].label} ${count.correct}/${count.total}`] : []).join(' · ')
}
export const listeningResultUrl = (sessionId: string) => `/listening?${new URLSearchParams({ result: sessionId })}`

export const LISTENING_NAMES: Record<string, string> = {
  'rfi-mots-actualite': 'Les mots de l’actualité', 'rfi-nouvelles-12-bis': 'Des nouvelles du 12 bis',
  'rfi-un-mot': 'Un mot, une histoire', 'rfi-la-puce': 'La Puce à l’oreille', 'rfi-journal-facile': 'Journal en français facile',
}
export function todayInput(reading: ReadingRecord[], listening: ListeningRecord[], now = new Date()): 'reading' | 'listening' {
  const latest = (records: { at: string }[]) => records.reduce((at, record) => Math.max(at, Date.parse(record.at) || 0), 0)
  const read = latest(reading)
  const heard = latest(listening)
  const today = localDate(now)
  // Keep the day's latest result visible after returning; rotate on the next day.
  if (read && localDate(new Date(read)) === today || heard && localDate(new Date(heard)) === today) return read > heard ? 'reading' : 'listening'
  return read < heard ? 'reading' : 'listening'
}
export function listeningTotals(records: ListeningRecord[]) {
  return records.reduce((sum, record) => ({ total: sum.total + record.total, correct: sum.correct + record.correct }), { total: 0, correct: 0 })
}
export function dailyListening(records: ListeningRecord[], now = new Date()) {
  return Array.from({ length: 14 }, (_, index) => {
    const day = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - index))
    return { day, ...listeningTotals(records.filter((record) => localDate(record.at) === day)) }
  }).filter((day) => day.total > 0)
}

/** Merge overlapping evidence ranges so the exact transcript is never duplicated. */
export function transcriptParts(transcript: string, evidence: string[]) {
  const ranges = evidence.flatMap((quote, index) => {
    if (!quote) return []
    const matches: { start: number; end: number; numbers: number[] }[] = []
    for (let start = transcript.indexOf(quote); start !== -1; start = transcript.indexOf(quote, start + quote.length)) matches.push({ start, end: start + quote.length, numbers: [index + 1] })
    return matches
  }).sort((a, b) => a.start - b.start)
  const merged: typeof ranges = []
  for (const range of ranges) {
    const last = merged.at(-1)
    if (last && range.start < last.end) {
      last.end = Math.max(last.end, range.end)
      last.numbers = [...new Set([...last.numbers, ...range.numbers])].sort((a, b) => a - b)
    }
    else merged.push({ ...range })
  }
  const parts: { text: string; marked: boolean; numbers: number[] }[] = []
  let offset = 0
  for (const range of merged) {
    if (range.start > offset) parts.push({ text: transcript.slice(offset, range.start), marked: false, numbers: [] })
    parts.push({ text: transcript.slice(range.start, range.end), marked: true, numbers: range.numbers })
    offset = range.end
  }
  if (offset < transcript.length) parts.push({ text: transcript.slice(offset), marked: false, numbers: [] })
  return parts
}
