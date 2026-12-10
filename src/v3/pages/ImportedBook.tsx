import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ReadingTools } from '../reading/ReadingTools'
import { ReadingChrome } from '../reading/ReadingChrome'
import { MaterialPractice } from '../materials/MaterialPractice'
import { locateMaterialEvidence } from '../materials/locate'
import { PageHead } from '../ui/PageHead'
import { uploadedBooksApi, type ImportedTextbook, type ImportedTextbookPages } from '../learn/uploadedBooks'
import '@/features/seance/reader.css'
import './pages7.css'
import './library7.css'
import { DottedText, DottedWords } from '../reading/DottedWords'

/* 课本 › a textbook imported in 书库 and organised: its sections (/library/textbooks/imported/:id) and its
   pages, read a spread at a time (…/pages/:page). 书库 itself only lists it (docs/tasks/library-redesign-contract.md §5). */

type Loaded<T> = { key: string; value?: T; error?: string }
function useLoad<T>(key: string | undefined, load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<Loaded<T>>()
  const loader = useRef(load)
  useEffect(() => { loader.current = load })
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    loader.current(controller.signal).then((value) => { if (!controller.signal.aborted) setState({ key, value }) })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setState({ key, error: reason instanceof Error ? reason.message : '这本书没有打开。' }) })
    return () => controller.abort()
  }, [key])
  const current = state?.key === key ? state : undefined
  return { value: current?.value, error: current?.error, loading: Boolean(key) && !current }
}

const Back = () => <Link className="btn3" to="/library/textbooks">回到课本</Link>
const Failed = ({ text }: { text: string }) => <div className="page3"><p className="error3" role="alert">{text}</p><Back /></div>
const contentsUrl = (id: string) => `/library/textbooks/imported/${encodeURIComponent(id)}`
const pageUrl = (id: string, page: number | string) => `${contentsUrl(id)}/pages/${page}`

/** /library/books/:id/pages/:page, the old address of an imported textbook's pages (examples and words saved before). */
export function LegacyImportedPageRedirect() {
  const { id = '', page = '1' } = useParams()
  return <Navigate replace to={pageUrl(id, page)} />
}

const pageSpan = (from: number, to: number) => from === to ? `p. ${from}` : `p. ${from}–${to}`
const within = (pages: number[], from: number, to: number) => pages.filter((page) => page >= from && page <= to)

/** /library/textbooks/imported/:id: an imported textbook's sections, each opening at its first page. */
export function ImportedTextbookContentsPage() {
  const { id = '' } = useParams()
  return <TextbookContents id={id} />
}

function TextbookContents({ id }: { id: string }) {
  const textbook = useLoad<ImportedTextbook>(id, (signal) => uploadedBooksApi.textbook(id, signal))
  if (textbook.loading) return <div className="page3"><p className="note3">正在读取目录…</p></div>
  if (!textbook.value) return <Failed text={textbook.error ?? '目录没有读出来。'} />
  const book = textbook.value
  return <div className="page3 page5-fixed rd-books">
    <PageHead titleLang="fr" title={book.title} info={`教材 · ${book.level} · ${book.pageCount} 页${book.textSource === 'ocr' ? ' · 识别文字' : ''}`} />
    <div className="rd-imported-contents" tabIndex={-1}>
      <ul className="rd-books-rows" aria-label="各节">{book.sections.map((section) => {
        const exercises = within(book.exercisePages, section.pages.from, section.pages.to), listening = within(book.listeningPages, section.pages.from, section.pages.to)
        return <li key={`${section.pages.from}-${section.title}`}>
          <Link className="rd-books-row" to={pageUrl(book.id, section.pages.from)}>
            <span className="rd-books-main">
              <span className="rd-books-title" lang="fr">{section.title}</span>
              <span className="rd-books-meta">{pageSpan(section.pages.from, section.pages.to)}</span>
            </span>
            <span className="rd-imported-tags">
              {exercises.length > 0 && <span>练习 {exercises.map((page) => `p. ${page}`).join('、')}</span>}
              {listening.length > 0 && <span>听力 {listening.map((page) => `p. ${page}`).join('、')}</span>}
            </span>
          </Link>
        </li>
      })}</ul>
    </div>
  </div>
}

