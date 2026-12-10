import type { SourceRef } from '../../learn/sourceRef.mjs'
import type { SelectionPayload } from '../reading/selection'
import type { Chunk } from '../learn/types'

export interface Box { x: number; y: number; width: number; height: number }
export interface TextbookPage {
  key: string
  page: number | null
  order: number
  width: number
  height: number
  sourceRef: SourceRef
}
export interface Section { title: string; startPage: number; endPage: number }
export interface Unit extends Section { unit: string; sections: Section[] }
export interface Medium {
  id: string
  kind: 'audio' | 'video'
  file: string
  title?: string
  piste?: number | null
  page?: number | null
  unit?: string | null
  subtitle?: string
  locations: { page?: number | null; bbox?: Box }[]
}
export interface TextbookSummary { id: string; title: string; pageCount: number; sourceRef: SourceRef }
export interface Textbook extends TextbookSummary {
  /** Read from the private sidecar by the local mainline catalogue, never bundled. */
  chunks?: Chunk[]
  format: 'epub' | 'scan' | 'audio'
  pages: TextbookPage[]
  units: Unit[]
  sections: Section[]
  media: Medium[]
}
export interface TextLine { id: string; text: string; bbox: Box; accuracy: SelectionPayload['accuracy'] }
export interface PageText {
  lines: TextLine[]
  paragraphs: { text: string; lineIds: string[] }[]
  images?: { src: string; bbox: Box }[]
}
export interface BookProgress {
  lastPage: number
  at: string
  pages: number[]
  units: Record<string, { pages: number[]; viewed: number; lastPage: number }>
}
export type Progress = Record<string, BookProgress>
