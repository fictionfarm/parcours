import type { IncomingMessage, ServerResponse } from 'node:http'
import type { MaterialLesson, MaterialBlock, MaterialQuestion, MaterialPhrase, MaterialStep, PrivateMaterialCatalogEntry } from '../src/types/materialLesson'
export type PersonalNotesSourceReference = { startOffset: number; endOffset: number; sha256: string }
export type PersonalNotesMaterialManifest = Omit<MaterialLesson, 'audio' | 'blocks' | 'steps' | 'phrases'> & {
  sourceLabel: string
  identity: { fileName: string; fileBytes: number; fileSha256: string; canonicalTextCharacters: number; canonicalTextSha256: string }
  blocks: Array<Omit<MaterialBlock, 'text' | 'textAnchor' | 'page'> & { textRefs: PersonalNotesSourceReference[]; anchorRef: PersonalNotesSourceReference }>
  questions: Array<Omit<MaterialQuestion, 'evidence'> & { evidenceRef: PersonalNotesSourceReference }>
  steps: Array<Omit<MaterialStep, 'questions'> & { questionIds?: string[] }>
  phrases: Array<Omit<MaterialPhrase, 'term' | 'example'> & { termRef: PersonalNotesSourceReference; exampleRef: PersonalNotesSourceReference }>
}
/** Trusted server configuration only, never request query/body values. */
export interface PersonalNotesMaterialOptions { root?: string; manifests?: PersonalNotesMaterialManifest[] }
export function getPersonalNotesMaterialCatalog(options?: PersonalNotesMaterialOptions): Promise<{ lessons: PrivateMaterialCatalogEntry[] }>
export function getPersonalNotesMaterialLesson(id: string, options?: PersonalNotesMaterialOptions): Promise<MaterialLesson>
export function streamPersonalNotesMaterialDocument(request: IncomingMessage, response: ServerResponse, id: string, options?: PersonalNotesMaterialOptions): Promise<void>
