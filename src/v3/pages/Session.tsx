import { itemExcluded, practiceExclusions } from '@/learn/pruning.mjs'
import { useLearningStep } from '../shell/stepContext'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { BANK, POINTS, POINTS_BY_KEY } from '../learn/bank'
import { grade, type Grade } from '../learn/answers'
import { useRecords } from '../learn/recordsContext'
import { recordId } from '../learn/outbox'
import { answeredItemStates, itemStates, localDate, planSession, pointOf, sessionSize, type SessionSource } from '../learn/schedule'
import { TYPE_LABELS } from '../learn/rotation'
import type { Attempt, BankItem, LearnRecords } from '../learn/types'
import { afterBlank, correctedSentence, writingReviewItems } from '../learn/writing'
import { wordReviewItems } from '../learn/wordReviews'
import { useActivity } from '../learn/activity'
import { libraryPracticeItems, useLibraryItems } from '../learn/library'
import { ScrollArea } from '../ui/ScrollArea'
import { levelAllows } from '@/learn/unitSteps.mjs'
import { exercisePool, unitExerciseSet } from '@/learn/unitExercises.mjs'
import { prepareAcfleExercise } from '@/learn/acfle.mjs'
import { quizProgress, preQuizRecords, type QuizStarted, type QuizFinished } from '@/learn/unitQuiz.mjs'
import { mainlineApi } from '../api'
import { useTodayPlan } from '../learn/useTodayPlan'
import { unitProgress } from '@/learn/mainline.mjs'
import { PageHead } from '../ui/PageHead'
import { SupplementalNotes } from '../notes/SupplementalNotes'
import { Panel } from '../ui/Panel'
import { QuickLookup } from '../reference/QuickLookup'
import './drills7.css'
import './drill8.css'
import './session8.css'

const ACCENTS = ['é', 'è', 'ê', 'ë', 'à', 'â', 'î', 'ï', 'ô', 'û', 'ù', 'ç', 'œ', '’']

/** True when focus fell back to the page (or stayed on a now-disabled control), never when the learner moved it elsewhere. */
function focusLost() {
  const active = document.activeElement
  return !active || active === document.body || active.matches(':disabled')
}

interface Turn { item: BankItem; kind: 'first' | 'retry'; rotation?: { forItemId: string }; review?: boolean }
interface Outcome { item: BankItem; correct: boolean; answer: string }

function sourceFrom(params: URLSearchParams): SessionSource {
  const kind = params.get('source')
  if (kind === 'point' && params.get('point')) return { kind: 'point', point: params.get('point')! }
  if (kind === 'mistakes') return { kind: 'mistakes' }
  return { kind: 'today' }
}

const filled = correctedSentence

/** 我的 › 错题, where « 重做这些题 » starts (Me.tsx reads the tab from the address). */
export const ME_MISTAKES = '/me/archive?tab=%E9%94%99%E9%A2%98' // 档案, tab=错题
type SessionExit = '/practice' | '/' | typeof ME_MISTAKES | `/library/textbooks/${string}`
/** A unit step opened from 书架 › 课本 returns to that book's contents (textbook/unitStepLinks.ts). */
function shelfExit(params: URLSearchParams): SessionExit | undefined {
  const back = params.get('back')
  return params.get('from') === 'shelf' && back?.startsWith('/library/textbooks/') ? back as SessionExit : undefined
}
/** Where « 结束本组 » and the summary lead: back to the page the drill was started from
    (书架, 练习 or 我的), otherwise to 今天. */
function sessionExit(source: SessionSource, params: URLSearchParams): SessionExit {
  if (params.get('from') === 'me') return ME_MISTAKES
  return shelfExit(params) ?? (source.kind === 'point' || params.get('from') === 'practice' ? '/practice' : '/')
}
const quizExit = (params: URLSearchParams): SessionExit => shelfExit(params) ?? (params.get('from') === 'practice' ? '/practice' : '/')
const EXIT_LABEL: Record<string, string> = { '/practice': '回到练习', '/': '回到今天', [ME_MISTAKES]: '回到我的' }
const exitLabel = (exit: SessionExit) => EXIT_LABEL[exit] ?? '回到目录'

