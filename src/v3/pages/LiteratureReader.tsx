import { ReadingTools } from '../reading/ReadingTools'
import { materialWithdrawn } from '@/learn/pruning.mjs'
import { MaterialPractice } from '../materials/MaterialPractice'
import { locateMaterialEvidence } from '../materials/locate'
import { QUANTITIES } from '../learn/quantities'
import { PageHead } from '../ui/PageHead'
import { SupplementalNotes } from '../notes/SupplementalNotes'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ReadingChrome } from '../reading/ReadingChrome'
import '@/features/seance/reader.css'
import { useRecords } from '../learn/recordsContext'
import { LITERATURE, readingProgress, nextReadingSection, type LiteratureText } from '../learn/reading'
import { UPLOADED_BOOK_ID, uploadedAuthor, uploadedBooksApi, uploadedLiterature, type ImportedChapter } from '../learn/uploadedBooks'
import { ApiError } from '../api'
import { Pager } from '../ui/Pager'
import { ReadingLookupsContext } from '../learn/readingLookups'
import type { LearnRecords, ReadingInput } from '../learn/types'
import { ParagraphExplanations, ReadingParagraph } from '../reading/Paragraph'
import { useFreeReading } from '../reading/useFreeReading'
import { useActivity } from '../learn/activity'
import { wordCount } from '../learn/fluency'

/** The literature reader inside the v7 reading chrome (margin notes, focus mode). */
export function LiteratureReaderPage() {
  const { id } = useParams()
  return <ReadingChrome key={id}><LiteratureLoader /></ReadingChrome>
}

function LiteratureLoader() {
  const { ready: activityReady } = useActivity()
  const { id } = useParams()
  const [params] = useSearchParams()
  const { records, error } = useRecords()
  const bundled = LITERATURE.find((entry) => entry.id === id)
  const imported = useImportedBook(bundled ? undefined : id)
  const doc = bundled ?? imported.doc
  // A book only 书库 lists (not organised yet, or one that cannot be opened) goes back there.
  const back = !bundled && ((imported.doc && !imported.processed) || (id && UPLOADED_BOOK_ID.test(id) && imported.error))
    ? <Link className="btn3" to="/library/books">回到书库</Link> : <Link className="btn3" to="/library/literature">回到文学</Link>
  if (!doc && imported.loading) return <div className="page3"><p className="note3">正在打开这本书…</p></div>
  if (!doc && imported.error) return <div className="page3"><p className="error3" role="alert">{imported.error}</p>{back}</div>
  if (!doc) return <div className="page3"><h1>没有找到这篇文本</h1>{back}</div>
  if (error) return <div className="page3"><p className="error3">{error}</p></div>
  if (!records || !activityReady) return <div className="page3"><p className="note3">正在打开阅读记录…</p></div>
  return <LiteratureReader key={`${id}:${params}`} doc={doc} records={records} today={params.get('source') === 'today'}
    imported={bundled ? undefined : { processed: imported.processed, chapters: imported.chapters }} />
}

/** A book the learner imported into 书库: organised, its kept paragraphs and chapters (the numbers
    questions are checked against); not organised yet, the imported text as it is. */
function useImportedBook(id: string | undefined) {
  const wanted = id && UPLOADED_BOOK_ID.test(id) ? id : undefined
  const [state, setState] = useState<{ id: string; doc?: LiteratureText; processed?: boolean; chapters?: ImportedChapter[]; error?: string }>()
  useEffect(() => {
    if (!wanted) return
    const controller = new AbortController()
    uploadedBooksApi.literature(wanted, controller.signal)
      .then((book) => ({ id: wanted, doc: uploadedLiterature(book), processed: true, chapters: book.chapters }))
      .catch((reason: unknown) => {
        if (!(reason instanceof ApiError && reason.status === 404)) throw reason
        return uploadedBooksApi.get(wanted, controller.signal).then((book) => ({ id: wanted, doc: uploadedLiterature(book), processed: false, chapters: [] }))
      })
      .then((value) => { if (!controller.signal.aborted) setState(value) })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setState({ id: wanted, error: reason instanceof Error ? reason.message : '这本书没有打开。' }) })
    return () => controller.abort()
  }, [wanted])
  const current = state?.id === wanted ? state : undefined
  return { doc: current?.doc, processed: current?.processed ?? false, chapters: current?.chapters ?? [], error: current?.error, loading: Boolean(wanted) && !current }
}

