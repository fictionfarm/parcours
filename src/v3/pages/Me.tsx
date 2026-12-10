import { practiceExclusions } from '@/learn/pruning.mjs'
import { PruningPanel } from '../learn/PruningPanel'
import { TasksHistory } from '../tasks/TaskLinks'
import { useExampleClock } from '../examples/hooks'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ScrollArea } from '../ui/ScrollArea'
import { sourceLabel } from '@/learn/sourceRef.mjs'
import { exercisePool } from '@/learn/unitExercises.mjs'
import { DAY_TONES, daySummary } from '../learn/daySummary'
import { skillDays } from '../learn/pig'
import { useDayNames } from '../learn/useDayNames'
import { MeProgress } from './MeOverview'
import './me7.css'
import './me8.css'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { archiveAt } from '../shell/navigation'
import { ITEMS_BY_ID } from '../learn/bank'
import { useRecords } from '../learn/recordsContext'
import { answeredItemStates, itemStates, localDate } from '../learn/schedule'
import { bestRereads, cellItem, cellKey, dailyFluency, missedConjugations, subjectOf, TENSE_LABELS, TEXTS } from '../learn/fluency'
import { chunkStats } from '../learn/chunks'
import { useTodayPlan } from '../learn/useTodayPlan'
import { lookupLabel } from '../learn/reading'
import { dailyReading, importedReadingRows, LITERATURE, progressLabel, readingTitle } from '../learn/reading'
import { dailyListening, listeningResultUrl, listeningByLevel, LISTENING_NAMES } from '../learn/listening'
import { durationLabel, recentSpeaking, SPEAKING_DOCUMENTS } from '../learn/speaking'
import { correctedSentence, mainlineItemLabel, pieceTitle, reviewDue, writingReviewItems } from '../learn/writing'

const filled = correctedSentence

/** 我的: what has built up. Its tabs sit in the toolbar (shell/navigation.ts): 进步 (this page), 词汇 and
    例句 (the two collections, pages/Words.tsx and examples/Examples.tsx), and 档案 (MeArchivePage):
    the records by kind. An address written for the old tabs (?tab=错题) opens the archive on that kind. */
export function MePage() {
  const [params] = useSearchParams()
  const asked = params.get('tab') ?? ''
  const kind = OLD_TABS[asked] ?? asked
  if (KINDS.includes(kind)) return <Navigate to={archiveAt(kind)} replace />
  // 词汇 and 例句 were tabs here too; they are pages of their own now.
  if (Object.hasOwn(COLLECTIONS, asked)) return <Navigate to={COLLECTIONS[asked]} replace />
  return <div className="page3 page5-fixed v8-page v8-me"><h1 className="sr-only">进步</h1><MeProgress /></div>
}
/** 档案: every record, all together by day or a kind at a time. */
export function MeArchivePage() {
  return <div className="page3 page5-fixed v8-page v8-me"><h1 className="sr-only">档案</h1><MeRecords /></div>
}
const ALL = '全部'
const KINDS = ['听', '说', '读', '写', '错题', '取舍']
/** Addresses written before the tabs were merged still open the right one. */
const COLLECTIONS: Record<string, string> = { 词汇: '/words', 例句: '/examples' }
const OLD_TABS: Record<string, string> = { 流利度: '说', 阅读: '读', 标记: '取舍', 修剪: '取舍', 语法: '错题', 任务: '写' }

