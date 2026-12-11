import { CaretLeft, CaretRight } from '@phosphor-icons/react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { exercisePool } from '@/learn/unitExercises.mjs'
import { ITEMS_BY_ID } from '../learn/bank'
import { DAY_TONES, daySummary } from '../learn/daySummary'
import { pigOf, pigStage, usePigTime, MOOD_LABEL, SKILLS, skillDays } from '../learn/pig'
import pigUrl from '../learn/pig.png'
import { useRecords } from '../learn/recordsContext'
import { localDate } from '../learn/schedule'
import type { LearnRecords, SpeakingRecord, WritingRecord } from '../learn/types'
import { debateCheck, speakingPair, writingPair, type Pair, type Then } from '../learn/progressPairs'
import { clockLabel } from '../learn/speaking'
import { useDayNames } from '../learn/useDayNames'
import { writingReviewItems } from '../learn/writing'
import { useTodayPlan } from '../learn/useTodayPlan'
import { studyStreak } from '../shell/progress'
import { useExamples } from '../examples/hooks'
import { useWords } from '../words/hooks'
import { ToolbarActions } from '../shell/toolbarSlots'
import { Segmented } from '../ui/Segmented'
import './me8.css'

/* 我的 › 进步 (Neon's me.html): the month as a calendar whose days open what was done that day,
   a month ago against now measure by measure, and one piece of writing or speaking from each end.
   The record lists are 档案 (Me.tsx). */

const DAY = 86_400_000
interface Window { from: number; to: number }
const within = <T extends { at: string }>(list: T[], { from, to }: Window) => list.filter((record) => { const at = Date.parse(record.at); return at >= from && at < to })
const ratio = (part: number, whole: number) => whole > 0 ? part / whole : undefined

/** The measures, each computed the same way for any stretch of days. First answers are split as
    the statistics column used to split them: an item with a verb counts as conjugation, every
    other item as grammar. Speaking is the share of assessed recordings recognised as 基本对. */
function measures(records: LearnRecords, span: Window, isVerb: (itemId: string) => boolean) {
  const reading = within(records.reading, span), firsts = within(records.attempts, span).filter((attempt) => attempt.kind === 'first')
  const listening = within(records.listening, span), writing = within(records.writing, span)
  const words = reading.reduce((sum, record) => sum + record.words, 0), written = writing.reduce((sum, record) => sum + record.words, 0)
  const verbs = firsts.filter((attempt) => isVerb(attempt.itemId)), grammar = firsts.filter((attempt) => !isVerb(attempt.itemId))
  const assessed = within(records.speaking, span).filter((record) => record.recognized !== null)
  const lookups = reading.reduce((sum, record) => sum + record.lookups, 0)
  return {
    lookups: words > 0 ? lookups / words : undefined, lookupCount: lookups, readWords: words,
    grammar: ratio(grammar.filter((attempt) => attempt.correct).length, grammar.length),
    verbs: ratio(verbs.filter((attempt) => attempt.correct).length, verbs.length),
    listening: ratio(listening.reduce((sum, record) => sum + record.correct, 0), listening.reduce((sum, record) => sum + record.total, 0)),
    speaking: ratio(assessed.filter((record) => record.recognized === 'ok').length, assessed.length),
    corrections: written > 0 ? writing.reduce((sum, record) => sum + record.corrections.length, 0) / written * 100 : undefined,
  }
}
const percent = (value: number) => `${Math.round(value * 100)}%`
type Measures = ReturnType<typeof measures>
const ROWS: { key: Exclude<keyof Measures, 'lookupCount' | 'readWords'>; name: string; show: (value: number, all: Measures) => string; lowerIsBetter?: boolean }[] = [
  // Counts, not a rounded rate: 1 lookup in 2534 words must not read as 0 (same wording as the 阅读 tab).
  { key: 'lookups', name: '阅读查词密度', show: (_value, all) => `${all.lookupCount} 次 / ${all.readWords} 词`, lowerIsBetter: true },
  { key: 'grammar', name: '语法首次正确率', show: percent },
  { key: 'verbs', name: '变位速答正确率', show: percent },
  { key: 'listening', name: '盲听正确率', show: percent },
  { key: 'speaking', name: '口语「基本对」', show: percent },
  { key: 'corrections', name: '写作每百词纠正', show: (value) => `${value.toFixed(1)} 处`, lowerIsBetter: true },
]

