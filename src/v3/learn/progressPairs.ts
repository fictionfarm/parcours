import type { SpeakingRecord, WritingRecord } from './types'
import { SUJETS } from './writing'

/* 我的 › 对比 (product-v7-design.md, section 5.3): one piece of writing and one debate from
   back then beside the latest. Read from the records as they are; nothing is stored.
   "Back then" is a month ago when the records go back that far, otherwise the first week. */

export interface Then { monthOld: boolean; first: number; now: number }
export interface Pair<T> { then: T; now: T }

const DAY = 86_400_000
const time = (record: { at: string }) => Date.parse(record.at)

/** Same kind of subject: a bundled subject's genre, a unit's own prompt, otherwise the mode. */
export function writingKind(record: WritingRecord) {
  const genre = SUJETS.find((sujet) => sujet.id === record.sujetId)?.genre
  return genre ?? (record.sujetId.startsWith('mainline-') ? 'unit' : record.mode)
}

/** The record from back then: the one nearest a month ago, or the first one of the first week. */
function earlier<T extends { at: string }>(list: T[], then: Then) {
  const sorted = list.filter((record) => Number.isFinite(time(record))).sort((a, b) => time(a) - time(b))
  if (then.monthOld) return sorted.filter((record) => time(record) <= then.now - 30 * DAY).at(-1)
  return sorted.find((record) => time(record) < then.first + 7 * DAY)
}

function pairOf<T extends { at: string }>(list: T[], then: Then): Pair<T> | undefined {
  const before = earlier(list, then)
  const latest = [...list].filter((record) => Number.isFinite(time(record))).sort((a, b) => time(a) - time(b)).at(-1)
  return before && latest && latest !== before && time(latest) > time(before) ? { then: before, now: latest } : undefined
}

/** Two pieces on the same kind of subject; the kind of the latest piece first, then the others by recency. */
export function writingPair(records: WritingRecord[], then: Then): Pair<WritingRecord> | undefined {
  const kinds = [...records].sort((a, b) => time(b) - time(a)).map(writingKind)
  for (const kind of new Set(kinds)) {
    const pair = pairOf(records.filter((record) => writingKind(record) === kind), then)
    if (pair) return pair
  }
  return undefined
}

export const speakingPair = (records: SpeakingRecord[], then: Then) => pairOf(records, then)

/** The structure check of a debate in a few words. */
export function debateCheck(record: SpeakingRecord) {
  const structure = record.structure
  if (!structure) return '未检查结构'
  return `立场${structure.position ? '✓' : '✗'} · 论点 ${structure.arguments.length} · 结论${structure.conclusion ? '✓' : '✗'}`
}