export function SessionPage() {
  const { ready: activityReady } = useActivity()
  const { records, error } = useRecords()
  const [params] = useSearchParams()
  // Practising one grammar point also draws on the content library's questions listed under it.
  const library = useLibraryItems()
  if (error) return <div className="page3"><p className="error3">{error}</p></div>
  if (!records || !activityReady || params.get('source') === 'point' && !library.ready) return <div className="page3"><p className="note3">正在准备题目…</p></div>
  if (params.get('source') === 'quiz') return <QuizSession key={`${params.get('book')}:${params.get('unit')}`} records={records} />
  // A new search string (« 再练一组 ») starts a new session.
  return <Runner key={params.toString()} records={records} source={sourceFrom(params)} />
}

function QuizSession({ records }: { records: LearnRecords }) {
  const [params] = useSearchParams(), plan = useTodayPlan(), { reload } = useRecords()
  const book = plan.books.find((b) => b.id === params.get('book')), unit = book?.units.find((u) => u.unit === params.get('unit'))
  const progress = book && unit ? unitProgress(book, unit, plan.books, records, BANK, { today: plan.today }) : undefined
  const current = progress?.quiz
  const [quiz, setQuiz] = useState<QuizStarted | undefined>(() => current?.latest && (current.active || current.passed || !current.canStart) ? current.latest : undefined)
  const [error, setError] = useState<string>(), [retry, setRetry] = useState(0)
  const requested = useRef(false)
  // The status pages leave the way the quiz itself does: to wherever it was opened from.
  const exit = quizExit(params), leave = <Link className="btn3 quiet" to={exit}>{exitLabel(exit)}</Link>
  useEffect(() => {
    if (requested.current || !progress || current?.notApplicable || quiz) return
    requested.current = true
    void mainlineApi.quizStart(progress.sourceRef).then((start) => { setQuiz(start); reload() })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '测验没有保存上。'))
  }, [progress, current, quiz, reload, retry])
  if (error) return <div className="page3 rd-drill-status"><h1>单元测验</h1><p role="alert" className="error3">{error}</p><p className="row3"><button className="btn3" onClick={() => { requested.current = false; setError(undefined); setRetry((n) => n + 1) }}>重试</button>{leave}</p></div>
  if (!progress) return <div className="page3 rd-drill-status"><p role="alert">{plan.error ?? '这个单元的题库尚未准备好。'}</p><p className="row3">{leave}</p></div>
  if (current?.notApplicable) return <div className="page3 rd-drill-status"><h1>单元测验 · 不适用</h1><p>本单元题目不足 5 道，不设测验</p><p className="row3">{leave}</p></div>
  if (!quiz) return <div className="page3 rd-drill-status"><p role="status">正在保存测验题目…</p></div>
  if (quiz.itemIds.some((id) => !progress.exercises.some((item) => item.id === id))) return <div className="page3 rd-drill-status"><p role="alert">这次测验的题目暂时不可用，请恢复题库后继续。已保存的作答会保留。</p><p className="row3">{leave}</p></div>
  return <Runner key={quiz.activityId} records={records} source={{ kind: 'today' }} quiz={quiz} />
}

