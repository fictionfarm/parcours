import type { IncomingMessage, ServerResponse } from 'node:http'
import type { MaterialLesson, PrivateMaterialCatalogEntry } from '../src/types/materialLesson'
import type { PrivateMaterialOptions } from './edito-materials.mjs'
import type { CahiersMaterialOptions } from './cahiers-materials.mjs'
import type { PersonalNotesMaterialOptions } from './personal-notes-materials.mjs'
export { PrivateMaterialError } from './edito-materials.mjs'
export interface PrivateMaterialsOptions { edito?: PrivateMaterialOptions; cahiers?: CahiersMaterialOptions; personalNotes?: PersonalNotesMaterialOptions }
export function getPrivateMaterialCatalog(options?: PrivateMaterialsOptions): Promise<{ lessons: PrivateMaterialCatalogEntry[] }>
export function getPrivateMaterialLesson(id: string, options?: PrivateMaterialsOptions): Promise<MaterialLesson>
export function streamPrivateMaterialDocument(request: IncomingMessage, response: ServerResponse, id: string, options?: PrivateMaterialsOptions): Promise<void>
export function streamPrivateMaterialAudio(request: IncomingMessage, response: ServerResponse, id: string, options?: PrivateMaterialsOptions): Promise<void>
