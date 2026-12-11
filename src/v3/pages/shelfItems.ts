import { useEffect, useState } from 'react'
import { materialWithdrawn } from '@/learn/pruning.mjs'
import { LIBRARY_CHANGED, LITERATURE, paragraphsRead } from '@/v3/learn/reading'
import { bookKind, processingOf, uploadedAuthor, uploadedBooksApi, type ImportedLiteratureSummary, type UploadedBookSummary } from '@/v3/learn/uploadedBooks'
import { useRecords } from '@/v3/learn/recordsContext'
import { textbookApi } from '@/v3/textbook/api'
import { pageUrl } from '@/v3/textbook/model'
import type { Progress, TextbookSummary } from '@/v3/textbook/types'
import { catalogApi } from '../learn/catalog'
import { EDITO_BOOK_NAMES, EDITO_KINDS, editoBookUrl, editoCollection, editoHasBook, useEditoFeed } from '@/v3/edito/api'

/* What the shelves (Shelf.tsx) show: one item per textbook or literature text. */

export interface ShelfItem {
  id: string; kind: 'book' | 'magazine'; title: string; line?: string; meta: string; to: string; done: number; at?: string
  /** Under the cover, when it differs from the title drawn on it (an issue's number under its lead article). */
  caption?: string
  /** Under the cover, where two short lines fit: the caption without what every cover on the shelf shares. */
  coverCaption?: string
  /** The real cover's address, for an issue whose PDF is on this Mac. */
  image?: string
}

/**
 * 书库's textbooks once organised (AI 整理 done and current): on the 课本 shelf beside the bundled ones,
 * opening at their contents page. One deleted in 书库 (LIBRARY_CHANGED) leaves the shelf. If 书库 cannot
 * be read, the shelf shows the bundled textbooks alone.
 */
function useImportedTextbooks() {
  const [books, setBooks] = useState<UploadedBookSummary[]>([])
  useEffect(() => {
    let live = true
    const load = () => uploadedBooksApi.list()
      .then((list) => { if (live) setBooks(list.filter((book) => bookKind(book) === 'textbook' && processingOf(book) === 'processed')) })
      .catch(() => undefined)
    void load()
    const reload = () => { void load() }
    window.addEventListener(LIBRARY_CHANGED, reload)
    return () => { live = false; window.removeEventListener(LIBRARY_CHANGED, reload) }
  }, [])
  return books
}

export function useShelfBooks() {
  const [books, setBooks] = useState<TextbookSummary[]>(), [progress, setProgress] = useState<Progress>({}), [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const imported = useImportedTextbooks()
  // Édito B2 only when this Mac has it; a failed or empty feed simply leaves it off the shelf.
  const { feed: edito } = useEditoFeed()
  useEffect(() => {
    let live = true
    void Promise.all([textbookApi.list(), textbookApi.progress()]).then(([list, seen]) => { if (live) { setBooks(list); setProgress(seen); setFailed(false) } }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [attempt])
  const items: ShelfItem[] = (books ?? []).map((book) => {
    const seen = progress[book.id]
    // No line on a textbook's cover: its page count is already under the title.
    // 书库's catalogue names a bundled textbook `textbook-<id>` (libraryCatalog.mjs); the cover is asked for under that name.
    return { id: book.id, kind: 'book', image: catalogApi.coverUrl(`textbook-${book.id}`), title: book.sourceRef.label,
      meta: !book.pageCount ? '练习册音频' : seen?.lastPage ? `看到 p.${seen.lastPage} · 共 ${book.pageCount} 页` : `${book.pageCount} 页`,
      to: seen?.lastPage && book.pageCount ? pageUrl(book.id, seen.lastPage) : `/library/textbooks/${book.id}`,
      done: seen?.lastPage && book.pageCount ? Math.min(1, seen.lastPage / book.pageCount) : 0, at: seen?.lastPage ? seen.at : undefined }
  })
  for (const book of imported) items.push({ id: book.id, kind: 'book', image: catalogApi.coverUrl(book.id), title: book.title,
    meta: [book.level, book.pageCount ? `${book.pageCount} 页` : undefined, '导入'].filter(Boolean).join(' · '),
    to: `/library/textbooks/imported/${encodeURIComponent(book.id)}`, done: 0 })
  for (const kind of EDITO_KINDS) if (editoHasBook(edito, kind)) {
    const tracks = editoCollection(edito, kind)?.episodes.length ?? 0
    items.push({ id: `edito-${kind}`, kind: 'book', image: catalogApi.coverUrl(`edito-${kind}`), title: EDITO_BOOK_NAMES[kind], to: editoBookUrl(kind), done: 0,
      meta: [edito?.documents[kind] ? 'PDF' : undefined, tracks ? `${tracks} 条音轨` : undefined].filter(Boolean).join(' · ') })
  }
  return { items, loading: !books && !failed, failed, retry: () => setAttempt((count) => count + 1) }
}
/** The bundled texts, then the organised literature the learner imported, with progress counted the same way. */
export function useShelfLiterature(uploaded: ImportedLiteratureSummary[] = []): ShelfItem[] {
  const { records } = useRecords()
  const texts = [
    // The bundled texts have no cover of their own (no source file); an imported book has its file's.
    ...LITERATURE.map((doc) => ({ image: undefined as string | undefined, id: doc.id, title: doc.title, author: doc.author, line: doc.author, start: `${doc.author} · ${doc.level}`, count: doc.paragraphs.length })),
    ...uploaded.map((book) => ({ image: catalogApi.coverUrl(book.id), id: book.id, title: book.title, author: uploadedAuthor(book.author), line: book.author || undefined,
      start: `${uploadedAuthor(book.author)} · ${book.level}`, count: book.paragraphCount })),
  ]
  return texts.filter((doc) => !materialWithdrawn(records?.pruning, 'literature', doc.id)).map((doc) => {
    const read = records ? paragraphsRead(doc.id, doc.count, records.reading) : 0
    const last = records?.reading.filter((entry) => entry.docId === doc.id && entry.to > 0).sort((a, b) => b.at.localeCompare(a.at))[0]
    return { id: doc.id, kind: 'book', image: doc.image, title: doc.title, line: doc.line,
      meta: read === 0 ? doc.start : read >= doc.count ? `${doc.author} · 读完了` : `${doc.author} · 第 ${read} 段 / ${doc.count}`,
      to: `/library/literature/${encodeURIComponent(doc.id)}${read > 0 && read < doc.count ? `?paragraph=${read - 1}` : ''}`,
      done: read / doc.count, at: read > 0 && read < doc.count ? last?.at : undefined }
  })
}
