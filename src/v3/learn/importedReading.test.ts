import { expect, it } from 'vitest'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import { calculateTodayPlan } from './useTodayPlan'
import { candidatesFor } from './mainline'
import { importedReadingSection, readingTitle, type ImportedReadingText } from './reading'
import type { LearnRecords, ListeningRecord, ReadingRecord } from './types'

// An organised 书库 book, described by its summary only (authored id and title).
const book: ImportedReadingText = { id: 'book-1111111111111111', title: 'Un livre inventé', author: 'Autrice inventée', level: 'A1', textSource: 'text',
  processedAt: '2026-11-26T08:00:00.000Z', paragraphCount: 5, chapters: [] }
const today = '2026-11-07'
function setup(reading: Partial<ReadingRecord>[] = [], pruning: LearnRecords['pruning'] = []) {
  const records = emptyRecords()
  // An older listening day makes today a reading day (todayInput alternates).
  records.listening.push({ at: '2026-11-01T10:00:00Z' } as ListeningRecord)
  records.reading.push(...reading.map((r) => ({ at: '2026-10-30T10:00:00Z', words: 10, lookups: 0, ...r }) as ReadingRecord))
  records.pruning = pruning
  const current = calculateTodayPlan(records, today, [fixtureBook('latelier-a1', ['0'])]).model!.current!
  return { records, current }
}

it('without imports the reading input is unchanged; an organised import at the level joins one section at a time', () => {
  const { records, current } = setup()
  expect(candidatesFor(current, records, today).input).toEqual({ kind: 'unavailable', reason: '本单元输入已完成' })
  expect(candidatesFor(current, records, today, 'core', [], [], []).input).toEqual({ kind: 'unavailable', reason: '本单元输入已完成' })
  expect(candidatesFor(current, records, today, 'core', [], [], [book]).input).toEqual({ kind: 'reading', itemId: book.id, title: book.title, from: 1, to: 2 })
  // Another level stays out.
  expect(candidatesFor(current, records, today, 'core', [], [], [{ ...book, level: 'B1' }]).input).toMatchObject({ kind: 'unavailable' })
})

it('continues after the paragraphs already read, and leaves finished or withdrawn imports out', () => {
  const read = setup([{ docId: book.id, from: 1, to: 2 }])
  expect(candidatesFor(read.current, read.records, today, 'core', [], [], [book]).input).toMatchObject({ itemId: book.id, from: 3, to: 4 })
  const finished = setup([{ docId: book.id, from: 1, to: 5 }])
  expect(candidatesFor(finished.current, finished.records, today, 'core', [], [], [book]).input).toMatchObject({ kind: 'unavailable' })
  const withdrawn = setup([], [{ id: 'd1', action: 'withdraw', object: { kind: 'literature', id: book.id } }] as LearnRecords['pruning'])
  expect(candidatesFor(withdrawn.current, withdrawn.records, today, 'core', [], [], [book]).input).toMatchObject({ kind: 'unavailable' })
})

it('sections and titles degrade for a book deleted from 书库', () => {
  expect(importedReadingSection(book, [], 'A1')).toEqual({ from: 1, to: 2 })
  expect(readingTitle(book.id, [book])).toBe(book.title)
  // Deleted only when the full 书库 list was read and lacks it; an unorganised book keeps its own title.
  expect(readingTitle(book.id)).toBe('导入的书')
  expect(readingTitle(book.id, [], [{ id: book.id, title: 'Titre du fichier' }])).toBe('Titre du fichier')
  expect(readingTitle(book.id, [], [])).toBe('已删除的书')
  expect(readingTitle('daudet-chevre')).not.toBe('已删除的书')
})

it('我的 › 阅读 lists organised imports, keeps unorganised ones under their title, and only a deleted book as « 已删除的书 »', async () => {
  const { importedReadingRows } = await import('./reading')
  const gone = 'book-9999999999999999', unorganised = 'book-8888888888888888'
  const records = [{ docId: book.id, from: 1, to: 2 }, { docId: gone, from: 1, to: 7 }, { docId: unorganised, from: 1, to: 3 }, { docId: 'daudet-chevre', from: 1, to: 3 }] as ReadingRecord[]
  const library = [{ id: book.id, title: book.title }, { id: unorganised, title: 'Un brouillon inventé' }]
  expect(importedReadingRows(records, [book], library)).toEqual([
    { id: book.id, title: book.title, label: '读到第 2 段 / 共 5 段', removed: false },
    { id: gone, title: '已删除的书', label: '读到第 7 段', removed: true },
    { id: unorganised, title: 'Un brouillon inventé', label: '读到第 3 段', removed: false },
  ])
  // Before 书库 has been read, nothing is called deleted.
  expect(importedReadingRows(records, [book]).map((row) => row.removed)).toEqual([false, false, false])
  expect(importedReadingRows([], [])).toEqual([])
})