const DATED = (records: LearnRecords) => [records.attempts, records.fluency, records.reading, records.listening, records.writing, records.speaking].flat().filter((record) => Number.isFinite(Date.parse(record.at)))
const monthDay = (day: string) => `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8))} 日`

/** 进步: the month and its days, the measures, and writing or speaking then and now. */
export function MeProgress() {
  const { records } = useRecords()
  if (!records) return null
  return <div className="v8-me-grid">
    {/* The month takes the left column to its foot (its day list grows); the measures, the four skills and the two pieces share the right one. */}
    <div className="v8-me-col"><Month records={records} /></div>
    <div className="v8-me-col"><Compare records={records} /><FourSkills records={records} /><Sides records={records} /></div>
    <Kept records={records} />
  </div>
}

/** In the toolbar: this month's days and what is kept, as plain counts. */
function Kept({ records }: { records: LearnRecords }) {
  const { words } = useWords()
  const { state } = useExamples()
  const [today] = useState(() => localDate(new Date()))
  const days = [...skillDays(records).keys()].filter((day) => day.startsWith(today.slice(0, 7))).length
  const examples = state?.examples.filter((example) => example.collected).length
  return <ToolbarActions><span className="v8-me-kept">本月 {days} 天{words ? ` · ${words.length} 词` : ''}{examples !== undefined ? ` · ${examples} 例句` : ''}</span></ToolbarActions>
}

/** The month as weeks from Monday; a day that has records opens what was done on it. */
function Month({ records }: { records: LearnRecords }) {
  const names = useDayNames()
  const [today] = useState(() => localDate(new Date()))
  const skills = skillDays(records)
  // Open on the latest day that has anything, which is today once today has been studied.
  const latest = [...skills.keys()].filter((day) => day <= today).sort().at(-1)
  const [picked, setPicked] = useState<string>()
  const [shown, setShown] = useState<string>()
  const day = picked ?? latest ?? today
  const month = shown ?? day.slice(0, 7)
  const cursor = new Date(`${month}-01T12:00:00`), at = cursor.getMonth()
  const cells: (string | undefined)[] = Array.from({ length: (cursor.getDay() + 6) % 7 }, () => undefined)
  while (cursor.getMonth() === at) { cells.push(localDate(cursor)); cursor.setDate(cursor.getDate() + 1) }
  // Another month opens on its latest day of study (or, with none, its last day so far), so the summary below is of that month.
  const move = (by: number) => {
    const next = new Date(`${month}-01T12:00:00`); next.setMonth(next.getMonth() + by)
    const to = localDate(next).slice(0, 7), end = new Date(next.getFullYear(), next.getMonth() + 1, 0, 12)
    setShown(to)
    setPicked([...skills.keys()].filter((key) => key.startsWith(to) && key <= today).sort().at(-1) ?? [localDate(end), today].sort()[0])
  }
  const studied = cells.filter((cell) => cell !== undefined && skills.has(cell)).length
  const words = records.reading.filter((record) => Number.isFinite(Date.parse(record.at)) && localDate(record.at).startsWith(month)).reduce((sum, record) => sum + record.words, 0)
  const pig = pigOf(records, today), streak = studyStreak(records)
  const pigTime = usePigTime()
  const lines = daySummary(records, day, names)
  return <section className="v8-zone v8-cal" aria-label={`打卡月历，连续 ${streak} 天`}>
    <header className="v8-cal-head">
      <img className="v8-cal-pig" data-mood={pig.mood} data-stage={pigStage(pig)} data-time={pigTime} src={pigUrl} alt="" title={`本本猪，${MOOD_LABEL[pig.mood]}`} />
      <div className="v8-cal-title"><strong>{Number(month.slice(0, 4))} 年 {Number(month.slice(5))} 月</strong>
        <small>{studied > 0 ? `本月已学 ${studied} 天` : '这个月还没有记录'}{words > 0 ? ` · 读 ${words.toLocaleString('en-US')} 词` : ''}</small></div>
      <span className="v8-cal-nav">
        <button type="button" className="v8-icon-btn" aria-label="上个月" onClick={() => move(-1)}><CaretLeft aria-hidden="true" /></button>
        <button type="button" className="v8-icon-btn" aria-label="下个月" disabled={month >= today.slice(0, 7)} onClick={() => move(1)}><CaretRight aria-hidden="true" /></button>
      </span>
      {streak > 0 && <span className="v8-tag" data-tone="sage">连续 {streak} 天</span>}
    </header>
    <div className="v8-cal-grid" role="group" aria-label={`${Number(month.slice(5))} 月打卡月历`}>
      {['一', '二', '三', '四', '五', '六', '日'].map((name) => <span key={name} className="v8-cal-wd" aria-hidden="true">{name}</span>)}
      {cells.map((cell, index) => {
        if (!cell) return <span key={`blank-${index}`} />
        // A day of study is marked even when none of the four skills was lit (a ladder task, a wrong answer).
        const count = skills.get(cell)?.size ?? 0, has = skills.has(cell)
        // A day still to come cannot be opened; a past day without records can, and says so.
        if (cell > today) return <span key={cell} className="v8-cal-day" aria-disabled="true">{Number(cell.slice(8))}</span>
        return <button key={cell} type="button" className="v8-cal-day" data-level={count >= 3 ? 'strong' : has ? 'studied' : undefined} data-today={cell === today || undefined}
          aria-pressed={cell === day} aria-label={`${monthDay(cell)}${has ? '' : '，没有记录'}`} onClick={() => setPicked(cell)}>{Number(cell.slice(8))}</button>
      })}
    </div>
    <div className="v8-day v8-scroll" role="region" aria-label={`${monthDay(day)}的记录`} aria-live="polite">
      {skills.size === 0 ? <p className="v8-day-none">学过一次之后，这里按天记下做了什么。</p>
        : lines.length === 0 ? <p className="v8-day-none">{monthDay(day)}没有学习记录</p>
        : <><p className="v8-day-date"><strong>{monthDay(day)}</strong>{day === today && <span className="v8-tag" data-tone="slate">今天</span>}</p>
          <ul>{lines.map((line, index) => <li key={index}><span className="v8-tag" data-tone={DAY_TONES[line.kind]}>{line.kind}</span>
            {line.to ? <Link to={line.to} lang={line.lang}>{line.text}</Link> : <span lang={line.lang}>{line.text}</span>}</li>)}</ul></>}
    </div>
  </section>
}

