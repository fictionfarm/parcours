import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { MagnifyingGlass } from '@phosphor-icons/react'
import { materialWithdrawn } from '@/learn/pruning.mjs'
import type { CahiersArchiveIndex } from '@/lib/api'
import { ApiError, libraryApi } from '../api'
import { LITERATURE } from '../learn/reading'
import { RecordsContext } from '../learn/recordsContext'
import { useUploadedBooks } from '../learn/uploadedBooks'
import { ToolbarActions } from '../shell/toolbarSlots'
import { Cover } from '../ui/Cover'
import { useContextMenuRegion, type ContextMenuItem } from '../ui/contextMenuRegistry'
import { Empty } from '../ui/Empty'
import { useShelfBooks, useShelfLiterature, type ShelfItem } from './shelfItems'
import { textbookApi } from '../textbook/api'
import { pageRange, pagesIn, pageUrl } from '../textbook/model'
import type { Textbook, Unit } from '../textbook/types'
import { unitStepLinks } from '../textbook/unitStepLinks'
import { TodayPlanContext } from '../learn/useTodayPlan'
import './shelf8.css'
import { SettingsLink } from '../shell/settingsLink'
import { catalogApi } from '../learn/catalog'

/* 书架 (Neon, 2026-12-06). One page, four tabs drawn by the toolbar: 课本, 文学, 电影手册, 书库.
   The first three share one layout: on the left the one being read as a strip (where it was left,
   one button to go on) over the whole shelf as covers; on the right what is inside the chosen cover:
   a textbook's units with their steps, a text's chapters or the paragraph it was left at, an issue's
   articles. Choosing a cover changes the right side in place; opening happens from there.
   书库 (BookLibrary.tsx) is where files come in and are organised. */

type Kind = 'textbooks' | 'literature' | 'cahiers'
const NAMES: Record<Kind, string> = { textbooks: '课本', literature: '文学', cahiers: '电影手册' }

export function ShelfPage({ kind }: { kind: Kind }) {
  const [query, setQuery] = useState('')
  return <div className="page3 page5-fixed v8-page v8-shelf" data-kind={kind}>
    <h1 className="sr-only">{NAMES[kind]}</h1>
    <ToolbarActions><label className="v8-search"><MagnifyingGlass size={14} aria-hidden="true" />
      <input className="v8-input" type="search" value={query} placeholder="筛选书名或作者" aria-label="筛选书名或作者" onChange={(event) => setQuery(event.target.value)} /></label></ToolbarActions>
    {kind === 'textbooks' ? <Textbooks query={query} /> : kind === 'literature' ? <Literature query={query} /> : <Cahiers query={query} />}
  </div>
}

/** The one opened last leads; the rest keep the shelf's order. */
function leadOf(items: ShelfItem[]) {
  return items.filter((item) => item.at).sort((a, b) => b.at!.localeCompare(a.at!))[0] ?? items[0]
}
const matches = (query: string, ...texts: (string | undefined)[]) => {
  const wanted = query.trim().toLocaleLowerCase('fr')
  return !wanted || texts.some((text) => text?.toLocaleLowerCase('fr').includes(wanted))
}
const openLabel = (item: ShelfItem) => item.done > 0 && item.done < 1 ? '继续读' : '打开'

function Textbooks({ query }: { query: string }) {
  const records = useContext(RecordsContext)?.records
  const plan = useContext(TodayPlanContext)
  const { items, loading, failed, retry } = useShelfBooks()
  const [chosen, setChosen] = useState<string>()
  const shown = items.filter((item) => !materialWithdrawn(records?.pruning, 'textbook', item.id))
  if (failed) return <Empty title="课本列表或进度读取失败" action={<button type="button" className="btn3" onClick={retry}>重试</button>} alert />
  if (loading) return <p className="v8-loading" role="status">正在读取课本…</p>
  if (!shown.length) return <Empty title="还没有导入课本" action={<Link className="btn3 primary" to="/library/books">去书库导入</Link>} />
  const mainline = shown.find((item) => item.id === plan?.position.current?.bookId)
  // A whole book under the chosen start level: none of its units done, all of them skipped.
  const belowStart = (id: string) => { const units = plan?.position.units.filter((unit) => unit.bookId === id) ?? []; return units.length > 0 && units.every((unit) => unit.skipped) }
  const lead = leadOf(shown)
  const selected = shown.find((item) => item.id === chosen) ?? lead
  return <Shelf kind="textbooks" items={shown} query={query} lead={lead} selected={selected} choose={setChosen}
    tag={lead === mainline ? { text: '当前主线', tone: 'slate' } : lead.done > 0 ? { text: '正在读', tone: 'oat' } : undefined}
    leadTitle={lead === mainline && plan?.position.current ? `${lead.title} · Unité ${plan.position.current.unit}` : lead.title}
    tagOf={(item) => item === mainline ? '主线中' : belowStart(item.id) ? '起点以下 · 已跳过' : undefined}>
    <TextbookPreview key={selected.id} item={selected} />
  </Shelf>
}

