import { ReadingTools } from '../reading/ReadingTools'
import { MaterialPractice } from '../materials/MaterialPractice'
import { locateMaterialEvidence } from '../materials/locate'
import { PageHead } from '../ui/PageHead'
import { MoreActions } from '../ui/MoreActions'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ReadingChrome } from '../reading/ReadingChrome'
import type { CahiersArticleReading } from '@/lib/api'
import { FilmCredits } from '@/features/seance/FilmCredits'
import '@/features/seance/reader.css'
import { ApiError, libraryApi } from '../api'
import { localDate } from '../learn/schedule'
import { ParagraphExplanations } from '../reading/Paragraph'
import { ArticleSpreads } from './ArticleSpreads'
import { ExampleLocation } from '../examples/marks'
import { cahiersIssues, catalogApi, issueEntry, issueLabel, type CahiersIssue } from '../learn/catalog'
import { SettingsLink } from '../shell/settingsLink'

const SIZES = [18, 20, 22, 24]

function readSize(): number {
  try { return Number(localStorage.getItem('parcours.reader.size')) || 20 } catch { return 20 }
}

/** One Cahiers article, read continuously inside the app shell. */
/** The Cahiers reader inside the v7 reading chrome (margin notes, focus mode). */
export function ReaderPage() {
  const { articleId } = useParams()
  const [params] = useSearchParams()
  // A new ?issue= opens that issue's contents afresh.
  return <ReadingChrome key={`${articleId ?? ''}:${params.get('issue') ?? ''}`}><CahiersReader /></ReadingChrome>
}