const SKILL_WEEKS = 4
/** 听说读写: on how many of the last 28 days each was studied, counted from the same days the calendar marks. */
function FourSkills({ records }: { records: LearnRecords }) {
  const [today] = useState(() => localDate(new Date()))
  const from = new Date(`${today}T12:00:00`); from.setDate(from.getDate() - (SKILL_WEEKS * 7 - 1))
  const since = localDate(from), total = SKILL_WEEKS * 7
  const counts = new Map<string, number>()
  for (const [day, skills] of skillDays(records)) if (day >= since && day <= today) for (const skill of skills) counts.set(skill, (counts.get(skill) ?? 0) + 1)
  return <section className="v8-zone v8-me-skills" aria-label="听说读写">
    <header className="v8-kicker"><h2>听说读写</h2><span>近 {SKILL_WEEKS} 周各学了几天</span></header>
    <ul>{SKILLS.map((skill) => { const days = counts.get(skill) ?? 0
      return <li key={skill}><span>{skill}</span><i aria-hidden="true"><b style={{ width: `${days / total * 100}%` }} data-none={days === 0 || undefined} /></i><span>{days} 天</span></li> })}</ul>
  </section>
}

/** A month ago against now, measure by measure. */
function Compare({ records }: { records: LearnRecords }) {
  const { position } = useTodayPlan()
  const [now] = useState(() => Date.now())
  const { monthOld, first } = thenOf(records, now)
  const then = monthOld ? { from: now - 44 * DAY, to: now - 30 * DAY } : { from: first, to: Math.min(first + 7 * DAY, now - 14 * DAY) }
  // The same lookup the records tabs use (Me.tsx): the bank, the pool of the current unit and of every unit
  // already practised (exercisePool adds those from the records), and writing reviews.
  const current = position.current
  const items = new Map<string, { verb?: unknown }>([...ITEMS_BY_ID, ...exercisePool(records, current?.bookId ?? 'latelier-a1', current?.unit ?? '0', current?.level ?? 'A1').map((item) => [item.id, item] as const), ...writingReviewItems(records.writing).map((item) => [item.id, item] as const)])
  const isVerb = (itemId: string) => Boolean(items.get(itemId)?.verb)
  const before = measures(records, then, isVerb), after = measures(records, { from: now - 14 * DAY, to: now + DAY }, isVerb)
  return <section className="v8-zone v8-me-progress" aria-label="对比">
    <header className="v8-kicker"><h2>{monthOld ? '一个月前' : '第一周'} → 现在</h2><span>近 14 天对比{monthOld ? ' 30 天前' : '第一周'}</span></header>
    <table className="v8-me-compare"><tbody>{ROWS.map(({ key, name, show, lowerIsBetter }) => {
      const a = before[key], b = after[key]
      const better = a !== undefined && b !== undefined && a !== b ? (b < a) === Boolean(lowerIsBetter) : undefined
      return <tr key={key}><th scope="row">{name}</th><td>{a === undefined ? '—' : show(a, before)}</td><td data-better={better}>{b === undefined ? '—' : show(b, after)}</td></tr>
    })}</tbody></table>
  </section>
}