/** A bundled textbook's units, each with its steps; an import or Édito has no unit list here and just opens. */
function TextbookPreview({ item }: { item: ShelfItem }) {
  const bundled = /^\/library\/textbooks\/(?!imported\/)[^/]+(\/[^/]+)?$/u.test(item.to)
  const [book, setBook] = useState<Textbook>()
  useEffect(() => {
    if (!bundled) return
    let live = true
    void textbookApi.book(item.id).then((value) => { if (live) setBook(value) }).catch(() => undefined)
    return () => { live = false }
  }, [bundled, item.id])
  const units = book?.id === item.id ? book.units : []
  return <>
    <PreviewHead item={item} action={<Link className="btn3 small" to={item.to} aria-label={`${openLabel(item)} ${item.title}`}>{openLabel(item)}</Link>} />
    {units.length > 0 ? <ul className="v8-unit-list" aria-label="单元">{units.map((unit) => <UnitCard key={unit.unit} book={book!} unit={unit} />)}</ul>
      : <p className="v8-meta v8-shelf-note">{bundled ? book ? '这本没有单元目录。' : '正在读取目录…' : item.to.includes('/imported/') ? '导入的课本从目录页进入。' : '在本机的 PDF 里读。'}</p>}
    {bundled && <Link className="btn3 quiet small v8-shelf-more" to={`/library/textbooks/${encodeURIComponent(item.id)}`}>完整目录与音频</Link>}
  </>
}
const STEP_SHORT: Record<string, string> = { input: '输入', focus: '聚焦', vocabulary: '词汇', output: '输出', fluency: '流利', quiz: '测验' }
function UnitCard({ book, unit }: { book: Textbook; unit: Unit }) {
  const records = useContext(RecordsContext)?.records, plan = useContext(TodayPlanContext)
  const links = plan ? unitStepLinks(book, unit, plan, records) : undefined
  const first = pagesIn(book.pages, unit)[0]
  const title = unit.title.replace(/^Unit[eé]\s+\d+\s*[-–—·:]?\s*/iu, '')
  const name = <span lang="fr">Unité {unit.unit}{title && ` · ${title}`}</span>
  const started = links?.steps.some(({ step }) => step.status === 'complete' || step.status === 'active')
  // Below the chosen start level: marked as skipped, every step still open.
  const state = links?.isCurrent ? { text: '当前主线', tone: 'slate' } : links?.progress.complete ? { text: '已完成', tone: 'sage' } : links?.skipped ? { text: '已跳过', tone: 'oat' }
    : links ? { text: started ? '进行中' : '未开始', tone: undefined } : undefined
  return <li className="v8-unit-card" data-current={links?.isCurrent || undefined}>
    <div className="v8-unit-head">
      {first ? <Link className="v8-unit-title" to={pageUrl(book.id, first.key)}>{name}</Link> : <span className="v8-unit-title">{name}</span>}
      {state && <span className="v8-tag" data-tone={state.tone}>{state.text}</span>}
    </div>
    <p className="v8-meta">{pageRange(unit)}</p>
    {links && <ul className="v8-unit-pills" aria-label="各步">{links.steps.filter(({ step }) => step.status !== 'not-applicable').map(({ step, to, unavailable, label }) => {
      const text = <>{step.status === 'complete' && <span aria-hidden="true">✓ </span>}{STEP_SHORT[step.id] ?? step.name}<span className="sr-only">，{label}</span></>
      return <li key={step.id}>{unavailable ? <span className="v8-pill" data-status="locked">{text}</span> : <Link className="v8-pill" data-status={step.status} to={to} title={`${step.name} · ${label}`}>{text}</Link>}</li>
    })}</ul>}
  </li>
}

