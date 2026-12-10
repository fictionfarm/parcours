import { useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { practiceExclusions } from '@/learn/pruning.mjs'
import { exercisePool } from '@/learn/unitExercises.mjs'
import { BANK, ITEMS_BY_ID, POINTS } from '@/v3/learn/bank'
import { useLibraryItems } from '@/v3/learn/library'
import { chunkCountLabel, chunkRoundCounts, planChunks } from '@/v3/learn/chunks'
import { bestRereads, cellItem, cellKey, dailyFluency, missedConjugations, subjectOf, TENSE_LABELS } from '@/v3/learn/fluency'
import { useRecords } from '@/v3/learn/recordsContext'
import { answeredItemStates, itemStates, localDate, pointProgress } from '@/v3/learn/schedule'
import { durationLabel, nextSpeakingDocument, recentSpeaking } from '@/v3/learn/speaking'
import type { BankItem } from '@/v3/learn/types'
import { useTodayPlan } from '@/v3/learn/useTodayPlan'
import { GENRES, reviewDue, SUJETS, writingReviewItems } from '@/v3/learn/writing'
import { QuickLookup } from '@/v3/reference/QuickLookup'
import { archiveAt } from '@/v3/shell/navigation'
import { unitStepLinks } from '@/v3/textbook/unitStepLinks'
import { Segmented } from '@/v3/ui/Segmented'
import './practice8.css'

/* 练习: what you choose to practise, apart from today's session. The entry's tabs are 语法与错题 · 流利度 ·
   写与说 · 阶梯任务 · 考试与参考 (shell/navigation.ts); this file holds the three that are lists of drills
   (Neon's practice.html): a list of what can be started on the left, what the records say is waiting
   on the right.
   - 语法与错题 (/practice): the grammar points of one level; beside them the questions last answered wrong;
   - 流利度 (/practice/fluency): the fluency drills; beside them the conjugations last answered wrong;
   - 写与说 (/practice/output): writing and the spoken defence; beside them the subjects to choose from.
   Listening has its own entry (盲听): nothing here starts it. */

function useLoaded() {
  const { records, error } = useRecords()
  return { records, state: error ? <div className="page3 v8-page"><p className="error3" role="alert">{error}</p></div>
    : !records ? <div className="page3 v8-page"><p className="v8-loading" role="status">正在打开学习记录…</p></div> : undefined }
}

type Tone = 'slate' | 'sage' | 'oat' | 'mauve' | 'rose' | undefined

/** One thing that can be started: its name, what the records say about it, and a tag that says what a click does. */
function Start({ to, name, meta, tag, tone, id, current, lang }: { to?: string; name: ReactNode; meta?: ReactNode; tag?: string; tone?: Tone; id?: string; current?: boolean; lang?: string }) {
  const body = <>
    <span className="v8-hub-main"><strong lang={lang}>{name}</strong>{meta && <small>{meta}</small>}</span>
    {tag && <span className="v8-tag" data-tone={tone}>{tag} ›</span>}
  </>
  return <li>{to ? <Link className="v8-hub-row" id={id} aria-current={current ? 'true' : undefined} to={to}>{body}</Link>
    : <div className="v8-hub-row" id={id} tabIndex={-1} aria-current={current ? 'true' : undefined} data-idle>{body}</div>}</li>
}

const KIND = (item: BankItem): { text: string; tone: Tone } => item.type === 'correction' ? { text: '习作', tone: 'rose' } : item.word ? { text: '查词', tone: 'oat' }
  : item.type === 'choice' ? { text: '选择', tone: 'slate' } : item.type === 'cloze' ? { text: '填空', tone: 'slate' } : { text: '变位', tone: 'oat' }

export function PracticePage() {
  const { records, state } = useLoaded()
  const plan = useTodayPlan()
  const [params] = useSearchParams()
  const point = params.get('point')
  const library = useLibraryItems()
  const [chosen, setChosen] = useState<string>()
  const levels: string[] = [...new Set(POINTS.map((item) => item.level))]
  const current = plan.position.current
  const level = chosen ?? POINTS.find((item) => item.key === point)?.level ?? (current && levels.includes(current.level) ? current.level : levels[0])
  // A link from 时态 (?point=) opens the level of its point and marks the row.
  const [seenPoint, setSeenPoint] = useState(point)
  if (seenPoint !== point) { setSeenPoint(point); setChosen(undefined) }
  useEffect(() => {
    if (!records || !point) return
    const target = document.getElementById(`point-${point}`)
    target?.scrollIntoView({ block: 'center' })
    target?.focus({ preventScroll: true })
  }, [records, point])
  if (!records) return state

  const flagged = practiceExclusions(records.flags.map((flag) => flag.itemId), records.pruning)
  const answered = answeredItemStates(records.attempts)
  // The bank's own questions, then the content library's ready-made ones listed under the same points.
  const own = new Set(BANK.map((item) => item.id))
  const progress = pointProgress([...BANK, ...library.items.filter((item) => !own.has(item.id))], itemStates(records.attempts), localDate(new Date()), flagged, answered)
  const wrong = [...answered.values()].filter((entry) => !entry.lastCorrect && !flagged.has(entry.itemId)).sort((a, b) => b.lastAt.localeCompare(a.lastAt))
  const items = new Map<string, BankItem>([...library.items.map((item) => [item.id, item] as const), ...ITEMS_BY_ID, ...(current ? exercisePool(records, current.bookId, current.unit, current.level).map((item) => [item.id, item] as const) : []),
    ...writingReviewItems(records.writing).map((item) => [item.id, item] as const)])
  const lastAnswer = new Map(records.attempts.map((attempt) => [attempt.itemId, attempt.answer]))
  const book = plan.books.find((entry) => entry.id === current?.bookId), unit = book?.units.find((entry) => entry.unit === current?.unit)
  const quiz = book && unit ? unitStepLinks(book, unit, plan, records, 'practice')?.steps.find(({ step }) => step.id === 'quiz') : undefined

  return <div className="page3 page5-fixed v8-page v8-practice">
    <h1 className="sr-only">语法与错题</h1>
    <QuickLookup wide />
    <div className="v8-practice-bar">
      <Segmented label="等级" items={levels.map((value) => [value, value] as const)} value={level} onChange={setChosen} />
      {wrong.length > 0 && <Link className="btn3 primary small" to="/session?source=mistakes&from=practice">重做答错的 {wrong.length} 题</Link>}
    </div>
    <div className="v8-split2">
      <section className="v8-hub v8-scroll" aria-label={`${level} 语法点`}><ul>{POINTS.filter((item) => item.level === level).map((item) => {
        const entry = progress.get(item.key)
        return <Start key={item.key} id={`point-${item.key}`} current={item.key === point} name={item.label}
          to={entry ? `/session?${new URLSearchParams({ source: 'point', point: item.key })}` : undefined}
          meta={entry ? `${item.level} · 共 ${entry.total} 题 · 做过 ${entry.seen} · 稳定 ${entry.steady}` : library.ready ? `${item.level} · 还没有题` : `${item.level} · 正在读取题目…`}
          tag={!entry ? undefined : entry.due > 0 ? `到期 ${entry.due}` : entry.steady === entry.total ? '稳固' : entry.seen > 0 ? '继续' : '开始'}
          tone={!entry ? undefined : entry.due > 0 ? 'slate' : entry.steady === entry.total ? 'sage' : undefined} />
      })}</ul></section>
      <aside className="v8-zone v8-practice-side" aria-label="待重做错题">
        <h2 className="v8-zone-title"><span>待重做错题</span>{wrong.length > 0 && <span className="v8-tag" data-tone="rose">{wrong.length} 题</span>}</h2>
        {wrong.length === 0 ? <p className="v8-practice-none">没有待重做的题</p> : <ul className="v8-practice-rows v8-scroll">{wrong.filter((entry) => items.has(entry.itemId)).slice(0, 30).map((entry) => {
          const item = items.get(entry.itemId)!, kind = KIND(item), mine = lastAnswer.get(entry.itemId)
          return <li key={entry.itemId}><span className="v8-practice-fix" lang="fr">{mine && <><del>{mine}</del><span aria-hidden="true"> → </span></>}{item.answer}</span><span className="v8-tag" data-tone={kind.tone}>{kind.text}</span></li>
        })}</ul>}
        {quiz && unit && <footer className="v8-practice-foot"><span>Unité {unit.unit} 单元测验 · {quiz.label}</span>
          {!quiz.unavailable && <Link className="btn3 small" to={quiz.to}>进入测验</Link>}</footer>}
      </aside>
    </div>
  </div>
}

export function PracticeFluencyPage() {
  const { records, state } = useLoaded()
  const plan = useTodayPlan()
  if (!records) return state
  const scope = plan.model?.current
  const chunkPlan = scope ? planChunks({ chunks: plan.chunks, records: records.fluency, today: plan.today, scope: { ...scope, studiedUnits: plan.position.units.filter((unit) => unit.complete), decisions: records.pruning } }) : undefined
  const chunkCounts = chunkPlan ? chunkRoundCounts(chunkPlan.items, records.fluency, plan.today) : undefined
  const days = dailyFluency(records.fluency).filter((day) => day.total > 0)
  const answered = days.reduce((sum, day) => sum + day.total, 0)
  const accuracy = answered ? Math.round(days.reduce((sum, day) => sum + day.accuracy * day.total, 0) / answered * 100) : undefined
  const missed = missedConjugations(records.fluency)
  const best = Math.max(0, ...bestRereads(records.fluency).values())
  const count = (kind: string) => records.fluency.filter((record) => record.kind === kind).length
  const retell = records.fluency.filter((record) => record.kind === 'retell').sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  return <div className="page3 page5-fixed v8-page v8-practice">
    <h1 className="sr-only">流利度</h1>
    <QuickLookup wide />
    <div className="v8-split2">
      <section className="v8-hub v8-scroll" aria-label="流利度练习"><ul>
        <Start to="/fluency?mode=conjugation" name="变位速答" tag="开始" tone="slate" meta={accuracy === undefined ? '10 题限时' : `10 题限时 · 近 14 天 ${answered} 题 · 正确率 ${accuracy}%`} />
        <Start to="/fluency?mode=chunks" name="语块回想" tag={chunkCounts && chunkCounts.due > 0 ? `到期 ${chunkCounts.due}` : '开始'} tone={chunkCounts && chunkCounts.due > 0 ? 'oat' : undefined} meta={chunkCounts && chunkCountLabel(chunkCounts)} />
        <Start to="/fluency?mode=shadow" name="跟读" tag="开始" meta={count('shadow') > 0 ? `逐句跟读 · 练过 ${count('shadow')} 次` : '逐句跟读'} />
        <Start to="/fluency?mode=reread" name="重复朗读" tag="开始" meta={best > 0 ? `三遍计时 · 最好每分钟 ${Math.round(best)} 词` : '三遍计时'} />
        <Start to="/retell" name="4 / 3 / 2 限时复述" tag="开始" meta={retell?.kind === 'retell' ? `上次 ${localDate(retell.at)} · ${retell.rounds.map(durationLabel).join(' / ')}` : '4 分钟 → 3 分钟 → 2 分钟'} />
      </ul></section>
      <aside className="v8-zone v8-practice-side" aria-label="最近答错的变位">
        <h2 className="v8-zone-title"><span>最近答错的变位</span>{missed.length > 0 && <Link to="/fluency?mode=conjugation&focus=missed">专门练这些 ›</Link>}</h2>
        {missed.length === 0 ? <p className="v8-practice-none">没有待重做的变位</p> : <ul className="v8-practice-rows v8-scroll">{missed.map((cell) => <li key={cellKey(cell)}>
          <span><strong lang="fr">{subjectOf(cell)} · {cell.verb}</strong> · {TENSE_LABELS[cell.tense]}</span><span className="v8-practice-fix" lang="fr">{cellItem(cell).answer}</span>
        </li>)}</ul>}
      </aside>
    </div>
  </div>
}

export function PracticeOutputPage() {
  const { records, state } = useLoaded()
  if (!records) return state
  const flagged = practiceExclusions(records.flags.map((flag) => flag.itemId), records.pruning)
  const reviews = writingReviewItems(records.writing).filter((item) => !flagged.has(item.id))
  const states = itemStates(records.attempts), today = localDate(new Date())
  const due = reviews.filter((item) => reviewDue(item, states, today)).length
  const written = new Set(records.writing.map((piece) => piece.sujetId))
  const exams = records.writing.filter((piece) => piece.sujetId && !piece.sujetId.startsWith('mainline-') && piece.mode === 'exam').length
  const spoken = recentSpeaking(records.speaking)
  const nextDoc = nextSpeakingDocument(records.speaking)
  // Subjects not written yet come first; the order inside each half is the catalogue's.
  const sujets = [...SUJETS.filter((sujet) => !written.has(sujet.id)), ...SUJETS.filter((sujet) => written.has(sujet.id))]
  return <div className="page3 page5-fixed v8-page v8-practice">
    <h1 className="sr-only">写与说</h1>
    <QuickLookup wide />
    <div className="v8-split2">
      <section className="v8-hub v8-scroll" aria-label="写与说的练习"><ul>
        <Start to="/writing?mode=today&from=practice" name="每日仿写" tag="开始写" tone="slate" meta={reviews.length > 0 ? `改错句 ${reviews.length} 道 · ${due} 道到期` : undefined} />
        <Start to="/writing?mode=exam" name="考试作文" tag="选题" tone="oat" meta={`${SUJETS.length} 个题目${exams > 0 ? ` · 写过 ${exams} 篇` : ''}`} />
        <Start to="/speaking?mode=practice" name="口语答辩" tag="开始说" tone="mauve" meta={spoken.okRatio !== null ? `近 14 天「基本对」${Math.round(spoken.okRatio * 100)}% · ${spoken.assessed} 次` : undefined} />
      </ul></section>
      <aside className="v8-zone v8-practice-side" aria-label="作文题目与答辩材料">
        <h2 className="v8-zone-title"><span>作文题目与答辩材料</span>{records.writing.length > 0 && <Link to={archiveAt('写')}>写过的习作 ›</Link>}</h2>
        <ul className="v8-practice-cards v8-scroll">
          {nextDoc && <li><Link className="v8-practice-card" to="/speaking?mode=practice">
            <span className="v8-practice-card-head"><span lang="fr">{nextDoc.titleFr}</span><span className="v8-tag" data-tone="mauve">{nextDoc.level} 口语</span></span><small>下一份答辩材料</small></Link></li>}
          {sujets.map((sujet) => <li key={sujet.id}><Link className="v8-practice-card" to={`/writing?mode=exam&sujet=${sujet.id}`} aria-label={`写：${sujet.titleFr}`}>
            <span className="v8-practice-card-head"><span lang="fr">{sujet.titleFr}</span><span className="v8-tag" data-tone={sujet.level === 'B2' ? 'oat' : undefined}>{sujet.level}</span></span>
            <small>{GENRES[sujet.genre]} · {sujet.words} 词{written.has(sujet.id) ? ' · 写过' : ''}</small></Link></li>)}
        </ul>
      </aside>
    </div>
  </div>
}
