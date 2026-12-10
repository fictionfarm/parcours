import type { MaterialBlock, MaterialLesson, MaterialPhrase, MaterialQuestion, MaterialStep } from '../src/types/materialLesson'
import type { IncomingMessage, ServerResponse } from 'node:http'

export type PrivateMaterialLesson = Omit<MaterialLesson, 'steps'> & {
  audio: { url: string; title: string; expectedDurationSeconds: number; sha256: string; sourcePage: number; transcriptPage: number }
  steps: Array<Omit<MaterialStep, 'kind'> & { kind: MaterialStep['kind'] | 'listen' }>
}
type SourceReference = { startOffset: number; endOffset: number; sha256: string }
export type PrivateMaterialManifest = Omit<PrivateMaterialLesson, 'blocks' | 'steps' | 'phrases'> & {
  identity: { pdfBytes: number; pdfSha256: string; audioBytes: number; audioSha256: string; indexSha256: string; transcriptCharacters: number; transcriptSha256: string; trackNumber: number; sourcePage: number; transcriptPage: number; trackTitle: string }
  introBlock: MaterialBlock
  blocks: Array<Omit<MaterialBlock, 'text'> & { textRef: SourceReference }>
  questions: Array<Omit<MaterialQuestion, 'evidence'> & { evidenceRef: SourceReference }>
  steps: Array<Omit<PrivateMaterialLesson['steps'][number], 'questions'> & { questionIds?: string[] }>
  phrases: Array<Omit<MaterialPhrase, 'term' | 'example'> & { termRef: SourceReference; exampleRef: SourceReference }>
}
/** Server-owned paths and synthetic test manifest; never forward HTTP query/body into options. */
export interface PrivateMaterialOptions { root?: string; transcriptPath?: string; manifests?: PrivateMaterialManifest[] }
export interface PrivateMaterialCatalogEntry {
  id: string; title: string; resourceId: string; level: MaterialLesson['level']; weekIds: number[]; minutes: number; pages: number[]; available: boolean; issue?: string
}
export class PrivateMaterialError extends Error { code: string; statusCode: number; constructor(code: string, message: string, statusCode?: number) }
export function getPrivateMaterialCatalog(options?: PrivateMaterialOptions): Promise<{ lessons: PrivateMaterialCatalogEntry[] }>
export function getPrivateMaterialLesson(id: string, options?: PrivateMaterialOptions): Promise<PrivateMaterialLesson>
export function streamPrivateMaterialAudio(request: IncomingMessage, response: ServerResponse, id: string, options?: PrivateMaterialOptions): Promise<void>
export function streamPrivateMaterialDocument(request: IncomingMessage, response: ServerResponse, id: string, options?: PrivateMaterialOptions): Promise<void>