/** What has been practised: by day, the latest mistakes, and the items flagged for review. */
function MeRecords() {
  const { records, error } = useRecords()
  const [params] = useSearchParams()
  const [tab, setTab] = useState(() => { const asked = params.get('tab') ?? ''; const named = OLD_TABS[asked] ?? asked; return KINDS.includes(named) ? named : ALL })
  const names = useDayNames()
  const now = useExampleClock()
  const { chunks, importedLiterature, libraryBooks, position } = useTodayPlan()
  if (error) return <section className="v8-zone v8-me-records m7" data-primary><p className="error3">{error}</p></section>
  if (!records) return <section className="v8-zone v8-me-records m7" data-primary><p className="v8-loading" role="status">正在打开学习记录…</p></section>

  const reviewItems = writingReviewItems(records.writing)
  const itemsById = new Map([...ITEMS_BY_ID, ...exercisePool(records, position.current?.bookId ?? 'latelier-a1', position.current?.unit ?? '0', position.current?.level ?? 'A1').map((item) => [item.id, item] as const), ...reviewItems.map((item) => [item.id, item] as const)])
  const states = itemStates(records.attempts)
  const firsts = records.attempts.filter((attempt) => attempt.kind === 'first')
  const days = new Map<string, { total: number; right: number }>()
  for (const attempt of firsts) {
    const day = localDate(attempt.at)
    const entry = days.get(day) ?? { total: 0, right: 0 }
    entry.total += 1
    if (attempt.correct) entry.right += 1
    days.set(day, entry)
  }
  const flaggedIds = practiceExclusions(records.flags.map((flag) => flag.itemId), records.pruning)
  const mistakes = [...answeredItemStates(records.attempts).values()]
    .filter((state) => !state.lastCorrect && !flaggedIds.has(state.itemId) && itemsById.has(state.itemId))
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt))
  const fluencyDays = dailyFluency(records.fluency).filter((day) => day.total > 0)
  const chunkSummary = chunkStats(records.fluency, chunks, new Date(now))
  const best = bestRereads(records.fluency)
  const missedCells = missedConjugations(records.fluency)
  const readingDays = dailyReading(records.reading)
  const listeningDays = dailyListening(records.listening)
  const recentListening = [...records.listening].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 6)
  const spoken = recentSpeaking(records.speaking)
  const retells = records.fluency.filter((record) => record.kind === 'retell').sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 6)
  const grammarFlags = records.flags.filter((flag) => !flag.itemId.startsWith('explain:'))
  const tabs = [ALL, ...KINDS]
  // 全部: the latest days that have anything, each with what was done on it.
  const feed = tab === ALL ? [...skillDays(records).keys()].sort().reverse().slice(0, 60).map((day) => ({ day, lines: daySummary(records, day, names) })).filter(({ lines }) => lines.length > 0) : []
  return <section className="v8-me-records m7" data-primary aria-label="分类记录">
      <header className="v8-archive-bar"><RecordTabs label="记录分类" items={tabs} value={tab} onChange={setTab} />
        {mistakes.length > 0 && tab !== '错题' && <Link className="btn3 primary small" to="/session?source=mistakes&from=me">重做错题</Link>}</header>
      <div className="m7-panel" role="tabpanel" id="me-records" aria-labelledby={`me-tab-${tabs.indexOf(tab)}`}><ScrollArea className="m7-scroll" label={`${tab}记录`}>
{tab === ALL && (feed.length === 0 ? <p className="note3">还没有学习记录。</p> : <ul className="v8-archive-list" aria-label="按天的记录">{feed.flatMap(({ day, lines }) => lines.map((line, index) =>
  <li key={`${day}-${index}`}><span className="v8-tag" data-tone={DAY_TONES[line.kind]}>{line.kind}</span>
    {line.to ? <Link className="v8-archive-text" to={line.to}>{line.text}</Link> : <span className="v8-archive-text">{line.text}</span>}
    <time dateTime={day}>{Number(day.slice(5, 7))} 月 {Number(day.slice(8))} 日</time></li>))}</ul>)}
{tab !== ALL && <div className="v8-me-cols">
{tab === '错题' && <>
    <Col title="最近答错的语法题" action={mistakes.length > 0 && <Link className="btn3" to="/session?source=mistakes&from=me">重做这些题</Link>}>
      {mistakes.length === 0 ? <p className="note3">没有待重做的题。</p> : (
        <>
          <HistoryList className="missed3">
            {mistakes.slice(0, 20).map((state) => {
              const item = itemsById.get(state.itemId)!
              return (
                <li key={state.itemId}>
                  <p className="fr" lang="fr" style={{ margin: 0 }}>{filled(item)}</p>
                  <p className="zh" style={{ margin: '2px 0 0' }}>{item.explanationZh}</p>
                </li>
              )
            })}
          </HistoryList>
        </>
      )}

    </Col>
    <Col title="语法与变位 · 每天">
      {days.size === 0 ? <p className="note3">还没有练习记录。</p> : (
        <HistoryList className="days3">
          {[...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 14).map(([day, entry]) => (
            <li key={day}><span>{day}</span><span className="n">{entry.total} 题 · 答对 {entry.right}</span></li>
          ))}
        </HistoryList>
      )}

    </Col>
</>}
{tab === '说' && <>
    <Col title="最近答错的变位" action={missedCells.length > 0 && <Link className="btn3" to="/fluency?mode=conjugation&focus=missed">专门练这些</Link>}>
      {missedCells.length === 0 ? <p className="note3">没有待重做的变位。</p> : <>
        <HistoryList className="missed3 conjugation3-missed">{missedCells.map((cell) => <li key={cellKey(cell)}>
          <span className="zh"><span lang="fr">{subjectOf(cell)} · {cell.verb}</span> · {TENSE_LABELS[cell.tense]}</span>
          <span className="fr" lang="fr">{cellItem(cell).answer}</span>
        </li>)}</HistoryList>
      </>}
      <p className="note3">最近 14 天的变位速答</p>
      {fluencyDays.length === 0 ? <p className="note3">最近 14 天还没有做变位速答。</p> : <HistoryList className="days3" label="变位速答记录">
        {fluencyDays.map((day) => <li key={day.day}><span>{day.day}</span><span className="n">{day.total} 题 · {Math.round(day.accuracy * 100)}% · 平均 {day.seconds.toFixed(1)} 秒</span></li>)}
      </HistoryList>}

    </Col>
    <Col title="语块和朗读">
      <p className="v8-me-line">语块：已练 {chunkSummary.learned} 个 · 今天到期 {chunkSummary.due} 个 · 近 14 天中位用时 {chunkSummary.medianMs === undefined ? '暂无记录' : `${(chunkSummary.medianMs / 1000).toFixed(1)} 秒`}</p>
      <h3 className="fluency3-subheading">重复朗读的最好速度</h3>
      {best.size === 0 ? <p className="note3">还没有重复朗读记录。</p> : <HistoryList className="days3">
        {TEXTS.filter((text) => best.has(text.id)).map((text) => <li key={text.id}><span>{text.titleZh}</span><span className="n">每分钟 {Math.round(best.get(text.id)!)} 词</span></li>)}
      </HistoryList>}

      <h3 className="fluency3-subheading">最近的 4/3/2 复述</h3>
      {retells.length === 0 ? <p className="note3">还没有 4/3/2 复述记录。</p> : <HistoryList className="days3 speaking3-history">{retells.map((record) => <li key={`${record.sessionId}:${record.at}`}>
        <span lang="fr">{record.source === 'speaking' ? SPEAKING_DOCUMENTS.find((doc) => doc.id === record.sourceId)?.titleFr ?? record.sourceId : (/^book-/u.test(record.sourceId) ? readingTitle(record.sourceId.split(':')[0], importedLiterature, libraryBooks) : LITERATURE.find((doc) => doc.id === record.sourceId.split(':')[0])?.title ?? record.sourceId)}</span>
        <span className="n">{localDate(record.at)} · {record.rounds.map(durationLabel).join(' / ')}</span>
      </li>)}</HistoryList>}

    </Col>
    <Col title="最近 14 天的答辩">
      <p className="note3">{spoken.okRatio === null ? '还没有识别评价。' : `「基本对」的比例：${Math.round(spoken.okRatio * 100)}%（${spoken.assessed} 次已评价）`}</p>
      {spoken.records.length === 0 ? <p className="note3">最近 14 天还没有答辩记录。</p> : <HistoryList className="days3 speaking3-history">{spoken.records.map((record) => <li key={`${record.sessionId}:${record.at}`}>
        <span lang="fr">{SPEAKING_DOCUMENTS.find((doc) => doc.id === record.documentId)?.titleFr ?? (record.sourceRef ? `${sourceLabel(record.sourceRef)} · 口语` : mainlineItemLabel(record.documentId) ?? '答辩')}</span><span className="n">{localDate(record.at)} · {durationLabel(record.seconds)} · {record.recognized === 'ok' ? '基本对' : record.recognized === 'poor' ? '有不少不对' : '未评价识别'}</span>
      </li>)}</HistoryList>}

    </Col>
</>}
{tab === '听' && <>
    <Col title="最近 14 天的盲听">
      {listeningByLevel(records.listening).map((summary) => <p key={summary.level}>
        {summary.level} · {summary.count} 次 · 大意 {summary.gist == null ? '暂无' : `${Math.round(summary.gist * 100)}%`}
        {' · '}听写 {summary.dictation == null ? '暂无' : `${Math.round(summary.dictation * 100)}%`}
        {' · '}平均播放 {summary.plays == null ? '暂无' : `${summary.plays.toFixed(1)} 遍`}
      </p>)}
      {listeningDays.length === 0 ? <p className="note3">最近 14 天还没有盲听记录。</p> : <HistoryList className="days3">
        {listeningDays.map((day) => <li key={day.day}><span>{day.day}</span><span className="n">{day.total} 题 · 正确率 {Math.round(day.correct / day.total * 100)}%</span></li>)}
      </HistoryList>}

    </Col>
    <Col title="最近练过的几期">
      {recentListening.length === 0 ? <p className="note3">还没有练过的节目。</p> : <HistoryList className="days3 listening3-history">
        {recentListening.map((record) => <li key={`${record.sessionId}:${record.at}`}>
          <span><span lang="fr">{LISTENING_NAMES[record.sourceId] ?? record.sourceRef?.label ?? record.sourceId}</span><br /><Link lang="fr" to={listeningResultUrl(record.sessionId)}>{record.title}</Link></span>
          <span className="n">{localDate(record.at)} · {record.total} 题对 {record.correct}</span>
        </li>)}
      </HistoryList>}

    </Col>
</>}
{tab === '读' && <>
    <Col title="读到哪了">
      <HistoryList className="days3 reading3-days">{LITERATURE.map((doc) => <li key={doc.id}>
        <span lang="fr">{doc.title}</span><span className="n">{progressLabel(doc, records.reading)}</span>
      </li>)}{importedReadingRows(records.reading, importedLiterature, libraryBooks).map((row) => <li key={row.id}>
        <span lang={row.removed || row.title === '导入的书' ? undefined : 'fr'}>{row.title}</span><span className="n">{row.label}</span>
      </li>)}</HistoryList>

    </Col>
    <Col title="最近 14 天的阅读">
      {readingDays.length === 0 ? <p className="note3">最近 14 天还没有阅读记录。</p> : <HistoryList className="days3 reading3-days">
        {readingDays.map((day) => <li key={day.day}><span>{day.day}</span><span className="n">{lookupLabel(day.lookups, day.words)}</span></li>)}
      </HistoryList>}

    </Col>
</>}
{tab === '写' && <>
    <Col title="习作">
      <p className="note3">改错句 {reviewItems.filter((item) => !flaggedIds.has(item.id)).length} 道 · {reviewItems.filter((item) => !flaggedIds.has(item.id) && reviewDue(item, states, localDate(new Date()))).length} 道到期</p>
      {records.writing.length === 0 ? <p className="note3">还没有写过的习作。</p> : <HistoryList className="days3 writing3-history">
        {[...records.writing].sort((a, b) => b.at.localeCompare(a.at)).map((piece) => <li key={`${piece.sessionId}:${piece.at}`}>
          <Link to={`/writing?piece=${encodeURIComponent(piece.sessionId)}`}><span lang="fr">{pieceTitle(piece)}</span></Link>
          <span className="n">{localDate(piece.at)} · {piece.words} 词 · 修改 {piece.corrections.length} 处 · 接受 {piece.corrections.filter((correction) => correction.accepted).length} 处</span>
        </li>)}
      </HistoryList>}

    </Col>
    <section className="v8-me-col" aria-label="阶段任务"><TasksHistory /></section>
</>}
{tab === '取舍' && <>
    <section className="v8-me-col"><PruningPanel /></section>
    <Col title="标记过有问题的题">
      {grammarFlags.length === 0 ? <p className="note3">没有标记过的题。</p> : (
        <HistoryList className="missed3">
          {[...grammarFlags].reverse().map((flag) => {
            const item = itemsById.get(flag.itemId)
            return (
              <li key={`${flag.itemId}-${flag.at}`}>
                <p className="fr" lang="fr" style={{ margin: 0 }}>{item ? filled(item) : flag.itemId}</p>
                <p className="zh" style={{ margin: '2px 0 0' }}>{localDate(flag.at)}{flag.answer ? ` · 你的答案「${flag.answer}」` : ''}{flag.note ? ` · ${flag.note}` : ''}</p>
              </li>
            )
          })}
        </HistoryList>
      )}

    </Col>
</>}
</div>}
        </ScrollArea></div>
    </section>
}
/** One column of a records tab: its name, at most one action, and what it lists. */
function Col({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="v8-me-col" aria-label={title}>
    <header><h2>{title}</h2>{action}</header>
    {children}
  </section>
}
/** The categories as tabs in the toolbar: one Tab stop, the arrow keys move and choose, Home and End go to the ends. */
function RecordTabs({ label, items, value, onChange }: { label: string; items: string[]; value: string; onChange: (value: string) => void }) {
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const at = Math.max(0, items.indexOf(value))
  const list = useRef<HTMLDivElement>(null)
  // The white thumb under the chosen tab: one element that slides, as in the shell's own tabs.
  useLayoutEffect(() => {
    const chosen = buttons.current.get(items[at])
    if (!chosen || !list.current) return
    list.current.style.setProperty('--thumb-x', `${chosen.offsetLeft}px`)
    list.current.style.setProperty('--thumb-w', `${chosen.offsetWidth}px`)
  }, [at, items])
  return <div className="m7-tabs v8-me-tabs" role="tablist" aria-label={label} ref={list} onKeyDown={(event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    if (!step && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + step! + items.length) % items.length
    onChange(items[next]); buttons.current.get(items[next])?.focus()
  }}>
    <span className="v8-tabs-thumb" role="presentation" aria-hidden="true" />
    {items.map((item, index) => <button type="button" role="tab" key={item} id={`me-tab-${index}`} aria-controls="me-records" aria-selected={index === at} tabIndex={index === at ? 0 : -1}
      ref={(element) => { if (element) buttons.current.set(item, element); else buttons.current.delete(item) }}
      onClick={() => onChange(item)}>{item}</button>)}
  </div>
}
/** A record list: every row, scrolling with the panel (no pager). */
function HistoryList({ children, className, label = '记录' }: { children: ReactNode; className: string; label?: string }) {
  return <div className="history5-list"><ul className={`m7-list ${className}`} aria-label={label}>{children}</ul></div>
}