function Literature({ query }: { query: string }) {
  const uploaded = useUploadedBooks().books
  const items = useShelfLiterature(uploaded)
  const [chosen, setChosen] = useState<string>()
  if (!items.length) return <Empty title="还没有文学书目" action={<Link className="btn3 primary" to="/library/books">去书库导入</Link>} />
  const lead = leadOf(items)
  const selected = items.find((item) => item.id === chosen) ?? lead
  const paragraphOf = (item: ShelfItem) => Number(new URLSearchParams(item.to.split('?')[1] ?? '').get('paragraph') ?? -1)
  const at = paragraphOf(selected)
  // Where a bundled text was left: the paragraph itself, so the shelf already shows what comes next.
  const doc = LITERATURE.find((entry) => entry.id === selected.id)
  const excerpt = doc?.paragraphs.slice(Math.max(0, at), Math.max(0, at) + 3)
  const chapters = uploaded.find((book) => book.id === selected.id)?.chapters ?? []
  const base = `/library/literature/${encodeURIComponent(selected.id)}`
  return <Shelf kind="literature" items={items} query={query} lead={lead} selected={selected} choose={setChosen}
    tag={lead.done > 0 && lead.done < 1 ? { text: '正在读', tone: 'oat' } : undefined} leadTitle={lead.title}
    leadAction={paragraphOf(lead) >= 0 ? `继续读第 ${paragraphOf(lead) + 1} 段` : undefined}>
    <PreviewHead item={selected} />
    {chapters.length > 0 ? <ul className="v8-unit-list" aria-label="章节">{chapters.map((chapter, index) => {
      const state = at >= chapter.to ? '已读' : at >= chapter.from - 1 && at >= 0 ? '正在读' : undefined
      return <li key={index}><Link className="v8-unit-card v8-chapter" to={`${base}?paragraph=${Math.max(0, chapter.from - 1)}`}>
        <span className="v8-unit-title" lang="fr">{chapter.title}</span>
        <span className="v8-meta">第 {chapter.from}–{chapter.to} 段{state && ` · ${state}`}</span>
      </Link></li>
    })}</ul> : excerpt && excerpt.length > 0 ? <div className="v8-shelf-excerpt" lang="fr" aria-label={at >= 0 ? '读到这里' : '开头'}>{excerpt.map((text, index) => <p key={index}>{text}</p>)}</div>
      : <p className="v8-meta v8-shelf-note">还没有章节目录。</p>}
    <Link className="btn3 primary v8-shelf-enter" to={selected.to} aria-label={`${openLabel(selected)} ${selected.title}`}>{selected.done > 0 && selected.done < 1 ? '继续读' : '进入阅读'}</Link>
  </Shelf>
}

function PreviewHead({ item, action }: { item: ShelfItem; action?: ReactNode }) {
  return <header className="v8-shelf-preview-head">
    <div><h2 lang="fr">{item.title}</h2><p className="v8-meta">{item.meta}</p></div>
    {action}
  </header>
}