/* A long imported book is read in pages of paragraphs, so opening it does not lay out thousands at once. */
const PAGE_PARAGRAPHS = 200
const PAGED_ABOVE = 300
const pageOf = (number: number) => Math.max(0, Math.floor((number - 1) / PAGE_PARAGRAPHS))

function LiteratureReader({ doc, records, today, imported }: { doc: LiteratureText; records: LearnRecords; today: boolean; imported?: { processed: boolean; chapters: ImportedChapter[] } }) {
  // Questions need the service's own copy: a bundled text, or an imported book organised in 书库.
  const practiceOpen = !doc.uploaded || imported?.processed === true
  const activity = useActivity()
  const [params] = useSearchParams()
  const { recordReading } = useRecords()
  const tracker = useContext(ReadingLookupsContext)
  const navigate = useNavigate()
  // A saved record must not change the section while this reader is still mounted.
  const [section] = useState(() => {
    const task = activity.task
    if (task?.kind === 'reading' && task.itemId === doc.id && task.from && task.to) {
      return { doc, from: task.from, to: task.to, words: wordCount(doc.paragraphs.slice(task.from - 1, task.to).join(' ')) }
    }
    const next = today ? nextReadingSection(records.reading, activity.level, LITERATURE.filter((text) => !materialWithdrawn(records.pruning, 'literature', text.id))) : undefined
    return next?.doc.id === doc.id ? next : undefined
  })
  const [resumeParagraph] = useState(() => !today && !section && !params.has('paragraph') ? readingProgress(doc, records.reading) : 0)
  const [positionMessage, setPositionMessage] = useState(() => {
    const explicit = params.get('paragraph')
    return explicit !== null && /^\d+$/u.test(explicit) && Number(explicit) < doc.paragraphs.length ? `接着读第 ${Number(explicit) + 1} 段` : resumeParagraph > 0 ? `接着读第 ${resumeParagraph} 段` : ''
  })
  const paged = doc.paragraphs.length > PAGED_ABOVE
  const pages = paged ? Math.ceil(doc.paragraphs.length / PAGE_PARAGRAPHS) : 1
  const [page, setPage] = useState(() => {
    if (!paged) return 0
    const explicit = params.get('paragraph')
    return pageOf(explicit !== null && /^\d+$/u.test(explicit) ? Number(explicit) + 1 : section?.from ?? resumeParagraph)
  })
  const turned = useRef(false)
  const offset = page * PAGE_PARAGRAPHS
  const shown = paged ? doc.paragraphs.slice(offset, offset + PAGE_PARAGRAPHS) : doc.paragraphs
  const cancelInitialAlignment = useRef(false)
  // The chapter chosen in the 章节 menu; turning the page (or 从头读) goes back to the page's own chapter.
  const [chosenChapter, setChosenChapter] = useState<number>()
  const turn = (next: number) => { cancelInitialAlignment.current = true; turned.current = true; setChosenChapter(undefined); setPage(next) }
  const [sessionId] = useState(() => `r-${crypto.randomUUID()}`)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const started = useRef(0)
  const lookups = useRef(0)
  const pending = useRef(false)
  const completed = useRef(false)
  const mounted = useRef(false)
  const savedInput = useRef<ReadingInput | undefined>(undefined)
  const startParagraph = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const article = useRef<HTMLElement>(null)
  const practiceTrigger = useRef<HTMLButtonElement>(null)
  useFreeReading(doc, !today, article, page)
  const [practiceRange, setPracticeRange] = useState<{ from: number; to: number }>()
  const openPractice = () => {
    if (practiceRange) { setPracticeRange(undefined); return }
    if (section) { setPracticeRange({ from: section.from, to: section.to }); return }
    const viewport = article.current?.closest('.reader-main')?.getBoundingClientRect()
    const visible = [...(article.current?.querySelectorAll<HTMLElement>('[data-reading-number]') ?? [])]
      .find((paragraph) => paragraph.getBoundingClientRect().bottom > (viewport?.top ?? 0) + 20)
    const from = Number(visible?.dataset.readingNumber ?? 1)
    setPracticeRange({ from, to: Math.min(doc.paragraphs.length, from + Math.min(5, QUANTITIES[activity.level].paragraphs) - 1) })
  }
  const words = useMemo(() => doc.paragraphs.reduce((sum, paragraph) => sum + wordCount(paragraph), 0), [doc])
  // After turning a page, start reading at its top.
  const pendingJump = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!turned.current) return
    turned.current = false
    const wanted = pendingJump.current ?? offset + 1
    pendingJump.current = undefined
    const target = article.current?.querySelector<HTMLElement>(`[data-reading-number="${wanted}"]`)
    if (wanted === offset + 1) article.current?.closest('.reader-main')?.scrollTo({ top: 0 })
    else target?.scrollIntoView({ block: 'start' })
    target?.focus({ preventScroll: true })
  }, [offset])

  useEffect(() => {
    mounted.current = true
    started.current = performance.now()
    const target = section ? startParagraph.current : title.current
    const paragraph = params.get('paragraph')
    const located = paragraph !== null && /^\d+$/u.test(paragraph) ? article.current?.querySelector<HTMLElement>(`[data-paragraph="${paragraph}"]`)
      : resumeParagraph > 0 ? article.current?.querySelector<HTMLElement>(`[data-reading-number="${resumeParagraph}"]`) : undefined
    let live = true
    const align = () => {
      if (cancelInitialAlignment.current) return
      if (located) located.scrollIntoView({ block: 'center' })
      else if (section) target?.scrollIntoView({ block: 'start' })
    }
    if (located) { align(); located.focus({ preventScroll: true }) }
    else if (section) align()
    else { title.current?.focus({ preventScroll: true }); document.querySelector('.reader-main')?.scrollTo({ top: 0 }) }
    // The reading serif may finish loading after this first alignment; the paragraphs
    // above then rewrap, so align once more when the fonts are ready.
    if (located || section) void document.fonts?.ready.then(() => { if (live) align() })
    return () => { live = false; mounted.current = false }
  }, [section, params, resumeParagraph])
  useEffect(() => {
    if (!section) return
    return tracker?.subscribe(() => { if (!savedInput.current) lookups.current += 1 })
  }, [section, tracker])

  const finish = async () => {
    if (!section || pending.current || completed.current) return
    pending.current = true
    setSaving(true)
    setError(undefined)
    const input = savedInput.current ??= {
      kind: 'section', source: 'literature', docId: doc.id, from: section.from, to: section.to, words: section.words,
      seconds: Math.min(86_400, Math.max(0.001, (performance.now() - started.current) / 1000)), lookups: lookups.current, sessionId, ...activity.context,
      // SourceRef.paragraph is 0-based, as the reader's data-paragraph and ?paragraph= are.
      sourceRef: { kind: 'literature', id: doc.id, label: doc.title, paragraph: section.from - 1 },
    }
    try { await recordReading(input); completed.current = true; if (mounted.current) void navigate('/') }
    catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : '阅读记录没有保存上。') }
    finally { pending.current = false; if (mounted.current) setSaving(false) }
  }
  /** Go to paragraph `number` (1-based), turning the page first when the book is paged. */
  const jump = (number: number, message: string) => {
    setPositionMessage(message)
    if (paged && pageOf(number) !== page) { pendingJump.current = number; turn(pageOf(number)); return }
    cancelInitialAlignment.current = true
    const target = article.current?.querySelector<HTMLElement>(`[data-reading-number="${number}"]`)
    target?.scrollIntoView({ block: 'start' }); target?.focus({ preventScroll: true })
  }
  const chapters = imported?.chapters ?? []
  // Several chapters can start on one page (a book under 300 paragraphs is all one page), so the menu
  // keeps the one chosen instead of snapping back to the chapter the page starts in.
  const chapter = chapters.find((entry) => entry.from === chosenChapter) ?? [...chapters].reverse().find((entry) => entry.from <= offset + 1) ?? chapters[0]
  return <div className="page3 page5-fixed reader5">
    <ReadingTools root={article} />
    <PageHead toolbar titleLang="fr" title={doc.title} headingRef={title} info={doc.uploaded && !imported?.processed ? `${uploadedAuthor(doc.author)} · ${doc.paragraphs.length} 段 · ${words} 词` : `${doc.uploaded ? uploadedAuthor(doc.author) : doc.author} · ${doc.level} · ${words} 词`} actions={<>{chapters.length > 1 && !today && !section && <select aria-label="章节" value={chapter ? String(chapter.from) : ''}
      onChange={(event) => { const from = Number(event.target.value); jump(from, `跳到第 ${from} 段`); setChosenChapter(from) }}>
      {chapters.map((entry) => <option key={entry.from} value={entry.from} lang="fr">{entry.title}</option>)}
    </select>}{!today && !section && <button type="button" className="btn3 quiet" onClick={() => { jump(1, '从第 1 段开始读'); setChosenChapter(undefined) }}>从头读</button>}{practiceOpen && <button ref={practiceTrigger} type="button" className="btn3" aria-expanded={Boolean(practiceRange)} onClick={openPractice}>出题练习</button>}</>} />
    <span className="sr-only" role="status">{positionMessage}</span>
    <SupplementalNotes placement="literature" />
    <div className={practiceRange ? "material5-layout" : "reader5-body"}>
    <div className="reader-main page5-scroll" tabIndex={0} aria-label="文学阅读区">
      <article tabIndex={-1} data-reading-source={doc.title} data-source-kind="literature" data-source-id={doc.id} data-source-label={doc.title} ref={article} className="reader-article literature3-reader" lang="fr">

        {section && <p className="reader-note reading3-section-note" lang="zh">今天这一节：第 {section.from}–{section.to} 段 · 约 {section.words} 词</p>}
        <ParagraphExplanations title={doc.title} sourceRef={{ kind: 'literature', id: doc.id, label: doc.title }}>
          <div className="reader-page">
            {shown.map((text, index) => {
              const number = offset + index + 1
              const inSection = section && number >= section.from && number <= section.to
              return <div key={number} className={`reading3-range${inSection ? ' is-today' : ''}`} ref={number === section?.from ? startParagraph : undefined}
                role={number === section?.from ? 'group' : undefined} aria-label={number === section?.from ? `今天从第 ${number} 段开始` : undefined}>
                <ReadingParagraph text={text} number={number} />
                {number === section?.to && <div className="reading3-finish" lang="zh">
                  {error && <p className="error3" role="alert">{error}</p>}
                  <button type="button" className="btn3 primary" disabled={saving} onClick={() => void finish()}>{saving ? '正在保存…' : error ? '重试保存阅读记录' : '今天读完了'}</button>
                </div>}
              </div>
            })}
          </div>
        </ParagraphExplanations>
      </article>
      {paged && <Pager page={page + 1} pages={pages} label="翻页" onChange={(next) => turn(next - 1)} />}
    </div>
    {practiceRange && <MaterialPractice key={`${practiceRange.from}-${practiceRange.to}`} input={{ kind: 'literature', id: doc.id, range: practiceRange }}
      onClose={() => { setPracticeRange(undefined); practiceTrigger.current?.focus() }} onLocate={(position, evidence) => locateMaterialEvidence(article.current, position, evidence)} />}
    </div>
  </div>
}
