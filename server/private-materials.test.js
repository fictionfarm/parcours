import { afterEach, expect, it, vi } from 'vitest'
import * as edito from './edito-materials.mjs'
import * as cahiers from './cahiers-materials.mjs'
import * as personalNotes from './personal-notes-materials.mjs'
import { getPrivateMaterialCatalog, getPrivateMaterialLesson, streamPrivateMaterialAudio, streamPrivateMaterialDocument } from './private-materials.mjs'

vi.mock('./edito-materials.mjs', async (original) => ({ ...await original(), getPrivateMaterialCatalog: vi.fn(), getPrivateMaterialLesson: vi.fn(), streamPrivateMaterialAudio: vi.fn(), streamPrivateMaterialDocument: vi.fn() }))
vi.mock('./cahiers-materials.mjs', () => ({ getCahiersMaterialCatalog: vi.fn(), getCahiersMaterialLesson: vi.fn(), streamCahiersMaterialDocument: vi.fn() }))
vi.mock('./personal-notes-materials.mjs', () => ({ getPersonalNotesMaterialCatalog: vi.fn(), getPersonalNotesMaterialLesson: vi.fn(), streamPersonalNotesMaterialDocument: vi.fn() }))
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })
const summary = (id, resourceId) => ({ id, title: id, source: { resourceId }, identity: id === 'edito-fixture' ? { sourcePage: 13, transcriptPage: 199 } : { page: 5 }, level: 'B2', weekIds: [49, 50], minutes: 18 })
const options = { edito: { root: '/trusted-edito', manifests: [summary('edito-fixture', 'drive-edito-b2')] }, cahiers: { root: '/trusted-cahiers', manifests: [summary('cahiers-fixture', 'drive-cahiers')] }, personalNotes: { manifests: [] } }

it('aggregates both catalogs without returning resolved source text', async () => {
  vi.mocked(edito.getPrivateMaterialCatalog).mockResolvedValue({ lessons: [{ id: 'edito-fixture', available: true }] })
  vi.mocked(cahiers.getCahiersMaterialCatalog).mockResolvedValue({ lessons: [{ id: 'cahiers-fixture', available: false, issue: '原刊缺失，请恢复后重试。' }] })
  expect(await getPrivateMaterialCatalog(options)).toEqual({ lessons: [{ id: 'edito-fixture', available: true }, { id: 'cahiers-fixture', available: false, issue: '原刊缺失，请恢复后重试。' }] })
  expect(edito.getPrivateMaterialLesson).not.toHaveBeenCalled(); expect(cahiers.getCahiersMaterialLesson).not.toHaveBeenCalled()
})

it('shares concurrent catalog builds, bounds a stalled provider, and retries without stale unavailability', async () => {
  vi.useFakeTimers()
  vi.mocked(edito.getPrivateMaterialCatalog).mockResolvedValue({ lessons: [{ id: 'edito-fixture', available: true }] })
  vi.mocked(cahiers.getCahiersMaterialCatalog).mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValue({ lessons: [{ id: 'cahiers-fixture', available: true }] })
  const first = getPrivateMaterialCatalog(options)
  const second = getPrivateMaterialCatalog(options)
  expect(edito.getPrivateMaterialCatalog).toHaveBeenCalledOnce()
  expect(cahiers.getCahiersMaterialCatalog).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(20_001)
  const [one, two] = await Promise.all([first, second])
  expect(one).toEqual(two)
  expect(one.lessons.find((entry) => entry.id === 'edito-fixture')).toMatchObject({ available: true })
  expect(one.lessons.find((entry) => entry.id === 'cahiers-fixture')).toMatchObject({ available: false, issue: expect.stringContaining('重试') })
  one.lessons[0].available = false
  expect(two.lessons[0].available).toBe(true)
  expect((await getPrivateMaterialCatalog(options)).lessons.every((entry) => entry.available)).toBe(true)
  expect(cahiers.getCahiersMaterialCatalog).toHaveBeenCalledTimes(2)
})

it.each(['edito', 'cahiers'])('isolates unexpected %s provider failure instead of losing the other catalog', async (failed) => {
  vi.mocked(edito.getPrivateMaterialCatalog).mockResolvedValue({ lessons: [{ id: 'edito-fixture', available: true }] })
  vi.mocked(cahiers.getCahiersMaterialCatalog).mockResolvedValue({ lessons: [{ id: 'cahiers-fixture', available: true }] })
  if (failed === 'edito') vi.mocked(edito.getPrivateMaterialCatalog).mockRejectedValue(new Error('broken collection'))
  else vi.mocked(cahiers.getCahiersMaterialCatalog).mockRejectedValue(new Error('broken collection'))
  const result = await getPrivateMaterialCatalog(options)
  expect(result.lessons).toHaveLength(2)
  expect(result.lessons.find((entry) => entry.id === `${failed}-fixture`)).toMatchObject({ available: false, issue: expect.stringContaining('重试') })
  expect(result.lessons.find((entry) => entry.id !== `${failed}-fixture`)).toMatchObject({ available: true })
})

