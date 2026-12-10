import { authorLine, statusText, useCatalogItem, type CatalogContents } from '../learn/catalog'
import { Empty } from '../ui/Empty'
import { CatalogCover } from './LibraryParts'
import './pages7.css'
import './library7.css'

/* 书库 › one item, as the pane beside the list: its cover, title, author and info, and its contents:
   a magazine's articles by section, a book's chapters, a textbook's units. The contents are plain
   text: nothing here opens a reader (that is 课本, 文学 and 电影手册's job). What can be done to the
   item is in its row's ••• (and its right-click menu), once. */

export function LibraryItemPane({ id }: { id: string }) {
  const { detail, error, loading } = useCatalogItem(id)
  if (loading) return <p className="v8-loading" role="status">正在打开…</p>
  if (!detail) return <Empty alert title={error ?? '没有找到这一项，可能已经删除。'} />
  const { item, contents } = detail
  const failure = item.upload?.ocr?.status === 'failed' ? item.upload.ocr.error : item.status === 'failed' ? item.upload?.processing?.error : undefined
  return <>
    <header className="lib-item-head">
      <CatalogCover item={item} size="head" />
      <div className="lib-item-text">
        <h2 lang="fr">{item.title}</h2>
        <p className="lib-item-author" lang={item.author ? 'fr' : undefined}>{authorLine(item.author, item.segment)}</p>
        <p className="lib-item-info">{[...item.info, statusText(item)].join(' · ')}</p>
        {failure && <p className="lib-row-error">{failure}</p>}
      </div>
    </header>
    <div className="lib-toc" tabIndex={0} aria-label="目录"><Contents contents={contents} /></div>
  </>
}

const pageSpan = ([from, to]: readonly [number, number]) => from === to ? `p. ${from}` : `p. ${from}–${to}`

function Contents({ contents }: { contents: CatalogContents }) {
  if (contents.kind === 'none') return <p className="lib-toc-empty">{contents.reason}</p>
  if (contents.kind === 'literature') return contents.chapters.length
    ? <ol className="lib-toc-rows" aria-label="章节">{contents.chapters.map((chapter, index) => <li key={`${chapter.from}-${index}`}>
      <span className="lib-toc-title" lang="fr">{chapter.title}</span>
      <span className="lib-toc-meta">第 {chapter.from} 段起</span>
    </li>)}</ol>
    : <p className="lib-toc-empty">这本书没有分章{contents.paragraphCount ? ` · 共 ${contents.paragraphCount} 段` : ''}。</p>
  if (contents.kind === 'textbook') return contents.units.length
    ? <ol className="lib-toc-rows" aria-label="单元">{contents.units.map((unit, index) => <li key={`${unit.title}-${index}`}>
      <span className="lib-toc-title" lang="fr">{unit.title}</span>
      {unit.pages && <span className="lib-toc-meta">{pageSpan(unit.pages)}</span>}
    </li>)}</ol>
    : <p className="lib-toc-empty">这本课本没有单元表。</p>
  if (!contents.sections.length) return <p className="lib-toc-empty">这一期还没有文章目录。</p>
  return <>{contents.sections.map((section, index) => <section key={`${section.name}-${index}`} className="lib-toc-section" aria-label={section.name}>
    <h3 lang="fr">{section.name}</h3>
    <ul className="lib-toc-rows">{section.articles.map((article) => <li key={article.id}>
      <span className="lib-toc-title" lang="fr">{article.title}</span>
      <span className="lib-toc-meta"><span lang={article.author ? 'fr' : undefined}>{authorLine(article.author, 'magazine')}</span>{` · ${pageSpan(article.pages)} · ${article.readMinutes} 分钟 · ${article.level}`}</span>
    </li>)}</ul>
  </section>)}</>
}