/** The shared frame: the strip for the one being read, the covers, and the chosen cover's inside on the right. */
function Shelf({ kind, items, query, lead, selected, choose, tag, leadTitle, leadAction, tagOf, children }: {
  kind: Kind; items: ShelfItem[]; query: string; lead: ShelfItem; selected: ShelfItem; choose: (id: string) => void
  tag?: { text: string; tone: string }; leadTitle: string; leadAction?: string; tagOf?: (item: ShelfItem) => string | undefined; children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  useContextMenuRegion(root, ({ target }) => {
    const item = items.find((entry) => entry.id === target.closest<HTMLElement>('[data-shelf-id]')?.dataset.shelfId)
    if (!item) return []
    const menu: ContextMenuItem[] = [{ id: 'open', label: openLabel(item), run: () => { void navigate(item.to) } }]
    const contents = kind === 'textbooks' && /^\/library\/textbooks\/([^/]+)\/[^/]+$/u.exec(item.to)
    if (contents && !item.to.includes('/imported/')) menu.push({ id: 'contents', label: '查看目录与信息', run: () => { void navigate(`/library/textbooks/${contents[1]}`) } })
    // An import is catalogued in 书库: its title, author and organising are there.
    if (/^book-[a-f0-9]{16}$/u.test(item.id)) menu.push({ id: 'catalogue', label: '查看目录与信息', run: () => { void navigate(`/library/books/${item.id}`) } })
    menu.push({ id: 'copy', label: '拷贝标题', separator: true, run: () => navigator.clipboard?.writeText(item.title) })
    menu.push({ id: 'books', label: '去书库整理', run: () => { void navigate('/library/books') } })
    return menu
  })
  const shown = items.filter((item) => matches(query, item.title, item.line, item.meta))
  return <div className="v8-shelf-split" ref={root}>
    <div className="v8-shelf-left">
      <section className="v8-zone v8-ribbon" aria-label="正在读" data-shelf-id={lead.id}>
        <Cover id={lead.id} title={lead.title} line={lead.line} kind={lead.kind} image={lead.image} />
        <div className="v8-ribbon-info">
          {tag && <span className="v8-tag" data-tone={tag.tone}>{tag.text}</span>}
          <p className="v8-ribbon-title" lang="fr">{leadTitle}</p>
          <p className="v8-meta">{lead.meta}</p>
          {lead.done > 0 && <p className="v8-ribbon-progress"><span className="v8-bar" data-tone={kind === 'literature' ? 'oat' : undefined} style={{ '--share': lead.done } as CSSProperties} aria-hidden="true"><span /></span><span className="v8-meta">{Math.round(lead.done * 100)}%</span></p>}
        </div>
        <Link className="btn3 primary" to={lead.to} aria-label={`${openLabel(lead)} ${lead.title}`}>{leadAction ?? (lead.done > 0 && lead.done < 1 ? '继续阅读' : '打开')}</Link>
      </section>
      {shown.length === 0 ? <Empty title="没有符合的书" /> : <ul className="v8-covers" aria-label={`全部${NAMES[kind]}`}>{shown.map((item) => <li key={item.id} data-shelf-id={item.id}>
        <button type="button" className="v8-cover-pick" aria-pressed={item === selected} onClick={() => choose(item.id)} onDoubleClick={() => { void navigate(item.to) }}>
          <Cover id={item.id} title={item.title} line={item.line} kind={item.kind} image={item.image} />
          <span className="v8-cover-title" lang="fr">{item.coverCaption ?? item.caption ?? item.title}</span>
          <span className="v8-meta">{[tagOf?.(item), item.meta].filter(Boolean).join(' · ')}</span>
        </button>
      </li>)}</ul>}
    </div>
    <aside className="v8-zone v8-shelf-preview" aria-label={`${selected.title} 里面`}>{children}</aside>
  </div>
}

type Issue = CahiersArchiveIndex['issues'][number]

/** 电影手册: every issue as a cover; the chosen issue's articles on the right. An article opens the reader. */
function Cahiers({ query }: { query: string }) {
  const records = useContext(RecordsContext)?.records
  const [index, setIndex] = useState<CahiersArchiveIndex>()
  // 409: the issues have never been gathered (设置 → 资料来源 → 电影手册 → 重新整理), which is not a failure to read them.
  const [missing, setMissing] = useState<'unset' | 'failed'>()
  const [chosen, setChosen] = useState<string>()
  useEffect(() => {
    let live = true
    void libraryApi.cahiersIndex().then((value) => { if (live) setIndex(value) })
      .catch((reason: unknown) => { if (live) setMissing(reason instanceof ApiError && reason.status === 409 ? 'unset' : 'failed') })
    return () => { live = false }
  }, [])
  const root = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const issues = index?.issues.filter((entry) => !materialWithdrawn(records?.pruning, 'magazine', entry.id)) ?? []
  const readable = (entry: Issue) => entry.articles.filter((piece) => !materialWithdrawn(records?.pruning, 'magazine', piece.id))
  const line = (entry: Issue) => entry.number ? `N° ${entry.number}` : entry.title
  // When each article was last read: the issue read last leads, and the article left last is where it goes on.
  const readAt = new Map<string, string>()
  for (const entry of records?.reading ?? []) if (entry.to > 0 && entry.at > (readAt.get(entry.docId) ?? '')) readAt.set(entry.docId, entry.at)
  const items: (ShelfItem & { issue: Issue })[] = issues.map((entry) => {
    const pieces = readable(entry), read = pieces.filter((piece) => readAt.has(piece.id))
    const last = [...read].sort((a, b) => readAt.get(b.id)!.localeCompare(readAt.get(a.id)!))[0]
    const next = last ?? pieces[0]
    return { issue: entry, id: entry.id, kind: 'magazine', image: catalogApi.coverUrl(entry.id), title: pieces[0]?.title ?? entry.title, line: line(entry), caption: entry.number ? `${entry.title} · N° ${entry.number}` : entry.title,
      // Every cover here is the same magazine: its name pushed the month and number out of the two lines (2026-12-10).
      coverCaption: [entry.title.replace(/^Cahiers du cin[ée]ma\s*[·—–-]\s*/iu, ''), entry.number && `N° ${entry.number}`].filter(Boolean).join(' · '),
      meta: `${pieces.length} 篇${read.length ? ` · 读过 ${read.length} 篇` : ''}`, to: next ? `/library/cahiers/${encodeURIComponent(next.id)}` : '/library/cahiers',
      done: pieces.length ? read.length / pieces.length : 0, at: last ? readAt.get(last.id) : undefined }
  })
  const lead = items.length ? leadOf(items.filter((item) => readable(item.issue).length > 0).length ? items.filter((item) => readable(item.issue).length > 0) : items) as typeof items[number] : undefined
  const selected = items.find((item) => item.id === chosen) ?? lead
  useContextMenuRegion(root, ({ target }) => {
    const id = target.closest<HTMLElement>('[data-article-id]')?.dataset.articleId
    const piece = selected && readable(selected.issue).find((entry) => entry.id === id)
    if (!piece) return []
    return [
      { id: 'open', label: '读这一篇', run: () => { void navigate(`/library/cahiers/${encodeURIComponent(piece.id)}`) } },
      { id: 'copy', label: '拷贝标题', separator: true, run: () => navigator.clipboard?.writeText(piece.title) },
    ]
  })
  if (missing === 'unset') return <Empty title="还没整理过期刊" action={<SettingsLink className="btn3 primary">去设置里整理</SettingsLink>} />
  if (missing === 'failed') return <Empty title="期刊索引暂时读不到" alert />
  if (!index) return <p className="v8-loading" role="status">正在读取期刊…</p>
  if (!lead || !selected) return <Empty title="还没有期刊" action={<Link className="btn3 primary" to="/library/books">去书库导入</Link>} />
  const articles = readable(selected.issue), first = articles[0]
  const rows: ReactNode[] = []
  let lastSection: string | undefined
  for (const piece of articles) {
    if (piece.section && piece.section !== lastSection) rows.push(<li key={`section-${piece.id}`} className="v8-rows-group" lang="fr">{piece.section}</li>)
    lastSection = piece.section
    rows.push(<li key={piece.id} data-article-id={piece.id}><Link className="v8-unit-card v8-chapter" to={`/library/cahiers/${encodeURIComponent(piece.id)}`}>
      <span className="v8-unit-title" lang="fr">{piece.title}</span>
      <span className="v8-meta">{[piece.author || '署名不详', `${piece.readMinutes} 分钟`, piece.level, readAt.has(piece.id) ? '读过' : undefined].filter(Boolean).join(' · ')}</span>
    </Link></li>)
  }
  return <div ref={root} className="v8-shelf-host"><Shelf kind="cahiers" items={items} query={query} lead={lead} selected={selected} choose={setChosen}
    tag={lead.at ? { text: `本期在读 · ${lead.line}`, tone: 'sage' } : { text: lead.line ?? '最新一期', tone: 'sage' }} leadTitle={lead.title}
    leadAction={lead.at ? '继续精读' : '从第一篇读'}>
    <header className="v8-shelf-preview-head">
      <div><h2 lang="fr">{selected.caption}</h2><p className="v8-meta">{articles.length} 篇 · {articles.reduce((sum, piece) => sum + piece.readMinutes, 0)} 分钟</p></div>
    </header>
    <ul className="v8-unit-list" aria-label="本期文章">{rows}</ul>
    {first && <Link className="btn3 primary v8-shelf-enter" to={`/library/cahiers/${encodeURIComponent(first.id)}`}>从第一篇读</Link>}
  </Shelf></div>
}
