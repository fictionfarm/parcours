import { CHUNK_DAILY_NEW, CHUNK_ROUND_SIZE, eligibleChunks, newChunkCount, type ChunkScope } from '@/learn/chunks.mjs'
import { CONNECTEUR_CHUNKS } from '@/learn/connecteurChunks.mjs'
import { itemStates, localDate } from './schedule'
import type { Chunk, ChunkRecord, FluencyRecord } from './types'
import type { Textbook } from '../textbook/types'

export const chunkCatalogue = (books: Textbook[]) => [...CONNECTEUR_CHUNKS, ...books.flatMap((book) => book.chunks ?? [])]
export const chunkRecords = (records: FluencyRecord[]): ChunkRecord[] => records.filter((r): r is ChunkRecord => r.kind === 'chunk')
/** Adapt into the existing scheduler; never append these synthetic attempts to grammar records. */
export const chunkStates = (records: FluencyRecord[]) => itemStates(chunkRecords(records).map((r) => ({
  at: r.at, itemId: r.chunkId, answer: r.answer, correct: r.right && r.inTime, ms: r.ms,
  kind: r.retry ? 'retry' as const : 'first' as const, sessionId: r.sessionId,
})))
export const newChunksToday = (records: FluencyRecord[], today: string) => newChunkCount(records, today, localDate)
export function planChunks({ chunks, records, today, scope, size = CHUNK_ROUND_SIZE, dueOnly = false }: {
  chunks: Chunk[]; records: FluencyRecord[]; today: string; scope: ChunkScope; size?: number; dueOnly?: boolean
}) {
  const eligible = eligibleChunks(chunks, scope), states = chunkStates(records)
  const due = eligible.filter((c) => (states.get(c.id)?.dueOn ?? '9999') <= today)
    .sort((a, b) => states.get(a.id)!.dueOn.localeCompare(states.get(b.id)!.dueOn))
  const allowance = Math.max(0, CHUNK_DAILY_NEW - newChunksToday(records, today))
  const fresh = dueOnly ? [] : eligible.filter((c) => !states.has(c.id)).slice(0, allowance)
  const items = [...due, ...fresh].slice(0, Math.max(0, Math.min(size, CHUNK_ROUND_SIZE)))
  const reason = items.length ? undefined : !eligible.length ? '当前单元和等级还没有可用的语块。'
    : dueOnly ? '今天没有到期语块。' : !allowance ? '今天已练满 5 个新语块，暂时没有到期复习。'
      : '已练的语块还没到复习时间，也没有新的可练语块。'
  return { items, due: due.length, fresh: items.filter((c) => !states.has(c.id)).length, reason }
}
export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2)
  return !sorted.length ? undefined : sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
export function chunkStats(records: FluencyRecord[], chunks: Chunk[], now = new Date()) {
  const firsts = chunkRecords(records).filter((r) => !r.retry), today = localDate(now), since = new Date(now)
  since.setDate(since.getDate() - 13)
  const states = chunkStates(records), ids = new Set(chunks.map((c) => c.id))
  return { learned: states.size, due: [...states.values()].filter((s) => ids.has(s.itemId) && s.dueOn <= today).length,
    medianMs: median(firsts.filter((r) => localDate(r.at) >= localDate(since) && localDate(r.at) <= today).map((r) => r.ms)) }
}

export function chunkRoundCounts(items: Chunk[], records: FluencyRecord[], today: string, activityId?: string) {
  const states = chunkStates(activityId ? records.filter((record) => record.activityId !== activityId) : records)
  return { due: items.filter((item) => (states.get(item.id)?.dueOn ?? '9999') <= today).length,
    fresh: items.filter((item) => !states.has(item.id)).length }
}
export const chunkCountLabel = (counts: { due: number; fresh: number }) => `到期 ${counts.due} · 新 ${counts.fresh}`