function Runner({ records, source, quiz }: { records: LearnRecords; source: SessionSource; quiz?: QuizStarted }) {
  const { recordAttempt, flagItem } = useRecords()
  const activity = useActivity()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const exit = quiz ? quizExit(params) : sessionExit(source, params)
  // The queue is fixed when the session starts; answers given during it do not reshuffle it.
  const [queue, setQueue] = useState<Turn[]>(() => {
    const select = (): Turn[] => {
      if (quiz) {
        const items = unitExerciseSet(activity.bookId, activity.unit, activity.level)
        return quizProgress(quiz, records).remainingIds.map((id) => ({ item: items.find((item) => item.id === id)!, kind: 'first' }))
      }
      if (activity.task) {
        const task = activity.task, items = [...exercisePool(records, activity.bookId, activity.unit, activity.level), ...BANK, ...writingReviewItems(records.writing), ...wordReviewItems(records)]
        const done = new Set(records.attempts.filter((a) => a.activityId === task.activityId && a.kind === 'first').map((a) => a.itemId))
        return [...new Set([...task.reviewIds, ...task.itemIds])].filter((id) => !done.has(id)).flatMap((id) => {
          const item = items.find((i) => i.id === id); return item ? [{ item, kind: 'first' as const, rotation: task.rotations?.[id], review: task.reviewIds.includes(id) }] : []
        })
      }
      if (source.kind === 'today' && activity.context.sourceRef) {
        const items = unitExerciseSet(activity.bookId, activity.unit, activity.level)
        const attempted = new Set(records.attempts.filter((a) => a.rotation || (a.unitRef ?? a.sourceRef)?.id === activity.bookId && (a.unitRef ?? a.sourceRef)?.unit === activity.unit).map((a) => a.itemId))
        const eligible = items.filter((item) => !practiceExclusions(records.flags.map((f) => f.itemId), records.pruning).has(item.id))
        const fresh = eligible.filter((item) => !attempted.has(item.id))
        return (fresh.length ? fresh : eligible).slice(0, 10).map((item) => ({ item, kind: 'first' }))
      }
      // The library's listed questions come last: of two copies of an item (same id), the one tagged with its practice point is kept.
      const available = [...new Map([...BANK, ...exercisePool(records, activity.bookId, activity.unit, activity.level), ...(source.kind === 'point' ? libraryPracticeItems() : [])].map((item) => [item.id, item])).values()]
      const plan = planSession({
        bank: source.kind === 'today' ? available.filter((i) => levelAllows(activity.level, i.level)) : available,
        writingItems: writingReviewItems(records.writing), points: POINTS, states: itemStates(records.attempts), answered: answeredItemStates(records.attempts), flagged: practiceExclusions(records.flags.map((flag) => flag.itemId), records.pruning),
        decisions: records.pruning, today: localDate(new Date()), size: sessionSize(), source, level: activity.level,
      })
      const states = itemStates(records.attempts)
      return plan.items.map((item) => ({ item, kind: 'first',
        review: (states.get(item.id)?.dueOn ?? '9999') <= localDate(new Date()),
        rotation: !states.has(item.id) ? [...records.attempts].reverse().find((a) => a.itemId === item.id && a.kind === 'first')?.rotation : undefined }))
    }
    return select().filter((turn) => !itemExcluded(records.pruning, turn.item.id) && !itemExcluded(records.pruning, turn.rotation?.forItemId ?? turn.item.id)).map((turn) => ({ ...turn, item: prepareAcfleExercise(turn.item) }))
  })
  const [sessionId] = useState(() => quiz?.sessionId ?? `s-${Date.now().toString(36)}`)
  const [answeredBefore] = useState(() => quiz ? quizProgress(quiz, records).answers.length : 0)
  const [index, setIndex] = useState(0)
  const [response, setResponse] = useState('')
  const [result, setResult] = useState<Grade>()
  const [outcomes, setOutcomes] = useState<Outcome[]>([])
  const [saveError, setSaveError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const pendingAttempt = useRef<Omit<Attempt, 'at'>>(undefined)
  const advanceAfterSave = useRef(false)
  const nextRef = useRef<() => void>(() => {})
  const writing = useRef(false)
  const [flagging, setFlagging] = useState(false)
  const [flagNote, setFlagNote] = useState('')
  const [flagged, setFlagged] = useState<Set<string>>(() => new Set())
  // A failed 记下这题 has its own message (it does not hold back 下一题) and keeps its id for the next press.
  const [flagError, setFlagError] = useState<string>()
  const flagId = useRef<{ itemId: string; clientId: string }>(undefined)
  const shownAt = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  const options = useRef<HTMLDivElement>(null)

  const turn = queue[index]
  useLearningStep(turn ? { title: quiz ? '单元测验' : '语法与变位', progress: `第 ${answeredBefore + index + 1} / ${quiz?.itemIds.length ?? queue.length} 题`, ratio: (answeredBefore + index + (result ? 1 : 0)) / Math.max(1, quiz?.itemIds.length ?? queue.length), skill: '语法与变位', combat: true } : undefined)
  useEffect(() => {
    shownAt.current = performance.now()
    if (input.current) input.current.focus()
    // A choice question has no field; keep Tab's place instead of losing it with the old button.
    else if (index > 0 && focusLost()) options.current?.focus({ preventScroll: true })
  }, [index])

  const saveAnswer = useCallback(async () => {
    if (writing.current || !pendingAttempt.current) return
    writing.current = true; setSaving(true); setSaveError(undefined)
    let saved = false
    try { await recordAttempt(pendingAttempt.current); pendingAttempt.current = undefined; saved = true }
    catch (reason) { setSaveError(reason instanceof Error ? reason.message : '记录没有保存上。') }
    finally { writing.current = false; setSaving(false) }
    if (advanceAfterSave.current) { advanceAfterSave.current = false; if (saved) nextRef.current() }
  }, [recordAttempt])
  const submit = useCallback((value: string) => {
    if (!turn || result || pendingAttempt.current || !value.trim()) return
    const graded = grade(turn.item, value)
    setResponse(value)
    setResult(graded)
    if (turn.kind === 'first') setOutcomes((current) => [...current, { item: turn.item, correct: graded.correct, answer: value }])
    // A first answer that was wrong comes back once at the end of the session.
    if (!quiz && !graded.correct && turn.kind === 'first') setQueue((current) => [...current, { ...turn, kind: 'retry' }])
    // Its own clientId: 重试保存 after the queue already saved it is answered with the stored row.
    pendingAttempt.current = { clientId: recordId(), itemId: turn.item.id, answer: value.trim(), correct: graded.correct, ms: Math.round(performance.now() - shownAt.current), kind: turn.kind, sessionId, ...activity.context,
      ...(turn.rotation ? { rotation: { forItemId: turn.rotation.forItemId } } : {}),
      ...(turn.item.sourceRef ? { sourceRef: turn.item.sourceRef, unitRef: activity.context.sourceRef } : {}),
      ...(quiz ? { activityId: quiz.activityId, unitRef: quiz.sourceRef } : {}) }
    void saveAnswer()
  }, [turn, result, saveAnswer, sessionId, activity.context, quiz])

  const next = useCallback(() => {
    // Enter while the answer is still being saved: move on once the save lands (see saveAnswer).
    if (pendingAttempt.current) { advanceAfterSave.current = writing.current; return }
    let upcoming = index + 1
    // Skip retries of items flagged during this session.
    while (queue[upcoming] && flagged.has(queue[upcoming].item.id)) upcoming += 1
    setIndex(upcoming)
    setResponse('')
    setResult(undefined)
    setFlagging(false)
    setFlagNote('')
    setFlagError(undefined)
  }, [index, queue, flagged])

  useEffect(() => { nextRef.current = next }, [next])

  // Grading disables the field or button that had focus; WebKit then leaves Tab nowhere visible.
  useEffect(() => {
    if (result && !saving && !saveError && !flagging && focusLost()) nextButton.current?.focus({ preventScroll: true })
  }, [result, saving, saveError, flagging])

  useEffect(() => {
    if (!result || flagging) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat) return
      // Keep native activation when Tab has moved to navigation or another control.
      if (event.target instanceof HTMLElement && event.target.closest('a, button:not(:disabled), textarea, select, summary, input:not(:disabled)')) return
      event.preventDefault(); next()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [result, flagging, next])

  if (quiz && !turn) return <QuizSummary quiz={quiz} records={records} exit={exit} />
  if (!queue.length) {
    return (
      <div className="page3 session3 session5 page5-fixed rd-drill v8-page v8-drill v8-session">
        <PageHead title="现在没有要练的题" />
        <section className="page5-stack"><div className="page5-scroll"><p className="sub">这一组的题都做过了，也没有到期的复习。可以去「练习」挑一个语法点。</p></div>
        <p className="row3 page5-footer"><Link className="btn3 quiet" to="/">回到今天</Link><Link className="btn3 primary" to="/practice">去练习</Link></p></section>
      </div>
    )
  }

  if (!turn) return <Summary outcomes={outcomes} source={source} exit={exit} onAgain={activity.task ? undefined : () => navigate(`/session?${new URLSearchParams({ ...sourceParams(source), ...(['practice', 'me'].includes(params.get('from') ?? '') ? { from: params.get('from')! } : {}), ...(activity.context.sourceRef ? { book: activity.bookId, unit: activity.unit } : {}), n: Date.now().toString(36) })}`)} />

  const { item } = turn
  const rotation = activity.task?.rotations?.[item.id]
  const point = POINTS_BY_KEY.get(pointOf(item))
  const [before, rawAfter = ''] = item.prompt.split('___')
  const shownAnswer = result && !result.correct ? item.answer : response
  const after = afterBlank(rawAfter, shownAnswer || item.answer)
  const insert = (character: string) => {
    const field = input.current
    if (!field) return
    const start = field.selectionStart ?? response.length
    const end = field.selectionEnd ?? response.length
    const value = `${response.slice(0, start)}${character}${response.slice(end)}`
    setResponse(value)
    // Return focus at once so a quick Enter submits instead of pressing the accent key again.
    field.focus()
    requestAnimationFrame(() => { field.setSelectionRange(start + character.length, start + character.length) })
  }
  const keyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || result) return
    event.preventDefault()
    // The same Enter must not also reach the « next » shortcut that the answer switches on.
    event.stopPropagation()
    submit(response)
  }

  // What this group practises, by grammar point (or kind of item), with how many of each are done.
  const nameOf = (entry: BankItem) => entry.type === 'correction' ? entry.source : entry.word ? '查过的词' : POINTS_BY_KEY.get(pointOf(entry))?.label ?? '本单元练习'
  const parts = new Map<string, { total: number; done: number }>()
  queue.forEach((entry, at) => {
    if (entry.kind !== 'first') return
    const part = parts.get(nameOf(entry.item)) ?? { total: 0, done: 0 }
    parts.set(nameOf(entry.item), { total: part.total + 1, done: part.done + (at < index || at === index && result ? 1 : 0) })
  })
  // Answered before this question, latest first; the one on screen appears once its feedback has been read past.
  const answered = outcomes.filter((outcome) => outcome.item.id !== item.id).reverse()
  // The toolbar shows the step and 第 n / N 题 (useLearningStep above), so the head does not repeat them.
  const heading = quiz ? '单元测验' : source.kind === 'point' ? point?.label ?? '语言聚焦' : '语言聚焦'
  // What kind of question this is, and where it comes from: one quiet line over it.
  const kind = item.type === 'correction' ? ['习作改错', 'rose'] : turn.kind === 'retry' ? ['再做一次', 'oat'] : turn.review ? ['到期复习', 'slate'] : item.word ? ['查过的词', 'mauve'] : [quiz ? '单元测验' : TYPE_LABELS[item.type], '']
  const origin = [item.type === 'correction' ? item.source : item.word ? '' : point?.label, item.type === 'correction' || item.word ? '' : item.level, rotation ? `换了题型（上次是${TYPE_LABELS[rotation.fromType]}）` : ''].filter(Boolean).join(' · ')
  const total = quiz?.itemIds.length ?? queue.length
  return (
    <div className="page3 session3 session5 page5-fixed rd-drill v8-page v8-drill v8-session">
      {/* The toolbar names the step and holds the one way out; the page itself starts with the question. */}
      <PageHead title={heading} hideTitle />
      <QuickLookup wide />
      {!quiz && activity.context.sourceRef?.kind === 'textbook' && <SupplementalNotes placement={`unit:${activity.bookId}:${activity.unit}`} />}
      <div className="v8-drill-split">
      <Panel tone="oat" className="card3 session5-card" aria-label="本题">
        <ScrollArea className="session5-scroll" label="题目" key={index}>
        <p className="v8-kicker"><span className="v8-tag" data-tone={kind[1] || undefined}>{kind[0]}</span>{origin && <span>{origin}</span>}</p>
        {item.instruction && <p className="ask" lang="fr">{item.instruction}</p>}
        {item.source === 'books' && <div className="book-exercise3-context" aria-label="整道练习的上下文和范例">
          {item.context?.map((text, index) => <p key={`context-${index}`} lang={text === '→ 本题' ? 'zh' : 'fr'} style={{ whiteSpace: 'pre-wrap' }}>{text}</p>)}
          {item.examples?.map((text, index) => <p key={`example-${index}`} lang="fr" style={{ whiteSpace: 'pre-wrap' }}>{text}</p>)}
        </div>}
        {item.type === 'correction' ? (
          <div className="form3 writing3-review">
            <h2>把标出的部分改对</h2>
            <p className="prompt3" lang="fr">{item.prompt.slice(0, item.correction!.start)}<mark>{item.prompt.slice(item.correction!.start, item.correction!.end)}</mark>{item.prompt.slice(item.correction!.end)}</p>
            <label className="ask" htmlFor="correction-answer">你的改法</label>
            <input id="correction-answer" ref={input} lang="fr" value={response} disabled={Boolean(result)} maxLength={6000}
              onChange={(event) => setResponse(event.target.value)} onKeyDown={keyDown} autoComplete="off" spellCheck={false} />
          </div>
        ) : item.type === 'form' ? (
          <div className="form3">
            <p className="ask">{item.word ? '看释义，写出这个词' : item.source === 'books' ? '写出完整句子' : item.verb?.tense === 'impératif présent' ? '写出命令式（不写主语）' : '写出主语和动词'}</p>
            <p className="what" lang={item.hint ? 'zh' : 'fr'}>{item.hint ?? item.prompt}</p>
            <input ref={input} lang="fr" aria-label="你的答案" value={response} disabled={Boolean(result)} onChange={(event) => setResponse(event.target.value)} onKeyDown={keyDown} autoComplete="off" spellCheck={false} />
          </div>
        ) : item.type === 'cloze' ? (
          <p className="prompt3" lang="fr">
            {before}
            <input ref={input} aria-label={result ? '正确答案' : '填空'} className={result ? 'is-answer' : undefined} value={result ? shownAnswer : response} disabled={Boolean(result)} style={{ width: `${Math.max(6, shownAnswer.length + 2)}ch`, maxWidth: '100%' }}
              onChange={(event) => setResponse(event.target.value)} onKeyDown={keyDown} autoComplete="off" spellCheck={false} />
            {after}
            {item.hint && <span className="hint" lang="zh">（{item.hint}）</span>}
          </p>
        ) : (
          <>
            <p className="prompt3" lang="fr">{before}{item.prompt.includes('___') && <span className={`blank${result ? ' is-answer' : ''}`} aria-label={result ? '正确答案' : undefined}>{result ? shownAnswer : '___'}</span>}{after}</p>
            {result && !result.correct && <p className="session5-chosen">你选的是：<del lang="fr">{response}</del></p>}
            <div ref={options} tabIndex={-1} className="options3" role="group" aria-label="选项">
              {item.options!.map((option) => (
                <button key={option} type="button" lang="fr" disabled={Boolean(result)} onClick={() => submit(option)}
                  aria-pressed={response === option}
                  className={result ? (option === item.answer ? 'is-answer' : option === response ? 'is-wrong' : '') : ''}>
                  {result && (option === item.answer || option === response) && <span aria-label={option === item.answer ? '正确答案' : '回答错误'}>{option === item.answer ? '✓' : '✗'}</span>}{option}</button>
              ))}
            </div>
          </>
        )}
        {item.type !== 'choice' && !result && (
          <>
            <div className="accents3" role="group" aria-label="插入法语字母">
              {ACCENTS.map((character) => <button key={character} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => insert(character)}>{character}</button>)}
            </div>
          </>
        )}
        {result && (
          <div aria-live="polite" className={`feedback3 ${result.correct ? 'is-right' : 'is-wrong'}`}>
            <p className="verdict">{result.correct ? '对了' : result.nearMiss === 'accents' ? ['acfle', 'books'].includes(item.source) ? '重音：字母对了，重音符号不对' : '字母对了，重音符号或撇号不对' : '不对'}</p>
            <p className="key" lang="fr">{!result.correct && item.type !== 'choice' && <span className="mine">{response}</span>}{filled(item, item.answer)}</p>
            <p className="why">{item.explanationZh}</p>
            {!quiz && !result.correct && turn.kind === 'first' && !flagged.has(item.id) && <p className="note3">这题会在这一组最后再出现一次。</p>}
            {saveError && <p className="error3" role="alert">这条记录没有保存上：{saveError} <button className="btn3" type="button" onClick={() => void saveAnswer()}>重试保存</button></p>}
            {saving && <p role="status">正在保存答案…</p>}
            {flagged.has(item.id)
              ? <p className="note3">已记下。这题先不再出现，等我复核后再决定修改还是删除。</p>
              : flagging
                ? (
                  <form className="flag3" onSubmit={(event) => {
                    event.preventDefault()
                    if (flagId.current?.itemId !== item.id) flagId.current = { itemId: item.id, clientId: recordId() }
                    setFlagError(undefined)
                    void flagItem({ itemId: item.id, answer: response, note: flagNote.trim() || undefined, clientId: flagId.current.clientId })
                      .then(() => { setFlagged((current) => new Set(current).add(item.id)); setFlagging(false) })
                      .catch((reason: unknown) => setFlagError(reason instanceof Error ? reason.message : '没有记下来。'))
                  }}>
                    <textarea aria-label="哪里有问题" placeholder="哪里有问题？可以不写。" value={flagNote} onChange={(event) => setFlagNote(event.target.value)} />
                    {flagError && <p className="error3" role="alert">没有记下来：{flagError}</p>}
                    <span className="row3"><button type="submit" className="btn3">记下这题</button><button type="button" className="btn3 quiet" onClick={() => setFlagging(false)}>算了</button></span>
                  </form>
                )
                : null}
          </div>
        )}
        </ScrollArea>
        <footer className="session5-footer">
          {result && !flagging && !flagged.has(item.id) && <button type="button" className="btn3 quiet" onClick={() => setFlagging(true)}>这题有问题</button>}
          {result ? <button ref={nextButton} type="button" className="btn3 primary" disabled={saving || Boolean(saveError)} onClick={next}>{index + 1 < queue.length ? '下一题' : '看小结'}</button>
            : item.type !== 'choice' && <button type="button" className="btn3 primary" disabled={!response.trim()} onClick={() => submit(response)}>检查</button>}
        </footer>
      </Panel>
      {/* Beside the question: where this group stands and what it practises. */}
      <aside className="v8-rail" aria-label="本组">
        <section className="v8-zone">
          <p className="v8-zone-title">{quiz ? '单元测验' : source.kind === 'mistakes' ? '重做答错的题' : source.kind === 'point' && point ? point.label : '本组'}<span>第 {answeredBefore + index + 1} / {total} 题</span></p>
          <ol className="v8-dots" aria-label={`第 ${answeredBefore + index + 1} 题，共 ${total} 题`}>
            {Array.from({ length: answeredBefore }, (_, at) => <li key={`before-${at}`} data-state="done" />)}
            {queue.map((entry, at) => {
              const outcome = entry.kind === 'first' ? outcomes.find((candidate) => candidate.item.id === entry.item.id) : undefined
              const state = at === index ? (result ? result.correct ? 'right' : 'wrong' : 'now') : at > index ? 'todo' : outcome ? outcome.correct ? 'right' : 'wrong' : 'done'
              return <li key={`${entry.item.id}-${at}`} data-state={state} />
            })}
          </ol>
        </section>
        <section className="v8-zone" data-fill>
        <p className="v8-zone-title">这一组练什么</p>
        <ul className="v8-session-parts" aria-label="这一组练什么">
          {[...parts].map(([name, part]) => <li key={name} data-done={part.done === part.total || undefined} aria-current={name === nameOf(item) || undefined}><span>{name}</span><span className="v8-meta">{part.done} / {part.total}</span></li>)}
        </ul>
        {answered.length > 0 && <ol className="v8-session-past" aria-label="这一组答过的">
          {answered.map((outcome) => <li key={outcome.item.id} data-correct={outcome.correct}>
            <span aria-hidden="true">{outcome.correct ? '✓' : '✗'}</span><span className="sr-only">{outcome.correct ? '答对' : '答错'}：</span>
            <span lang="fr">{filled(outcome.item, outcome.item.answer)}</span>
          </li>)}
        </ol>}
        </section>
      </aside>
      </div>
    </div>
  )
}