function CahiersReader() {
  const { articleId } = useParams()
  const key = articleId ?? `daily:${localDate(new Date())}`
  const [loaded, setLoaded] = useState<{ key: string; reading?: CahiersArticleReading; error?: string; unset?: boolean }>()
  const current = loaded?.key === key ? loaded.reading : undefined
  const error = loaded?.key === key ? loaded.error : undefined
  // 409: the issues have never been gathered (设置 → 资料来源 → 电影手册 → 重新整理), which is not a failure.
  const unset = loaded?.key === key && loaded.unset === true
  const article = useRef<HTMLElement>(null)
  const practiceTrigger = useRef<HTMLButtonElement>(null)
  const [practiceId, setPracticeId] = useState<string>()
  const [size, setSize] = useState(readSize)
  const [pages, setPages] = useState(false)
  // 本期目录: bundled issues and the organised imported ones (one per issue number).
  // /library/cahiers?issue=<id> opens with that issue's contents shown.
  const [params] = useSearchParams()
  const asked = params.get('issue') ?? undefined
  const [contents, setContents] = useState<CahiersIssue[]>()
  const [toolbar, setToolbar] = useState<'contents' | 'more' | undefined>(asked ? 'contents' : undefined)
  const showContents = toolbar === 'contents'
  const contentsTrigger = useRef<HTMLButtonElement>(null)
  const [issueId, setIssueId] = useState<string | undefined>(asked)
  // Until the issues are read, an ?issue= entry does not show the article (it may belong to another issue).
  const [issuesRead, setIssuesRead] = useState(!asked)
  // An imported issue that repeats a bundled one is not in the picker: ?issue= opens the bundled one instead.
  const [twin, setTwin] = useState<string>()
  useEffect(() => {
    if (!asked) return
    let alive = true
    void cahiersIssues().then(async (issues) => {
      if (!alive) return
      setContents(issues)
      if (issues.some((item) => item.id === asked)) return
      const repeated = await catalogApi.get(asked).then(({ item }) => item.duplicateOf?.id, () => undefined)
      if (alive && repeated && issues.some((item) => item.id === repeated)) { setTwin(repeated); setIssueId(repeated) }
    }, () => undefined).finally(() => { if (alive) setIssuesRead(true) })
    return () => { alive = false }
  }, [asked])

  useEffect(() => {
    let alive = true
    const load = articleId ? libraryApi.cahiersArticle(articleId) : libraryApi.cahiersDaily(localDate(new Date()))
    load.then((value) => { if (alive) setLoaded({ key, reading: value }) })
      .catch((reason: unknown) => {
        if (!alive) return
        if (reason instanceof ApiError && reason.status === 409) setLoaded({ key, unset: true })
        else setLoaded({ key, error: reason instanceof Error ? reason.message : '文章读取失败。' })
      })
    return () => { alive = false }
  }, [articleId, key])

  useEffect(() => {
    try { localStorage.setItem('parcours.reader.size', String(size)) } catch { /* a reading convenience only */ }
  }, [size])

  useEffect(() => {
    if (!showContents) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setToolbar(undefined); contentsTrigger.current?.focus({ preventScroll: true }) } }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [showContents])

  useEffect(() => { document.querySelector('.reader-main')?.scrollTo({ top: 0 }) }, [key])

  async function openContents() {
    setToolbar(showContents ? undefined : 'contents')
    if (!contents) setContents(await cahiersIssues().catch(() => undefined))
  }

  const issue = contents?.find((item) => item.id === (issueId ?? current?.issue.id)) ?? contents?.[0]
  // ?issue=<id> with an article of another issue on screen (the one read last): open that issue's first
  // article instead. An imported issue never holds a bundled article, so it need not wait for the article.
  const navigate = useNavigate()
  const askedIssue = asked ? contents?.find((item) => item.id === (twin ?? asked)) : undefined
  const settled = loaded?.key === key
  const elsewhere = askedIssue && (settled || askedIssue.source === 'imported') ? issueEntry(askedIssue, current?.article.id) : undefined
  useEffect(() => { if (elsewhere) void navigate(elsewhere, { replace: true }) }, [elsewhere, navigate])
  const reading = issuesRead && !elsewhere ? current : undefined
  const practiceOpen = Boolean(reading && practiceId === reading.article.id)
  return (
    <div className="page3 page5-fixed reader5 cahiers5">
      <ReadingTools key={key} root={article} />
      <PageHead toolbar titleLang="fr" title={reading?.article.title ?? '电影手册精读'} actions={<>
        <button ref={practiceTrigger} type="button" className="btn3" disabled={!reading} aria-expanded={practiceOpen} onClick={() => { setPracticeId(practiceOpen ? undefined : reading?.article.id); setToolbar(undefined) }}>出题练习</button>
        <button ref={contentsTrigger} type="button" className="btn3 quiet" disabled={unset && !asked} aria-expanded={showContents} onClick={() => void openContents()}>本期目录</button>
        <MoreActions open={toolbar === 'more'} onOpenChange={(open) => setToolbar((current) => open ? 'more' : current === 'more' ? undefined : current)}>

        <div className="reader-size" role="group" aria-label="字号">
          {SIZES.map((value) => (
            <button key={value} type="button" data-keep-open aria-label={`字号 ${value}`} aria-pressed={size === value} onClick={() => setSize(value)} style={{ fontSize: `${10 + value / 3}px` }}>A</button>
          ))}
        </div>
        <button type="button" className="btn3 quiet" aria-pressed={pages} onClick={() => { setPages(!pages); setToolbar(undefined) }}>{pages ? '回到文字' : '对照原刊页'}</button>
        </MoreActions>
      </>}>{reading && <p className="page5-info">{reading.issue.title}{reading.issue.number ? ` · N° ${reading.issue.number}` : ''}</p>}</PageHead>
      <div className={practiceOpen ? "reader5-body material5-layout" : "reader5-body"}><div className="reader-main page5-scroll" tabIndex={0} aria-label="文章阅读区">
        {error && <p className="error3">{error}</p>}
        {unset && <p className="note3" role="status">还没整理过电影手册。把期刊 PDF 放进 Apple Books 后，到设置的「资料来源」点「重新整理」。 <SettingsLink>去整理</SettingsLink></p>}
        {!reading && !error && !unset && !(asked && showContents) && <p className="note3">正在打开文章…</p>}
        {reading && (
          <article tabIndex={-1} ref={article} data-reading-source={reading.article.title} data-source-kind="magazine" data-source-id={reading.article.id} data-source-label={reading.article.title}
            data-accuracy={reading.issue.textSource === 'ocr' ? 'ocr' : 'original'} className="reader-article" lang="fr" style={{ fontSize: `${size}px` }}>
            <p className="reader-meta" lang="zh">
              {reading.article.section ? `${reading.article.section} · ` : ''}约 {reading.article.readMinutes} 分钟 · {reading.article.wordCount} 词 · {reading.article.level}
            </p>

            {reading.article.author && <p className="reader-byline">par {reading.article.author}</p>}
            {reading.issue.textSource === 'ocr' && (
              <p className="reader-scan-note" lang="zh">这一期是扫描版，文字由这台 Mac 识别，可能有串栏和错字。读不通的地方请点上方「对照原刊页」。</p>
            )}
            <ParagraphExplanations key={key} title={reading.article.title} sourceRef={{ kind: 'magazine', id: reading.article.id, label: reading.article.title }}>
            <ArticleSpreads spreads={reading.article.spreads} pageImage={pages ? (page) => `/api/library/cahiers/page?id=${encodeURIComponent(reading.issue.id)}&page=${page}&width=1400` : undefined} />
            </ParagraphExplanations>
            <ExampleLocation />
            {reading.article.credits && !pages && <FilmCredits text={reading.article.credits} />}
            <p className="reader-note" lang="zh">文字由原刊 PDF 提取，段落为方便阅读自动断开，可能有断词或识别错误；有疑问时以原刊页为准。</p>
          </article>
        )}
        </div>{practiceOpen && reading && <MaterialPractice key={reading.article.id} input={{ kind: 'cahiers', id: reading.article.id }}
          onClose={() => { setPracticeId(undefined); practiceTrigger.current?.focus() }} onLocate={(position, evidence) => locateMaterialEvidence(article.current, position, evidence)} />}{showContents && (
          <nav className="reader-contents" aria-label="本期目录">
            {contents && contents.length > 1 && (
              <select className="reader-issue-select" aria-label="选择期数" value={issue?.id} onChange={(event) => setIssueId(event.target.value)}>
                {contents.map((item) => <option key={item.id} value={item.id}>{issueLabel(item)}</option>)}
              </select>
            )}
            <h3>{issue?.title ?? '目录'}</h3>
            {!issue && <p className="note3">正在读取…</p>}
            {issue?.articles.map((item) => (
              <Link key={item.id} to={issue.source === 'imported' ? `/library/magazines/${encodeURIComponent(item.id)}` : `/library/cahiers/${item.id}`}
                aria-current={item.id === reading?.article.id ? 'page' : undefined} onClick={() => setToolbar(undefined)}>
                <span className="t" lang="fr">{item.title}</span>
                <span className="s">{item.author && <><span lang="fr">{item.author}</span> · </>}p. {item.pages[0]} · {item.readMinutes} 分钟</span>
              </Link>
            ))}
          </nav>
        )}
      </div>
    </div>
  )
}