it('delegates every existing Édito action unchanged with only trusted configuration', async () => {
  const request = { method: 'GET', url: '/?id=cahiers-fixture&root=/untrusted', headers: {} }, response = {}
  vi.mocked(edito.getPrivateMaterialLesson).mockResolvedValue({ id: 'edito-fixture' })
  expect(await getPrivateMaterialLesson('edito-fixture', options)).toEqual({ id: 'edito-fixture' })
  await streamPrivateMaterialAudio(request, response, 'edito-fixture', options)
  await streamPrivateMaterialDocument(request, response, 'edito-fixture', options)
  expect(edito.getPrivateMaterialLesson).toHaveBeenCalledExactlyOnceWith('edito-fixture', options.edito)
  expect(edito.streamPrivateMaterialAudio).toHaveBeenCalledExactlyOnceWith(request, response, 'edito-fixture', options.edito)
  expect(edito.streamPrivateMaterialDocument).toHaveBeenCalledExactlyOnceWith(request, response, 'edito-fixture', options.edito)
  expect(cahiers.getCahiersMaterialLesson).not.toHaveBeenCalled()
})

it('routes Cahiers document through its own source check and rejects invented audio', async () => {
  const request = { method: 'HEAD', headers: {} }, response = {}
  vi.mocked(cahiers.getCahiersMaterialLesson).mockResolvedValue({ id: 'cahiers-fixture' })
  expect(await getPrivateMaterialLesson('cahiers-fixture', options)).toEqual({ id: 'cahiers-fixture' })
  await streamPrivateMaterialDocument(request, response, 'cahiers-fixture', options)
  expect(cahiers.streamCahiersMaterialDocument).toHaveBeenCalledExactlyOnceWith(request, response, 'cahiers-fixture', options.cahiers)
  await expect(streamPrivateMaterialAudio(request, response, 'cahiers-fixture', options)).rejects.toMatchObject({ code: 'AUDIO_UNAVAILABLE', statusCode: 404 })
  expect(edito.streamPrivateMaterialAudio).not.toHaveBeenCalled()
})

it('rejects unknown IDs without dispatching to either private collection', async () => {
  await expect(getPrivateMaterialLesson('../untrusted', options)).rejects.toMatchObject({ statusCode: 404 })
  await expect(streamPrivateMaterialDocument({}, {}, 'missing', options)).rejects.toMatchObject({ statusCode: 404 })
  expect(edito.getPrivateMaterialLesson).not.toHaveBeenCalled(); expect(cahiers.getCahiersMaterialLesson).not.toHaveBeenCalled()
})

it('routes HTML notes with trusted options and preserves other catalogs on notes failure', async () => {
  const manifest = { ...summary('notes-fixture', 'drive-a2-notes'), identity: { fileName: 'fixture.html' }, sourceLabel: '2025-02-14、02-15 笔记' }
  const configured = { ...options, personalNotes: { root: '/trusted-notes', manifests: [manifest] } }
  const request = { method: 'HEAD', url: '/?root=/untrusted&path=/untrusted.html', headers: {} }, response = {}
  vi.mocked(personalNotes.getPersonalNotesMaterialLesson).mockResolvedValue({ id: manifest.id })
  expect(await getPrivateMaterialLesson(manifest.id, configured)).toEqual({ id: manifest.id })
  await streamPrivateMaterialDocument(request, response, manifest.id, configured)
  expect(personalNotes.streamPersonalNotesMaterialDocument).toHaveBeenCalledExactlyOnceWith(request, response, manifest.id, configured.personalNotes)
  await expect(streamPrivateMaterialAudio(request, response, manifest.id, configured)).rejects.toMatchObject({ code: 'AUDIO_UNAVAILABLE' })
  vi.mocked(edito.getPrivateMaterialCatalog).mockResolvedValue({ lessons: [{ id: 'edito-fixture', available: true }] })
  vi.mocked(cahiers.getCahiersMaterialCatalog).mockResolvedValue({ lessons: [{ id: 'cahiers-fixture', available: true }] })
  vi.mocked(personalNotes.getPersonalNotesMaterialCatalog).mockRejectedValue(new Error('Broken notes'))
  const result = await getPrivateMaterialCatalog(configured)
  expect(result.lessons).toHaveLength(3)
  expect(result.lessons.slice(0, 2).every((entry) => entry.available)).toBe(true)
  expect(result.lessons[2]).toMatchObject({ id: manifest.id, pages: [], sourceLabel: manifest.sourceLabel, available: false })
})