function sourceParams(source: SessionSource): Record<string, string> {
  if (source.kind === 'point') return { source: 'point', point: source.point }
  return { source: source.kind }
}

function QuizSummary({ quiz, records, exit }: { quiz: QuizStarted; records: LearnRecords; exit: SessionExit }) {
  const { reload } = useRecords(), activity = useActivity()
  const [finished, setFinished] = useState<QuizFinished>(), [error, setError] = useState<string>(), [retry, setRetry] = useState(0)
  const requested = useRef(false)
  useEffect(() => {
    if (requested.current) return
    requested.current = true
    void mainlineApi.quizFinish(quiz.activityId).then((result) => {
      setFinished(result); reload()
    }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '测验结果没有保存上。'))
  }, [quiz, reload, retry])
  const items = unitExerciseSet(activity.bookId, activity.unit, activity.level)
  const missed = quizProgress(quiz, records).answers.filter((answer) => !answer.correct)
  const plan = useTodayPlan(), book = plan.books.find((b) => b.id === quiz.sourceRef.id), unit = book?.units.find((u) => u.unit === quiz.sourceRef.unit)
  const optional = Boolean(preQuizRecords(records) && book && unit && unitProgress(book, unit, plan.books, records, BANK).legacyComplete)
  return <div className="page3 session3 session5 summary3 page5-fixed rd-drill v8-page v8-drill v8-session">
    <PageHead title={`单元测验${finished ? finished.passed ? ' · 已通过' : ' · 未通过' : ''}`} />
    <Panel tone="oat" className="session5-card"><ScrollArea className="session5-scroll" label="题目">
    {error && <p className="error3" role="alert">{error} <button className="btn3" onClick={() => { requested.current = false; setError(undefined); setRetry((n) => n + 1) }}>重试保存</button></p>}
    {!finished && !error && <p role="status">正在保存测验结果…</p>}
    {finished && <><div className="v8-settle" data-tone={finished.passed ? undefined : 'oat'}><div>
      <h2><span className="score">{finished.correct} / {finished.total}</span></h2>
      <p className="sub">{finished.passed ? '已通过 80% 通关线。' : `未达到 80% 通关线。错题已进入间隔复习，第二天起可以重测。${optional ? '这个单元仍保持已完成。' : ''}`}</p>
    </div><span className="v8-tag" data-tone={finished.passed ? 'sage' : 'oat'}>{finished.passed ? '已通过' : '未通过'}</span></div>
      {missed.length > 0 && <><h2>答错的题和正确答案</h2><ul className="missed3">{missed.map((answer) => {
        const item = items.find((item) => item.id === answer.itemId)!
        return <li key={answer.itemId}><p className="fr" lang="fr">{filled(item, item.answer)}</p><p className="zh">你写的是「{answer.answer}」。{item.explanationZh}</p></li>
      })}</ul></>}
    </>}
    </ScrollArea><footer className="session5-footer"><Link className="btn3 primary" to={exit}>{exitLabel(exit)}</Link></footer></Panel>
  </div>
}