function thenOf(records: LearnRecords, now: number): Then {
  const first = DATED(records).reduce((earliest, record) => Math.min(earliest, Date.parse(record.at)), now)
  // A month ago if the records go back that far; otherwise the first week.
  return { monthOld: now - first >= 30 * DAY, first, now }
}

/** The corrected stretches of a piece, marked where they stand in what was written. */
function marked(record: WritingRecord): ReactNode {
  const spans: [number, number][] = []
  for (const { original } of record.corrections) {
    const at = original ? record.text.indexOf(original) : -1
    if (at >= 0 && !spans.some(([from, to]) => at < to && at + original.length > from)) spans.push([at, at + original.length])
  }
  spans.sort((a, b) => a[0] - b[0])
  const out: ReactNode[] = []
  let last = 0
  for (const [from, to] of spans) { out.push(record.text.slice(last, from), <mark key={from}>{record.text.slice(from, to)}</mark>); last = to }
  return [...out, record.text.slice(last)]
}

/** One piece of writing, or one debate, from back then beside the latest of the same kind. */
function Sides({ records }: { records: LearnRecords }) {
  const [now] = useState(() => Date.now())
  const then = thenOf(records, now)
  const writing = writingPair(records.writing, then), speaking = speakingPair(records.speaking, then)
  const [chosen, setChosen] = useState<'writing' | 'speaking'>()
  const side = chosen ?? (!writing && speaking ? 'speaking' : 'writing')
  const pair: Pair<WritingRecord | SpeakingRecord> | undefined = side === 'writing' ? writing : speaking
  const rate = (record: WritingRecord) => record.words > 0 ? (record.corrections.length / record.words * 100).toFixed(1) : undefined
  return <section className="v8-zone v8-me-sides" aria-label="前后产出对照">
    <header className="v8-me-sides-head"><div><h2>前后产出对照</h2><small>同类题目，{then.monthOld ? '一个月前' : '第一周'}和现在</small></div>
      <Segmented label="对照内容" items={[['writing', '写作'], ['speaking', '口语']] as const} value={side} onChange={setChosen} /></header>
    {!pair && <p className="v8-day-none">{side === 'writing' ? '同类题目还不到两篇' : '答辩还不到两次'}</p>}
    {pair && <div className="v8-me-pair v8-scroll">
      {[pair.then, pair.now].map((record, index) => <figure key={index} data-now={index === 1 || undefined} aria-label={index ? '现在' : then.monthOld ? '一个月前' : '第一周'}>
        <figcaption><span>{monthDay(localDate(record.at))}</span>
          {record.kind === 'piece' ? <span className="v8-tag" data-tone={index ? 'sage' : 'rose'}>纠正 {record.corrections.length} 处 · {record.words} 词</span>
            : <span className="v8-tag" data-tone={index ? 'sage' : 'oat'}>{clockLabel(record.seconds)} · {debateCheck(record)}</span>}</figcaption>
        <p lang="fr">{record.kind === 'piece' ? marked(record) : record.transcript || '（没有转写）'}</p>
      </figure>)}
    </div>}
    {pair && side === 'writing' && writing && <footer className="v8-me-sides-foot">
      <span>{rate(writing.then) && rate(writing.now) ? `每百词纠正 ${rate(writing.then)} → ${rate(writing.now)}` : ''}</span>
      <Link className="btn3 quiet small" to={`/writing?piece=${encodeURIComponent(writing.now.sessionId)}`}>看批改 ›</Link></footer>}
  </section>
}
