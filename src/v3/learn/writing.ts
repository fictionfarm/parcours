import { writingReviewId } from '../../learn/writingReviewId.mjs'
import prompts from '../../../content/mainline/prompts.json'
import sujetsFile from '../../../content/writing/sujets.json'
import connecteursFile from '../../../content/writing/connecteurs.json'
import beginnerConnecteursFile from '../../../content/writing/connecteurs-a1a2.json'
import { levelAllows, levelOf } from '../../learn/unitSteps.mjs'
import { sourceLabel } from '../../learn/sourceRef.mjs'
import { correctionRanges, normalizeWriting } from '../../../server/writingText.mjs'
import { localDate, type ItemState } from './schedule'
import type { BankItem, Chunk, LearnRecords, WritingCorrection, WritingRecord } from './types'
import { itemExcluded } from '../../learn/pruning.mjs'

export interface Sujet {
  id: string; genre: 'essai' | 'lettre' | 'critique'; level: 'A1' | 'A2' | 'B1' | 'B2'; titleFr: string;
  consigneFr: string; consigneZh: string; angleZh: string; words: number
}
export const SUJETS = sujetsFile.sujets as Sujet[]
export const CONNECTEURS = connecteursFile.groups
export const GENRES = { essai: '论证文', lettre: '信件', critique: '评论' } as const
export const DAILY_WRITING_REQUIREMENT = '今天只写其中一个论证段：一个论点、一个具体例子，至少用两个衔接语块。题目原文是整篇作文的要求。'
export const WRITING_WORDS = prompts.words
export const CORRECTION_LABELS = { grammaire: '语法', conjugaison: '变位', accord: '配合', orthographe: '拼写', vocabulaire: '用词', registre: '语域' }

/** Continue the daily genre/level rotation, skipping subjects already written in either mode. */
export function nextSujet(records: WritingRecord[], sujets = SUJETS): Sujet | undefined {
  const used = new Set(records.map((record) => record.sujetId))
  const genres = ['essai', 'lettre', 'critique'] as const
  const last = [...records].filter((record) => record.mode === 'daily').sort((a, b) => b.at.localeCompare(a.at))[0]
  const previous = sujets.find((sujet) => sujet.id === last?.sujetId)
  const nextGenre = previous ? (genres.indexOf(previous.genre) + 1) % genres.length : 0
  const level = previous?.level === 'B1' ? 'B2' : 'B1'
  // If exams have exhausted the preferred bucket, keep the genre before relaxing the level.
  for (let offset = 0; offset < genres.length; offset++) {
    const available = sujets.filter((sujet) => sujet.genre === genres[(nextGenre + offset) % genres.length] && !used.has(sujet.id))
    const next = available.find((sujet) => sujet.level === level) ?? available[0]
    if (next) return next
  }
}
export function connecteursForLevel(level: Sujet['level']) {
  return level === 'A1' || level === 'A2'
    ? beginnerConnecteursFile.groups.map((group) => ({ ...group, items: group.items.filter((item) => levelAllows(level, item.level)) })).filter((group) => group.items.length)
    : CONNECTEURS
}
export function recommendedConnecteurs(turn: number, level: Sujet['level'] = 'B1') {
  const groups = connecteursForLevel(level)
  const keys = level === 'A1' || level === 'A2' ? ['relier', 'ordonner', 'opinion'] : ['opinion', 'ajouter', 'illustrer']
  return keys.map((key) => {
    const group = groups.find((group) => group.key === key)!
    return group.items[turn % group.items.length]
  })
}
/** Mainline writing suggests this unit's own chunks (three, rotating by piece); without any, the caller falls back to general connectors. */
export function unitWritingChunks(chunks: Chunk[], bookId: string, unit: string, turn: number, decisions?: LearnRecords['pruning']) {
  const own = chunks.filter((chunk) => chunk.source.kind === 'textbook' && chunk.source.bookId === bookId && chunk.source.unit === unit && !itemExcluded(decisions, chunk.id))
  const start = own.length ? turn * 3 % own.length : 0
  return [...own.slice(start), ...own.slice(0, start)].slice(0, 3).map((chunk) => ({ fr: chunk.fr, zh: chunk.zh, exampleFr: chunk.exampleFr ?? '' }))
}
/** "mainline-latelier-a1-0-write" → "L'atelier A1 · U0 · 写作": internal ids never reach the screen. */
export function mainlineItemLabel(id: string) {
  const match = /^mainline-(latelier-(?:a1|a2|b1|b2))-(.+)-(write|speak)$/u.exec(id)
  return match ? `L'atelier ${levelOf(match[1])} · U${match[2]} · ${match[3] === 'write' ? '写作' : '口语'}` : undefined
}
export function pieceTitle(piece: Pick<WritingRecord, 'sujetId' | 'sourceRef'>) {
  return SUJETS.find((sujet) => sujet.id === piece.sujetId)?.titleFr
    ?? (piece.sourceRef ? `${sourceLabel(piece.sourceRef)} · 写作` : mainlineItemLabel(piece.sujetId) ?? '习作')
}
export function repeatedCorrection(correction: WritingCorrection, records: WritingRecord[]) {
  return records.some((record) => record.corrections.some((old) => old.accepted && (
    normalizeWriting(old.original) === normalizeWriting(correction.original)
    || (old.type === correction.type && normalizeWriting(old.corrected) === normalizeWriting(correction.corrected))
  )))
}

export function writingReviewItems(records: WritingRecord[]): BankItem[] {
  const items = new Map<string, BankItem>()
  const segmenter = new Intl.Segmenter('fr', { granularity: 'sentence' })
  for (const record of records) {
    const sentences = [...segmenter.segment(record.text)]
    for (const range of correctionRanges(record.text, record.corrections)) {
      const correction = record.corrections[range.index]
      if (!correction.accepted) continue
      const first = sentences.find((sentence) => sentence.index <= range.start && sentence.index + sentence.segment.length > range.start)
      const last = sentences.find((sentence) => sentence.index < range.end && sentence.index + sentence.segment.length >= range.end)
      const start = first?.index ?? 0
      const end = last ? last.index + last.segment.length : record.text.length
      const id = writingReviewId(record, range.index, correction)
      items.set(id, { id, point: 'writing', level: SUJETS.find((sujet) => sujet.id === record.sujetId)?.level ?? (record.sourceRef?.id === 'latelier-a1' ? 'A1' : record.sourceRef?.id === 'latelier-a2' ? 'A2' : 'B1'), type: 'correction',
        prompt: record.text.slice(start, end), hint: '把标出的部分改对', answer: correction.corrected, accept: [],
        explanationZh: correction.explanationZh, source: '你写过的句子', sourceRef: record.sourceRef ?? { kind: 'free', id: 'writing-corrections', label: '习作改错句' },
        correction: { start: range.start - start, end: range.end - start, availableOn: localDate(record.at) } })
    }
  }
  return [...items.values()]
}
export function reviewDue(item: BankItem, states: Map<string, ItemState>, today: string) {
  return (states.get(item.id)?.dueOn ?? item.correction!.availableOn) <= today
}
export function correctedSentence(item: BankItem, answer = item.answer) {
  return item.correction ? item.prompt.slice(0, item.correction.start) + answer + item.prompt.slice(item.correction.end)
    : item.type === 'form' ? answer : item.prompt.replace(/___(\s*)/u, (_blank, spaces: string) => answer + afterBlank(spaces, answer))
}
/** Display only: French elision joins the inserted answer to the following word. */
export function afterBlank(after: string, answer: string) {
  return /['’]$/u.test(answer) ? after.replace(/^\s+/u, '') : after
}
