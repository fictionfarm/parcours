import type { Chunk, ChunkSource, FluencyRecord } from '../v3/learn/types'
import type { MainlineLevel } from './mainline.mjs'
import type { CoreTask } from './coreSession.mjs'
import type { Grade } from '../v3/learn/answers'
export const CHUNK_BASE_MS: number, CHUNK_CHARACTER_MS: number, CHUNK_DAILY_NEW: number, CHUNK_ROUND_SIZE: number, CHUNK_MAINLINE_SIZE: number
export interface ChunkScope { decisions?: import('./pruning.mjs').PruningDecision[]; bookId: string; unit: string; level: MainlineLevel; studiedUnits?: { bookId: string; unit: string }[] }
export function chunkLimitMs(fr: string): number
export function chunkInitials(fr: string): string
export function normalizeChunkAnswer(value: string): string
export function gradeChunk(fr: string, answer: string, exampleFr?: string): Grade
export function connecteurId(group: string, fr: string): string
export function hintLeaksAnswer(chunk: Pick<Chunk, 'fr' | 'zh'>): boolean
export function connecteurChunks(files: { groups: { key: string; items: { fr: string; zh: string; exampleFr?: string; level: string }[] }[] }[]): Chunk[]
export function newChunkCount(records: FluencyRecord[], today: string, dateOf: (at: string) => string): number
export function clozeExample(chunk: Pick<Chunk, 'fr' | 'exampleFr'>): string | undefined
export function exampleParts(chunk: Pick<Chunk, 'fr' | 'exampleFr'>): { before: string; chunk: string; after: string } | undefined
export function validChunkId(id: unknown): id is string
export function validChunkSource(source: unknown): source is ChunkSource
export function validateTextbookChunks(value: unknown, options: { bookId: string; level: MainlineLevel; units: { unit: string; startPage: number; endPage: number }[] }): Chunk[]
export function eligibleChunks(chunks: Chunk[], scope: ChunkScope): Chunk[]
export function chunkFinished(records: FluencyRecord[], chunkId: string): boolean
export function chunkTaskDone(task: Pick<CoreTask, 'activityId' | 'chunkIds'>, records: FluencyRecord[]): boolean
export function activeRecallClock(now?: () => number, hidden?: boolean): { visibility(hidden: boolean): void; elapsed(): number }