/** /library/textbooks/imported/:id/pages/:page: two consecutive PDF pages (one at the end), the practice on what is shown. */
export function ImportedTextbookPage() {
  const { id, page } = useParams()
  return <ReadingChrome key={`${id}:${page}`}><ImportedTextbookReader /></ReadingChrome>
}

function ImportedTextbookReader() {
  const { id = '', page: pageParam = '' } = useParams()
  const navigate = useNavigate()
  const textbook = useLoad<ImportedTextbook>(id, (signal) => uploadedBooksApi.textbook(id, signal))
  const first = Number(pageParam)
  const total = textbook.value?.pageCount
  const valid = Number.isInteger(first) && first >= 1 && (!total || first <= total)
  const shown = total && valid ? (first + 1 <= total ? [first, first + 1] : [first]) : undefined
  const pages = useLoad<ImportedTextbookPages>(shown ? `${id}:${shown.join(',')}` : undefined, (signal) => uploadedBooksApi.textbookPages(id, shown!, signal))
  const article = useRef<HTMLElement>(null), practiceTrigger = useRef<HTMLButtonElement>(null)
  const [practice, setPractice] = useState(false)
  if (textbook.loading) return <div className="page3"><p className="note3">正在打开教材…</p></div>
  if (!textbook.value) return <Failed text={textbook.error ?? '教材没有打开。'} />
  const book = textbook.value
  if (!valid) return <Failed text={`页码需要在 1–${book.pageCount} 之间。`} />
  const go = (next: number) => { setPractice(false); void navigate(pageUrl(id, next)) }
  const reading = pages.value
  const ocr = reading?.accuracy === 'ocr'
  const span = shown!.length > 1 ? `PDF 第 ${shown![0]}–${shown![1]} 页` : `PDF 第 ${shown![0]} 页`
  return <div className="page3 page5-fixed reader5">
    <ReadingTools root={article} />
    <PageHead toolbar titleLang="fr" title={book.title} info={`${span} / ${book.pageCount}${reading?.section ? ` · ${reading.section}` : ''}`} actions={<>
      <button ref={practiceTrigger} type="button" className="btn3" disabled={!reading || book.organised === false} title={book.organised === false ? '整理后才能出题' : undefined} aria-expanded={practice} onClick={() => setPractice(!practice)}>出题练习</button>
      <Link className="btn3 quiet" to={contentsUrl(id)}>目录</Link>
      <button type="button" className="btn3 quiet" disabled={first <= 1} onClick={() => go(Math.max(1, first - 2))}>上一页</button>
      <button type="button" className="btn3 quiet" disabled={shown!.at(-1)! >= book.pageCount} onClick={() => go(shown!.at(-1)! + 1)}>下一页</button>
    </>} />
    <div className={practice ? 'reader5-body material5-layout' : 'reader5-body'}>
      <div className="reader-main page5-scroll" tabIndex={0} aria-label="教材阅读区">
        {pages.error && <p className="error3" role="alert">{pages.error}</p>}
        {pages.loading && <p className="note3">正在读取这几页…</p>}
        {reading && <DottedWords><article tabIndex={-1} ref={article} className="reader-article" lang="fr" data-reading-source={book.title} data-source-kind="textbook" data-source-id={book.id}
          data-source-label={book.title} data-accuracy={ocr ? 'ocr' : 'original'}>
          {ocr && <p className="reader-scan-note" lang="zh">识别文字，待核对。这本教材是扫描版，文字由这台 Mac 识别，可能有串栏和错字。</p>}
          {reading.pages.map((entry) => <section key={entry.page} className="reader-page rd-imported-page" data-material-page={entry.page} data-page={entry.page} tabIndex={-1} aria-label={`PDF 第 ${entry.page} 页`}>
            <span className="reader-folio" aria-hidden="true">p. {entry.page}</span>
            {entry.text.split('\n').filter((line) => line.trim()).map((line, index) => <p key={index}><DottedText text={line} /></p>)}
          </section>)}
        </article></DottedWords>}
      </div>
      {practice && reading && <MaterialPractice key={shown!.join(',')} input={{ kind: 'textbook', id: book.id, pages: shown! }}
        onClose={() => { setPractice(false); practiceTrigger.current?.focus() }} onLocate={(position, evidence) => locateMaterialEvidence(article.current, position, evidence)} />}
    </div>
  </div>
}
