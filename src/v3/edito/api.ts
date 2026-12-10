import { useEffect, useState } from 'react'
import { fetchJson } from '../api'

/* Édito B2 (the learner's own copy on this Mac). Hard rule (docs/architecture-v4.md, section 4;
   user 2026-12-03): Édito text never goes to a model. Every request from the Édito pages goes
   through this module, and every URL here is one of the local Édito endpoints below; the tests
   in Edito.test.tsx check that nothing else is fetched. */

export type EditoKind = 'student' | 'workbook'
export const EDITO_KINDS: EditoKind[] = ['student', 'workbook']
export const EDITO_BOOK_NAMES: Record<EditoKind, string> = { student: 'Édito B2 · 学生用书', workbook: 'Édito B2 · 练习册' }
export const isEditoKind = (value: unknown): value is EditoKind => value === 'student' || value === 'workbook'

export interface EditoEpisode {
  id: string; title: string; description: string; audioUrl: string; pageUrl: string
  sourceKind: 'edito-student' | 'edito-workbook'; transcriptAvailable: boolean; trackNumber: number; pageLabel: string
}
export interface EditoCollection {
  id: 'edito-student' | 'edito-workbook'; title: string; description: string
  transcriptMode: 'official-local' | 'unavailable'; episodes: EditoEpisode[]
}
export interface EditoFeed {
  available: boolean
  documents: { student: boolean; workbook: boolean; practice: boolean }
  collections: EditoCollection[]
}
export interface EditoTranscript { transcript: string | null; modelId?: string; at?: string }

/** The only endpoints the Édito pages call: the local library, the local audio, local Whisper. */
export const EDITO_ENDPOINT = /^\/api\/(?:listening\/edito|library\/edito|learn\/edito)\//u

export const editoDocumentUrl = (kind: EditoKind) => `/api/library/edito/document?kind=${kind}`
export const editoBookUrl = (kind: EditoKind) => `/library/edito/${kind}`
export const editoDictationUrl = (kind: EditoKind, track: number) => `/listening/edito/${kind}/${track}`
export const editoListeningUrl = (kind: EditoKind) => `/listening?edito=${kind}`
export const editoCollection = (feed: EditoFeed | undefined, kind: EditoKind) => feed?.collections.find((item) => item.id === `edito-${kind}`)

/** « Piste 012 », without the book's name that the page already shows. */
export function editoTrackLabel(episode: EditoEpisode, kind: EditoKind) {
  const number = `音轨 ${String(episode.trackNumber).padStart(kind === 'student' ? 3 : 2, '0')}`
  return /^Édito B2 · /u.test(episode.title) ? number : `${number} · ${episode.title}`
}

/** A book on the shelf only when this Mac has its PDF or any of its audio. */
export function editoHasBook(feed: EditoFeed | undefined, kind: EditoKind) {
  return Boolean(feed && (feed.documents[kind] || (editoCollection(feed, kind)?.episodes.length ?? 0) > 0))
}

export const editoApi = {
  feed: (signal?: AbortSignal) => fetchJson<EditoFeed>('/api/listening/edito/feed', { signal }),
  /** 学生用书: the book's own transcript, from the private index on this Mac. */
  studentTranscript: (track: number, signal?: AbortSignal) => fetchJson<{ transcript: string; title?: string; page?: number }>('/api/listening/edito/transcript', {
    method: 'POST', signal, body: JSON.stringify({ trackNumber: track }),
  }),
  /** 练习册: a transcript made earlier by local Whisper and kept in this profile, if any. */
  savedTranscript: (kind: EditoKind, track: number, signal?: AbortSignal) =>
    fetchJson<EditoTranscript>(`/api/learn/edito/transcript?${new URLSearchParams({ collection: kind, track: String(track) })}`, { signal }),
  /** Runs local Whisper on the track and keeps the text in this profile. */
  transcribe: (kind: EditoKind, track: number, signal?: AbortSignal) => fetchJson<EditoTranscript>('/api/learn/edito/transcribe', {
    method: 'POST', signal, body: JSON.stringify({ collection: kind, trackNumber: track }),
  }),
}

/** The feed, or undefined while loading; `failed` when the service could not be read. No Édito: an empty feed. */
export function useEditoFeed() {
  const [feed, setFeed] = useState<EditoFeed>(), [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    editoApi.feed(controller.signal).then((value) => { if (!controller.signal.aborted) setFeed(value) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [])
  return { feed, failed }
}
