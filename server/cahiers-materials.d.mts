import type { IncomingMessage, ServerResponse } from 'node:http'
import type { MaterialLesson, MaterialBlock, MaterialQuestion, MaterialPhrase, MaterialStep, PrivateMaterialCatalogEntry } from '../src/types/materialLesson'
export type CahiersSourceReference = { page: number; startOffset: number; endOffset: number; sha256: string }
export type CahiersMaterialManifest = Omit<MaterialLesson, 'audio' | 'blocks' | 'steps' | 'phrases'> & {
  identity: { articleId: string; documentId: string; fileName: string; page: number; articleTitle: string; author: string; issueNumber: string; pdfSha256: string; canonicalTextCharacters: number; canonicalTextSha256: string }
  blocks: Array<Omit<MaterialBlock, 'text'> & { textRef: CahiersSourceReference }>
  questions: Array<Omit<MaterialQuestion, 'evidence'> & { evidenceRef: CahiersSourceReference }>
  steps: Array<Omit<MaterialStep, 'questions'> & { questionIds?: string[] }>
  phrases: Array<Omit<MaterialPhrase, 'term' | 'example'> & { termRef: CahiersSourceReference; exampleRef: CahiersSourceReference }>
}
/** Trusted server configuration only, never request query/body values. */
export interface CahiersMaterialOptions { root?: string; indexPath?: string; manifests?: CahiersMaterialManifest[] }
export function getCahiersMaterialCatalog(options?: CahiersMaterialOptions): Promise<{ lessons: PrivateMaterialCatalogEntry[] }>
export function getCahiersMaterialLesson(id: string, options?: CahiersMaterialOptions): Promise<MaterialLesson>
export function streamCahiersMaterialDocument(request: IncomingMessage, response: ServerResponse, id: string, options?: CahiersMaterialOptions): Promise<void>
