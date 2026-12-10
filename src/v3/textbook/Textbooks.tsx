import { ProgressWarning } from './ProgressWarning'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useBook } from './context'
import { mediaLabel, pageRange, pagesIn, pageUrl, unpagedMedia } from './model'
import type { Medium } from './types'
import { UnitSteps } from './UnitSteps'
import '../pages/tools7.css'
import './contents7.css'

export function MediaList({ media, page }: { media: Medium[]; page?: number }) {
  const { play } = useBook()
  return <ul className="textbook3-media-list">{media.map((medium) => <li key={medium.id}>
    <button type="button" className="btn3 quiet" onClick={(event) => play(medium, event.currentTarget, medium.locations.find((location) => location.page === page)?.page ?? medium.page ?? medium.locations.find((location) => location.page != null)?.page ?? undefined)}>播放 {mediaLabel(medium)}</button>
  </li>)}</ul>
}
export function BookContents() {
  const { book, progress } = useBook()
  const [chosen, setChosen] = useState<string>()
  const groups = [...new Set(book.media.map((m) => m.unit ?? ''))].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }))
  const entries = book.pageCount === 0 ? groups.map((unit) => ({ key: `audio:${unit}`, title: unit ? `Unité ${unit}` : '未标单元', node: <MediaList media={book.media.filter((m) => (m.unit ?? '') === unit)} /> })) : [
    ...book.units.map((unit) => {
      const pages = pagesIn(book.pages, unit), seen = progress?.units[unit.unit]
      const start = pages.find((p) => p.page === seen?.lastPage) ?? pages[0]
      const title = unit.title.replace(/^Unit[eé]\s+\d+\s*[-–—·:]?\s*/iu, '')
      return { key: `unit:${unit.unit}`, title: `Unité ${unit.unit} · ${title}`, node: <>
        <p className="note3">{pageRange(unit)} · 已看 {pages.filter((p) => p.page !== null && seen?.pages.includes(p.page)).length}/{pages.length} 页</p>
        {start ? <p className="c7-actions"><Link className="btn3" to={pageUrl(book.id, start.key)} aria-label={`打开单元 · Unité ${unit.unit} · ${title}`}>打开单元</Link></p> : <p>还没有页面</p>}
        <UnitSteps book={book} unit={unit} />
        {unit.sections.length > 0 && <ul className="textbook3-sections">{unit.sections.map((section, index) => {
          const first = pagesIn(book.pages, section)[0]
          return <li key={`${section.startPage}:${index}`}>{first ? <Link to={pageUrl(book.id, first.key)}><span lang="fr">{section.title}</span> · {pageRange(section)}</Link> : <span lang="fr">{section.title}</span>}</li>
        })}</ul>}
        <MediaList media={unpagedMedia(book, unit.unit)} />
      </> }
    }),
    ...book.sections.map((section, index) => {
      const first = pagesIn(book.pages, section)[0]
      return { key: `section:${index}`, title: section.title, node: first ? <Link className="btn3" to={pageUrl(book.id, first.key)}>{section.title} · {pageRange(section)}</Link> : <p>还没有页面</p> }
    }),
    ...(unpagedMedia(book).length ? [{ key: 'media', title: '未标页码和单元的媒体', node: <MediaList media={unpagedMedia(book)} /> }] : []),
  ]
  const current = entries.find((entry) => entry.key === chosen) ?? entries[0]
  /* 课本目录 (UI v7), on the tool frame (tools7.css): the book and the way back in the top row with
     the one action (继续读), its units as an index, the chosen unit as one surface. */
  return <div className="page3 textbook3-contents page5-fixed rd-tool c7">
    <div className="rd-bar">
      <h1 lang="fr" className="c7-title">{book.sourceRef.label}</h1>
      <span className="rd-bar-space" />
      {!book.pageCount && <span className="rd-bar-note">练习册音频</span>}
      {progress && book.pages.some((p) => p.page === progress.lastPage) && <Link className="btn3 primary" to={pageUrl(book.id, progress.lastPage)}>继续读 p.{progress.lastPage}</Link>}
    </div>
    <ProgressWarning />
    <div className="rd-split">
      <section className="rd-index" aria-label="单元目录"><ul aria-label="单元列表">{entries.map((entry) => <li key={entry.key}><button type="button" className="rd-row" aria-pressed={entry.key === current?.key} onClick={() => setChosen(entry.key)}><span lang="fr">{entry.title}</span></button></li>)}</ul></section>
      <section className="rd-detail surface" aria-label="单元内容">
        {current && <><h2 lang="fr">{current.title}</h2>{current.node}</>}
        {!book.units.length && !book.sections.length && book.pages[0] && <p className="c7-actions"><Link className="btn3" to={pageUrl(book.id, book.pages[0].key)}>打开第一页</Link></p>}
      </section>
    </div>
  </div>
}