function Summary({ outcomes, source, exit, onAgain }: { outcomes: Outcome[]; source: SessionSource; exit: SessionExit; onAgain?: () => void }) {
  const right = outcomes.filter((outcome) => outcome.correct).length
  const missed = outcomes.filter((outcome) => !outcome.correct)
  const again = Boolean(onAgain) && (source.kind !== 'mistakes' || missed.length > 0)
  return (
    <div className="page3 session3 session5 summary3 page5-fixed rd-drill v8-page v8-drill v8-session">
      <PageHead title="本组小结" /><Panel tone="oat" className="session5-card"><ScrollArea className="session5-scroll" label="本组小结">
      <div className="v8-settle" data-tone={missed.length ? 'oat' : undefined}><div>
        <h2><span className="score">{right} / {outcomes.length}</span></h2>
        <p className="kicker">{source.kind === 'point' ? POINTS_BY_KEY.get(source.point)?.label : source.kind === 'mistakes' ? '重做答错的题' : '今天的语法与变位'}</p>
      </div>{missed.length === 0 && outcomes.length > 0 && <span className="v8-tag" data-tone="sage">全对</span>}</div>
      {missed.length > 0 && (
        <>
          <h2>答错的题</h2>
          <ul className="missed3">
            {missed.map(({ item, answer }) => (
              <li key={item.id}>
                <p className="fr" lang="fr" style={{ margin: 0 }}>{filled(item, item.answer)}</p>
                <p className="zh" style={{ margin: '2px 0 0' }}>你写的是「{answer}」。{item.explanationZh}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      </ScrollArea><footer className="session5-footer">
        {/* Free practice goes on by default and leaving is the second choice; 今天's round (no 再练一组) and a
            mistakes round that came out all right leave by default. The default button is the last one. */}
        {again ? <><Link className="btn3" to={exit}>{exitLabel(exit)}</Link><button type="button" className="btn3 primary" onClick={onAgain}>再练一组</button></>
          : <>{onAgain && <button type="button" className="btn3" onClick={onAgain}>再练一组</button>}<Link className="btn3 primary" to={exit}>{exitLabel(exit)}</Link></>}
      </footer></Panel>
    </div>
  )
}
