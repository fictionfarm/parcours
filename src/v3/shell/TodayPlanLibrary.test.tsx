import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TodayPlanProvider } from './TodayPlanProvider'
import { useTodayPlan } from '../learn/useTodayPlan'
import { RecordsContext } from '../learn/recordsContext'
import { emptyRecords } from '../../learn/mainlineFixture'
import { mainlineApi } from '../api'
import { importedReadingApi, LIBRARY_CHANGED, notifyLibraryChanged, type ImportedReadingText } from '../learn/reading'
import { uploadedBooksApi } from '../learn/uploadedBooks'

// 书库 changes after start (an organisation finishing, a deletion) reach 今天 and 我的 without a restart.
const book: ImportedReadingText = { id: 'book-1111111111111111', title: 'Un roman inventé', author: '', level: 'B1', textSource: 'text', processedAt: '2026-11-26T08:00:00.000Z', paragraphCount: 20, chapters: [] }
beforeEach(() => { vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue([]) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function Status() {
  const plan = useTodayPlan()
  return <p>{`${plan.importedLiterature?.map((doc) => doc.title).join(',') ?? '—'}|${plan.libraryBooks?.map((doc) => doc.title).join(',') ?? '—'}`}</p>
}
const view = () => render(<RecordsContext.Provider value={{ records: emptyRecords(), recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordSpeaking: vi.fn(), recordWriting: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }}>
  <TodayPlanProvider><Status /></TodayPlanProvider>
</RecordsContext.Provider>)

it('reads the imported lists again on LIBRARY_CHANGED, keeping the old ones meanwhile', async () => {
  const literature = vi.spyOn(importedReadingApi, 'literature').mockResolvedValueOnce([]).mockResolvedValue([book])
  const library = vi.spyOn(importedReadingApi, 'library').mockResolvedValueOnce([{ id: book.id, title: 'Fichier inventé' }]).mockResolvedValue([{ id: book.id, title: book.title }])
  view()
  expect(await screen.findByText('|Fichier inventé')).toBeInTheDocument()
  act(() => { window.dispatchEvent(new Event(LIBRARY_CHANGED)) })
  expect(await screen.findByText(`${book.title}|${book.title}`)).toBeInTheDocument()
  expect(literature).toHaveBeenCalledTimes(2); expect(library).toHaveBeenCalledTimes(2)
})

it('书库 operations that succeed announce the change; a failed one does not', async () => {
  const heard = vi.fn()
  window.addEventListener(LIBRARY_CHANGED, heard)
  try {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ deleted: true, id: book.id }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: '没有找到这本书。' }), { status: 404, headers: { 'Content-Type': 'application/json' } }))
    await uploadedBooksApi.remove(book.id)
    await waitFor(() => expect(heard).toHaveBeenCalledOnce())
    await expect(uploadedBooksApi.remove(book.id)).rejects.toThrow()
    expect(heard).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledTimes(2)
    notifyLibraryChanged()
    expect(heard).toHaveBeenCalledTimes(2)
  } finally { window.removeEventListener(LIBRARY_CHANGED, heard) }
})
