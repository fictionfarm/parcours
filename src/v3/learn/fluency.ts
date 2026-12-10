import { PERSONS, conjugate, withSubject, type Tense } from '@/learn/conjugation.mjs'
import textsFile from '../../../content/fluency/texts.json'
import { localDate } from './schedule'
import type { Attempt, BankItem, ConjugationCell, ConjugationRecord, FluencyRecord, RereadRecord } from './types'
import type { MainlineLevel } from '@/learn/mainline.mjs'

export const FLUENCY_VERBS = [
  'être', 'avoir', 'aller', 'faire', 'dire', 'pouvoir', 'vouloir', 'devoir', 'savoir', 'voir', 'venir', 'prendre',
  'mettre', 'partir', 'sortir', 'finir', 'parler', 'manger', 'commencer', 'acheter', 'appeler', 'lire', 'écrire', 'boire',
]
export const TENSE_LABELS: Record<Tense, string> = {
  'futur proche': '最近将来时', 'passé récent': '最近过去时',
  présent: '现在时', 'passé composé': '复合过去时', imparfait: '未完成过去时', 'futur simple': '简单将来时',
  'conditionnel présent': '条件式现在时', 'subjonctif présent': '虚拟式现在时',
  'passé simple': '简单过去时', 'plus-que-parfait': '愈过去时', 'futur antérieur': '先将来时',
  'conditionnel passé': '条件式过去时', 'subjonctif passé': '虚拟式过去时', 'impératif présent': '命令式',
}
export interface FluencyText { id: string; level: string; titleFr: string; titleZh: string; sentences: string[] }
export const TEXTS: FluencyText[] = textsFile
export type ReadingKind = 'shadow' | 'reread'
export const readingLabel = (kind: ReadingKind) => kind === 'shadow' ? '跟读' : '重复朗读'
// Elided and hyphenated forms count as one written word.
export const wordCount = (text: string) => text.match(/\p{L}+(?:[’'-]\p{L}+)*/gu)?.length ?? 0
export const wordsPerMinute = (words: number, seconds: number) => seconds > 0 ? words * 60 / seconds : 0
export const cellKey = (cell: ConjugationCell) => `${cell.verb}|${cell.tense}|${cell.person}`

export function availableTenses(attempts: Attempt[], bank: BankItem[], level: MainlineLevel = 'A1'): Tense[] {
  const allowed: Record<MainlineLevel, Tense[]> = {
    A1: ['présent'], A2: ['présent', 'passé composé', 'imparfait'],
    B1: ['présent', 'passé composé', 'imparfait', 'futur simple', 'conditionnel présent', 'subjonctif présent'],
    B2: ['présent', 'passé composé', 'imparfait', 'futur simple', 'conditionnel présent', 'subjonctif présent', 'conditionnel passé', 'subjonctif passé', 'futur antérieur'],
  }
  const seen = new Set(attempts.filter((a) => a.kind === 'first').map((a) => bank.find((i) => i.id === a.itemId)?.verb?.tense))
  return allowed[level].filter((tense) => tense === 'présent' || seen.has(tense))
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state += 0x6D2B79F5
    let value = Math.imul(state ^ state >>> 15, 1 | state)
    value ^= value + Math.imul(value ^ value >>> 7, 61 | value)
    return ((value ^ value >>> 14) >>> 0) / 4294967296
  }
}

export const cellWeight = (last?: ConjugationRecord) => !last ? 1 : !last.correct ? 4 : last.ms > 8000 ? 2 : 0.5

/** Latest answer per cell, matching the weighting rule; later correct answers clear mistakes. */
export function missedConjugations(records: FluencyRecord[]): ConjugationRecord[] {
  const latest = new Map<string, ConjugationRecord>()
  for (const record of [...records].sort((a, b) => a.at.localeCompare(b.at))) {
    if (record.kind === 'conjugation') latest.set(cellKey(record), record)
  }
  return [...latest.values()].filter((record) => {
    if (record.correct) return false
    // The store accepts future verbs by shape. Leave them on disk, but only
    // offer practice for cells this version's engine can actually answer.
    try { cellItem(record); return true } catch { return false }
  }).sort((a, b) => b.at.localeCompare(a.at))
}

export function pickCell(tenses: Tense[], records: FluencyRecord[], random: () => number, previousVerb?: string, verbs: string[] = FLUENCY_VERBS): ConjugationCell {
  const latest = new Map<string, ConjugationRecord>()
  for (const record of [...records].sort((a, b) => a.at.localeCompare(b.at))) {
    if (record.kind === 'conjugation') latest.set(cellKey(record), record)
  }
  const available = verbs.flatMap((verb) => tenses.flatMap((tense) => PERSONS
    .filter((person) => conjugate(verb, tense, person).length > 0).map((person) => ({ verb, tense, person }))))
  const others = available.filter((cell) => cell.verb !== previousVerb)
  const cells = others.length ? others : available
  if (!cells.length) throw new Error('这个动词在所选时态没有可练的变位。')
  const weights = cells.map((cell) => cellWeight(latest.get(cellKey(cell))))
  let draw = random() * weights.reduce((sum, weight) => sum + weight, 0)
  let index = 0
  while (index < cells.length - 1 && draw >= weights[index]) draw -= weights[index++]
  const cell = cells[index]
  return { ...cell, ...(['il', 'ils'].includes(cell.person) ? { gender: random() < 0.5 ? 'm' as const : 'f' as const } : {}) }
}

export function cellItem(cell: ConjugationCell): BankItem {
  const forms = conjugate(cell.verb, cell.tense, cell.person, { gender: cell.gender })
    .map((form) => cell.tense === 'impératif présent' ? form : withSubject(cell.person, form, { gender: cell.gender }))
  if (!forms.length) throw new Error('这个人称没有变位。')
  const answers = (cell.tense === 'subjonctif présent' || cell.tense === 'subjonctif passé')
    ? forms.map((form) => `${cell.person === 'il' || cell.person === 'ils' ? 'qu’' : 'que '}${form}`)
    : forms
  return {
    id: cellKey(cell), point: '', level: 'A2', type: 'form', prompt: '',
    // grade also accepts the bare subject + form through engineForms.
    answer: answers[0], accept: answers.slice(1), verb: { inf: cell.verb, tense: cell.tense, person: cell.person, gender: cell.gender },
    explanationZh: '', source: 'conjugation',
  }
}
export const subjectOf = (cell: ConjugationCell) => cell.gender === 'f' ? (cell.person === 'il' ? 'elle' : cell.person === 'ils' ? 'elles' : cell.person) : cell.person

export function chooseReading(records: FluencyRecord[]): ReadingKind {
  const last = (kind: ReadingKind) => records.filter((r) => r.kind === kind).map((r) => r.at).sort().at(-1)
  const shadow = last('shadow')
  const reread = last('reread')
  if (!shadow) return 'shadow'
  if (!reread) return 'reread'
  return shadow <= reread ? 'shadow' : 'reread'
}

export function chooseText(kind: ReadingKind, records: FluencyRecord[], texts = TEXTS): FluencyText {
  const ordered = [...records].sort((a, b) => b.at.localeCompare(a.at))
  if (kind === 'reread') {
    const read = new Set(records.filter((r) => r.kind === 'reread').map((r) => r.textId))
    for (const record of ordered) {
      if (record.kind === 'shadow' && !read.has(record.textId)) {
        const text = texts.find((t) => t.id === record.textId)
        if (text) return text
      }
    }
  }
  const last = ordered.find((r) => (r.kind === 'shadow' || r.kind === 'reread') && r.kind === kind && texts.some((t) => t.id === r.textId))
  const index = last && (last.kind === 'shadow' || last.kind === 'reread') ? texts.findIndex((t) => t.id === last.textId) : -1
  return texts[(index + 1) % texts.length]
}

export function conjugationStats(records: FluencyRecord[]) {
  const answers = records.filter((r): r is ConjugationRecord => r.kind === 'conjugation')
  const total = answers.length
  const right = answers.filter((r) => r.correct).length
  return { total, right, accuracy: total ? right / total : 0, seconds: total ? answers.reduce((sum, r) => sum + r.ms, 0) / total / 1000 : 0, missed: answers.filter((r) => !r.correct) }
}

export function previousConjugation(records: FluencyRecord[], sessionId: string) {
  const last = records.filter((r) => r.kind === 'conjugation' && r.sessionId !== sessionId).sort((a, b) => b.at.localeCompare(a.at))[0]
  return last ? conjugationStats(records.filter((r) => r.sessionId === last.sessionId)) : undefined
}

export function previousRereads(records: FluencyRecord[], textId: string, sessionId: string): RereadRecord[] {
  const reads = records.filter((r): r is RereadRecord => r.kind === 'reread' && r.textId === textId && r.sessionId !== sessionId)
  const last = [...reads].sort((a, b) => b.at.localeCompare(a.at))[0]
  return last ? reads.filter((r) => r.sessionId === last.sessionId).sort((a, b) => a.rep - b.rep) : []
}

export function dailyFluency(records: FluencyRecord[], now = new Date()) {
  return Array.from({ length: 14 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - index)
    const day = localDate(date)
    return { day, ...conjugationStats(records.filter((r) => localDate(r.at) === day)) }
  })
}

export function bestRereads(records: FluencyRecord[]) {
  const best = new Map<string, number>()
  for (const record of records) if (record.kind === 'reread') {
    best.set(record.textId, Math.max(best.get(record.textId) ?? 0, wordsPerMinute(record.words, record.seconds)))
  }
  return best
}

export function todayFluency(records: FluencyRecord[], now = new Date()) {
  const today = records.filter((r) => localDate(r.at) === localDate(now))
  const stats = conjugationStats(today)
  const shadows = today.filter((r) => r.kind === 'shadow').length
  const rereads = new Set(today.filter((r) => r.kind === 'reread').map((r) => `${r.sessionId}|${r.textId}`)).size
  const done = today.some((r) => r.kind !== 'conjugation' && r.sessionId.startsWith('f-today-'))
  const parts = [stats.total ? `变位 ${stats.total} 题对 ${stats.right}` : '', shadows ? `跟读 ${shadows} 篇` : '', rereads ? `重复朗读 ${rereads} 篇` : '']
  return { done, label: parts.filter(Boolean).join(' · ') }
}
