import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { db } from '@/db/db'
import { useSessionState, isString } from '@/legacy/useArchiveWindowState'
import { isSavedEpisode } from '@/legacy/listeningDraft'
import { clearStudyNavigationState } from '@/lib/studyNavigationStorage'
import type { ListeningEpisode } from '@/lib/api'

const episode: ListeningEpisode = { id: 'draft-audio', title: 'Un dialogue bref', description: '练习素材', publishedAt: '2026-09-05', duration: '01:00', pageUrl: 'https://example.test/episode', audioUrl: 'https://example.test/audio.mp3', source: 'RFI' }
afterEach(async () => { cleanup(); sessionStorage.clear(); await db.delete(); await db.open() })

it('restores the selected programme and the learner draft after looking up vocabulary without storing official text', async () => {
  const selectionKey = 'parcours.listening.selection.task-w3-input'
  const draftKey = `parcours.listening.draft.task-w3-input.${episode.id}.gist`
  const useDraft = () => ({ selection: useSessionState<ListeningEpisode | undefined>(selectionKey, undefined, isSavedEpisode), gist: useSessionState(draftKey, '', isString) })
  const first = renderHook(useDraft)
  act(() => { first.result.current.selection[1](episode); first.result.current.gist[1]('这段在讨论读书与旅行，还没写完。') })
  first.unmount()
  const second = renderHook(useDraft)
  expect(second.result.current.selection[0]).toEqual(episode)
  expect(second.result.current.gist[0]).toBe('这段在讨论读书与旅行，还没写完。')
  expect(Object.keys(sessionStorage).sort()).toEqual([draftKey, selectionKey])
  expect(await db.listeningAttempts.count()).toBe(0)
  clearStudyNavigationState()
  expect(Object.keys(sessionStorage).some((key) => key.startsWith('parcours.listening.'))).toBe(false)
})
