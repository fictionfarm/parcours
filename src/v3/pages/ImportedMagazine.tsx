import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ReadingTools } from '../reading/ReadingTools'
import { ReadingChrome } from '../reading/ReadingChrome'
import { ParagraphExplanations } from '../reading/Paragraph'
import { MaterialPractice } from '../materials/MaterialPractice'
import { locateMaterialEvidence } from '../materials/locate'
import { ExampleLocation } from '../examples/marks'
import { PageHead } from '../ui/PageHead'
import { uploadedBooksApi, type ImportedArticleReading, type ImportedArticleSummary } from '../learn/uploadedBooks'
import { ArticleSpreads } from './ArticleSpreads'
import { catalogApi } from '../learn/catalog'
import '@/features/seance/reader.css'
import './pages7.css'

/* 电影手册 › an imported magazine's article (/library/magazines/:articleId), read like a 电影手册 article.
   An imported PDF has no page images, so there is no « 对照原刊页 »; questions use `kind: 'magazine'`.
   ?issue=<id> (from 电影手册's ?issue= entry) opens with the contents shown. The issue is named by its
   书库 title (« Cahiers du cinéma · Mai 2026 »), not the PDF's own; the PDF's while that is read or if it fails. */

export function ImportedMagazinePage() {
  const { articleId } = useParams()
  return <ReadingChrome key={articleId}><ImportedMagazineReader /></ReadingChrome>
}

function ImportedMagazineReader() {
  const { articleId = '' } = useParams()
  const [loaded, setLoaded] = useState<{ id: string; reading?: ImportedArticleReading; error?: string }>()
  const [contents, setContents] = useState<ImportedArticleSummary[]>(), [contentsError, setContentsError] = useState<string>()
  const [params] = useSearchParams()
  const [practice, setPractice] = useState(false), [showContents, setShowContents] = useState(() => params.has('issue'))
  const [named, setNamed] = useState<{ id: string; title: string }>()
  const article = useRef<HTMLElement>(null), practiceTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    uploadedBooksApi.article(articleId, controller.signal).then((reading) => setLoaded({ id: articleId, reading }))
      .catch((reason: unknown) => { if (!controller.signal.aborted) setLoaded({ id: articleId, error: reason instanceof Error ? reason.message : '文章读取失败。' }) })
    return () => controller.abort()
  }, [articleId])
  const reading = loaded?.id === articleId ? loaded.reading : undefined
  const error = loaded?.id === articleId ? loaded.error : undefined
  const issueId = reading?.issue.id
  useEffect(() => {
    if (!issueId || named?.id === issueId) return
    const controller = new AbortController()
    catalogApi.get(issueId, controller.signal).then(({ item }) => setNamed({ id: issueId, title: item.title }), () => undefined)
    return () => controller.abort()
  }, [issueId, named?.id])
  const issueTitle = reading && (named?.id === reading.issue.id ? named.title : reading.issue.title)
  useEffect(() => {
    if (!showContents || contents || !issueId) return
    let alive = true
    void uploadedBooksApi.magazine(issueId).then((value) => { if (alive) setContents(value.articles) },
      (reason: unknown) => { if (alive) setContentsError(reason instanceof Error ? reason.message : '目录没有读出来。') })
    return () => { alive = false }
  }, [showContents, contents, issueId])
  const ocr = reading?.issue.textSource === 'ocr'
  return <div className="page3 page5-fixed reader5 cahiers5">
    <ReadingTools key={articleId} root={article} />
    <PageHead toolbar titleLang="fr" title={reading?.article.title ?? '杂志文章'} actions={<>
      <button ref={practiceTrigger} type="button" className="btn3" disabled={!reading} aria-expanded={practice} onClick={() => { setPractice(!practice); setShowContents(false) }}>出题练习</button>
      <button type="button" className="btn3 quiet" disabled={!reading} aria-expanded={showContents} onClick={() => { setShowContents(!showContents); setContentsError(undefined) }}>本期目录</button>
    </>}>{issueTitle && <p className="page5-info">{issueTitle}</p>}</PageHead>
    <div className={practice ? 'reader5-body material5-layout' : 'reader5-body'}>
      <div className="reader-main page5-scroll" tabIndex={0} aria-label="文章阅读区">
        {error && <><p className="error3" role="alert">{error}</p><Link className="btn3" to="/library/cahiers">回到电影手册</Link></>}
        {!reading && !error && <p className="note3">正在打开文章…</p>}
        {reading && <article tabIndex={-1} ref={article} data-reading-source={reading.article.title} data-source-kind="magazine" data-source-id={reading.article.id}
          data-source-label={reading.article.title} data-accuracy={ocr ? 'ocr' : 'original'} className="reader-article" lang="fr">
          <p className="reader-meta" lang="zh">
            {reading.article.section ? `${reading.article.section} · ` : ''}约 {reading.article.readMinutes} 分钟 · {reading.article.wordCount} 词 · {reading.article.level}{ocr ? ' · 识别文字' : ''}
          </p>
          {ocr && <p className="reader-scan-note" lang="zh">这一期是扫描版，文字由这台 Mac 识别，可能有串栏和错字。</p>}
          <ParagraphExplanations key={articleId} title={reading.article.title} sourceRef={{ kind: 'magazine', id: reading.article.id, label: reading.article.title }}>
            <ArticleSpreads spreads={reading.article.spreads} />
          </ParagraphExplanations>
          <ExampleLocation />
          <p className="reader-note" lang="zh">文字由导入的 PDF 提取，段落为方便阅读自动断开，可能有断词或识别错误。</p>
        </article>}
      </div>
      {practice && reading && <MaterialPractice key={reading.article.id} input={{ kind: 'magazine', id: reading.article.id }}
        onClose={() => { setPractice(false); practiceTrigger.current?.focus() }} onLocate={(position, evidence) => locateMaterialEvidence(article.current, position, evidence)} />}
      {showContents && <nav className="reader-contents" aria-label="本期目录">
        <h3>{issueTitle ?? '目录'}</h3>
        {!contents && (contentsError ? <p className="error3" role="alert">{contentsError}</p> : <p className="note3">正在读取…</p>)}
        {contents?.map((item) => <Link key={item.id} to={`/library/magazines/${encodeURIComponent(item.id)}`} aria-current={item.id === reading?.article.id ? 'page' : undefined} onClick={() => setShowContents(false)}>
          <span className="t" lang="fr">{item.title}</span>
          <span className="s">p. {item.pages[0]} · {item.readMinutes} 分钟</span>
        </Link>)}
      </nav>}
    </div>
  </div>
}
