import { PageHead } from '../ui/PageHead'
import { Panel } from '../ui/Panel'
import { ScrollArea } from '../ui/ScrollArea'
import { useLearningStep } from '../shell/stepContext'
import { ToolbarLead } from '../shell/toolbarSlots'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { listeningApi } from '../api'
import { gradeListeningAnswer, gradeListeningSentence, listeningCategoryProgress, listeningCategoryResults, listeningPlayLimit, textbookListeningUrl, type BlindListening, type ListeningQuestion, type ListeningQuestions, type ListeningRetellFeedback } from '../learn/listening'
import { useRecords } from '../learn/recordsContext'
import { useGenerationService } from '../learn/generationService'
import { CodexRetired } from '../ai/CodexRetired'
import { CODEX_RETIRED } from '../onboarding/realServices'
import { recordId } from '../learn/outbox'
import { useListeningMaterial } from '../learn/useListeningMaterial'
import { useActivity } from '../learn/activity'
import type { LearnRecords, ListeningInput, ListeningRetell } from '../learn/types'
import { ListeningPlayer } from '../listening/ListeningPlayer'
import { ListeningQuestionForm } from '../listening/ListeningQuestionForm'
import { ListeningCatalogue } from '../listening/ListeningCatalogue'
import { ListeningPreparation } from '../listening/ListeningPreparation'
import { listeningPreparationSeconds } from '../listening/preparation'
import type { ListeningProgress } from '../listening/preparation'
import { createPlaybackBudget } from '../shell/player'
import '../listening/listening7.css'
import '../listening/listening8.css'
import { MaterialPractice } from '../materials/MaterialPractice'
import { TranscriptReading } from '../reading/TranscriptReading'
import { ListeningRetellForm } from '../listening/ListeningRetellForm'
import { ListeningRetellResult } from '../listening/ListeningRetellResult'
import { ListeningAnswers } from '../listening/ListeningAnswers'
import { ListeningSavedResult } from '../listening/ListeningSavedResult'
import { latestDailyListening, useDraftState, useDraftRef, useListeningDraft, type ListeningSlot } from '../listening/session'

export function ListeningPage() {
  const [params] = useSearchParams()
  const { records, error } = useRecords()
  const today = params.get('mode') === 'today'
  // The catalogue's ready drawer has already asked how to start (questions=new|auto, listen=1).
  const start: Start | undefined = params.get('listen') === '1' ? 'listen' : params.get('questions') === 'new' ? 'new' : params.get('questions') === 'auto' ? 'auto' : undefined
  if (params.has('repeat')) return <RepeatListening key={`${params.get('repeat')}:${params.get('questions')}`} cacheKey={params.get('repeat')!} mode={params.get('questions') === 'new' ? 'new' : 'redo'} />
  if (params.has('result')) return <ListeningSavedResult key={params.get('result')} sessionId={params.get('result')!} />
  const source = params.get('source') ?? undefined
  const textbook = params.get('textbook'), media = params.get('media')
  if (textbook && media) return <TextbookListeningLoader key={`${textbook}:${media}`} textbook={textbook} media={media} today={today} start={start} />
  if (!params.has('mode') && !source) return <ListeningCatalogue />
  if (params.get('mode') === 'practice' && !params.has('source') && !params.has('activity')) {
    return records ? <DailyListening key={records.directory} records={records} start={start} /> : <ListeningLoadStatus error={error} />
  }
  const chosen = source ? params.get('episode') ?? undefined : undefined
  return <ListeningLoader key={`${today}:${source ?? 'daily'}:${chosen ?? ''}`} ready={Boolean(records)} error={error} today={today} source={source} episode={chosen} start={start} />
}

function RepeatListening({ cacheKey, mode }: { cacheKey: string; mode: 'redo' | 'new' }) {
  const [group, setGroup] = useState<ListeningQuestions>(), [error, setError] = useState<string>()
  const { records } = useRecords()
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const value: ListeningQuestions = mode === 'redo' ? await listeningApi.cachedQuestions(cacheKey, controller.signal) : { questions: [], filtered: false }
      if (mode === 'redo' && (!value.filtered || !value.questions.length)) throw new Error('旧题组没有通过核对，请从盲听目录重新打开。')
      const material = value.material ?? await listeningApi.replayMaterial(cacheKey, controller.signal)
      if (!controller.signal.aborted) setGroup({ ...value, material })
    })().catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '旧题组读取失败。') })
    return () => controller.abort()
  }, [cacheKey, mode])
  return group?.material && records ? <ListeningSession material={group.material} today={false} repeat={{ cacheKey, mode, group }} /> : <ListeningLoadStatus error={error} />
}

/** How a session starts when the catalogue has already asked: a new question group, a new one
    unless this Mac already has one for the episode (then the choice is shown), or listening only. */
type Start = 'new' | 'auto' | 'listen'
/** Where a round goes when it is done: 今天 for the mainline, otherwise the 盲听 catalogue it was started from. */
const homeOf = (today: boolean, material: BlindListening) => today ? '/' : material.textbook ? '/listening' : '/listening?tab=rfi'

function DailyListening({ records, start }: { records: LearnRecords; start?: Start }) {
  const { draft } = useListeningDraft(`daily:${records.directory}`)
  const [pending] = useState(() => draft.slot<BlindListening | undefined>('material', undefined))
  // Choose once on entry. Record reloads during a session must not interrupt it.
  const [review, setReview] = useState(() => pending.get() ? undefined : latestDailyListening(records.listening)?.sessionId)
  // Same destination as the live result's 完成 for a daily practice episode (QA 24: the saved view had none).
  if (review) return <ListeningSavedResult sessionId={review} onAnother={() => setReview(undefined)} doneTo="/listening?tab=rfi" />
  return <ListeningLoader ready today={false} daily={pending} start={start} />
}

function TextbookListeningLoader({ textbook, media, today, start }: { textbook: string; media: string; today: boolean; start?: Start }) {
  const [material, setMaterial] = useState<BlindListening>(), [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const activity = useActivity()
  useEffect(() => {
    const controller = new AbortController()
    listeningApi.material(textbook, media, controller.signal).then((value) => { if (!controller.signal.aborted) { setMaterial(value); setError(undefined) } })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '教材音频读取失败。') })
    return () => controller.abort()
  }, [textbook, media, attempt])
  if (material && activity.ready) return <ListeningSession material={material} today={today} start={start} />
  // The sidebar names this page (盲听) unless it was opened from 今天; the heading then stays for screen readers only.
  return <div className="page3 rd-listen"><h1 className={today ? undefined : 'sr-only'}>盲听</h1>{error ? <p role="alert">{error} <button className="btn3" onClick={() => setAttempt((n) => n + 1)}>重试读取音频</button></p> : <p role="status">正在读取教材音频…</p>}</div>
}

function ListeningLoader({ ready, error, today, source, episode, daily, start }: { ready: boolean; error?: string; today: boolean; source?: string; episode?: string; daily?: ListeningSlot<BlindListening | undefined>; start?: Start }) {
  const activity = useActivity()
  const [resumed] = useState(() => daily?.get())
  const { material: loaded, error: issue, retry } = useListeningMaterial(ready && !resumed, source, '', activity.task?.activityId, episode)
  const material = resumed ?? loaded
  useEffect(() => { if (daily && material) daily.set(material) }, [daily, material])
  if (material && activity.ready) return <ListeningSession key={material.episode.id} material={material} today={today} dailyPractice={Boolean(daily)} start={start}
    onSaved={() => { if (daily?.get() === material) daily.set(undefined) }} />
  return <ListeningLoadStatus error={error ?? issue} today={today} retry={!error ? retry : undefined} />
}

function ListeningLoadStatus({ error, today = false, retry }: { error?: string; today?: boolean; retry?: () => void }) {
  return <div className="page3 session3 rd-listen">
    <h1 className={today ? undefined : 'sr-only'}>盲听</h1>
    {error ? <div role="alert"><p className="error3">{error}</p>
      {retry && <button className="btn3" type="button" onClick={retry}>重新读取节目</button>}
    </div> : <p role="status" className="note3">正在读取盲听节目…</p>}
    <p><Link className="btn3 quiet" to={today ? '/' : '/listening'}>{today ? '回到今天' : '回到盲听'}</Link></p>
  </div>
}

type Stage = 'first' | 'retell' | 'questions' | 'replay' | 'result'

/** The unit's next track after this one that asks questions, as an address that starts it (the question group is asked
    for there only when this Mac already has one). Read when the result is shown; with none, the catalogue is the way on. */
function useNextTrack(material: BlindListening, wanted: boolean) {
  const [next, setNext] = useState<string>()
  const { textbook, media } = material
  useEffect(() => {
    if (!wanted || !textbook || !media) return
    const controller = new AbortController()
    listeningApi.catalogue(controller.signal).then((books) => {
      const tracks = books.find((book) => book.id === textbook)?.units.find((unit) => unit.tracks.some((track) => track.media === media))?.tracks ?? []
      const follow = tracks.slice(tracks.findIndex((track) => track.media === media) + 1).find((track) => track.media && !track.listenOnly)
      if (!controller.signal.aborted && follow?.media) setNext(textbookListeningUrl(textbook, follow.media, { questions: 'auto' }))
    }).catch(() => undefined)
    return () => controller.abort()
  }, [wanted, textbook, media])
  return next
}

function ListeningSession({ material, today, dailyPractice = false, onSaved, repeat, start }: { material: BlindListening; today: boolean; dailyPractice?: boolean; onSaved?: () => void; start?: Start; repeat?: { cacheKey: string; mode: 'redo' | 'new'; group: ListeningQuestions } }) {
  const { records, recordListening, reload } = useRecords()
  const activity = useActivity()
  const navigate = useNavigate()
  const { draft, clear: clearDraft } = useListeningDraft(JSON.stringify([records?.directory, material.source.id, material.episode.id, repeat ? [repeat.cacheKey, repeat.mode] : null]))
  const [sessionId] = useDraftState(draft, 'sessionId', () => `l-${crypto.randomUUID()}`)
  const [effort] = useDraftState(draft, 'effort', records?.settings.reasoningEffort)
  const [stage, setStage] = useDraftState<Stage>(draft, 'stage', 'first')
  const [listenOnly, setListenOnly] = useDraftState(draft, 'listenOnly', Boolean(material.listenOnly) || start === 'listen')
  const [questionAttempt, setQuestionAttempt] = useDraftState(draft, 'questionAttempt', 0)
  const [progress, setProgress] = useDraftState<{ attempt: number; value: ListeningProgress } | undefined>(draft, 'progress', undefined)
  const [prepared, setPrepared] = useDraftState<{ attempt: number; questions?: ListeningQuestion[]; result?: ListeningQuestions; error?: string } | undefined>(draft, 'prepared', repeat?.mode === 'redo' ? { attempt: 0, questions: repeat.group.questions, result: repeat.group } : undefined)
  const questions = prepared?.attempt === questionAttempt ? prepared.questions : undefined
  // Questions are drafted by the service saved in 设置. Codex, chosen before, is no longer offered: nothing is sent to it.
  const retired = useGenerationService() === 'codex'
  const questionError = retired && !questions ? CODEX_RETIRED : prepared?.attempt === questionAttempt ? prepared.error : undefined
  const [questionMode, setQuestionMode] = useDraftState<'new' | 'redo' | undefined>(draft, 'questionMode', repeat?.mode ?? (start === 'new' ? 'new' : undefined))
  const [entry, setEntry] = useState<{ previousKey?: string; estimatedSeconds: number }>()
  const [entryError, setEntryError] = useState(''), [entryBusy, setEntryBusy] = useState(false), [entryAttempt, setEntryAttempt] = useState(0)
  const [started, setStarted] = useDraftState(draft, 'started', false)
  const [answers, setAnswers] = useDraftState<(number | string)[]>(draft, 'answers', [])
  const [replayed, setReplayed] = useDraftState(draft, 'replayed', false)
  const [playCount, setPlayCount] = useDraftState(draft, 'playCount', 0)
  const [budget] = useDraftState(draft, 'budget', () => createPlaybackBudget(material.listenOnly || start === 'listen' ? Infinity : listeningPlayLimit(material.level ?? activity.level), setPlayCount))
  const [elapsed, setElapsed] = useDraftState(draft, 'elapsed', 0)
  const [saving, setSaving] = useDraftState(draft, 'saving', false)
  const [saveError, setSaveError] = useDraftState<string | undefined>(draft, 'saveError', undefined)
  const [retell, setRetell] = useDraftState<ListeningRetell | undefined>(draft, 'retell', undefined)
  const [feedback, setFeedback] = useDraftState<ListeningRetellFeedback | undefined>(draft, 'feedback', undefined)
  const [feedbackPending, setFeedbackPending] = useDraftState(draft, 'feedbackPending', false), [feedbackError, setFeedbackError] = useDraftState<string | undefined>(draft, 'feedbackError', undefined)
  const retellValueRef = useDraftRef<ListeningRetell>(draft, 'retellValue', { mode: 'skipped' })
  const feedbackValueRef = useDraftRef<ListeningRetellFeedback | undefined>(draft, 'feedbackValue', undefined)
  const feedbackRequestRef = useDraftRef<Promise<ListeningRetellFeedback | undefined> | undefined>(draft, 'feedbackRequest', undefined)
  const questionRequestRef = useDraftRef<number | undefined>(draft, 'questionRequest', undefined)
  const feedbackControllerRef = useDraftRef<AbortController | undefined>(draft, 'feedbackController', undefined)
  const [practiceOpen, setPracticeOpen] = useState(false)
  const [located, setLocated] = useState<{ evidence: string; serial: number }>()
  const practiceTrigger = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const firstFinish = useRef<HTMLButtonElement>(null)
  const resultButton = useRef<HTMLButtonElement>(null)
  const startedAtRef = useDraftRef<number | undefined>(draft, 'startedAt', undefined)
  const finishedAtRef = useDraftRef<number | undefined>(draft, 'finishedAt', undefined)
  const pendingSaveRef = useDraftRef(draft, 'pendingSave', false)
  const savedRef = useDraftRef(draft, 'saved', false)
  const savedInputRef = useDraftRef<ListeningInput | undefined>(draft, 'savedInput', undefined)
  const mounted = useRef(false)
  const timed = material.source.id === 'rfi-journal-facile'
  const index = answers.length
  const question = questions?.[index]
  const grades = questions?.map((question, index) => gradeListeningAnswer(question, answers[index])) ?? []
  const correct = grades.filter((grade) => grade.correct).length
  const stepProgress = stage === 'questions' ? `第 ${index + 1} / ${questions?.length ?? '…'} 题` : stage === 'first' ? '第 1 遍' : stage === 'retell' ? '复述' : '第 2 遍'
  // Opened from the sidebar, 盲听 is its selected entry: the toolbar shows only where you are in the round.
  useLearningStep(listenOnly ? { title: '只听', progress: '播放不限次数', skill: '听力' } : stage === 'result' ? undefined
    : today ? { title: '盲听', progress: stepProgress, skill: '听力', combat: stage === 'questions' } : { title: stepProgress, progress: '', skill: '听力', combat: stage === 'questions' })
  const pass = listenOnly ? 'listen' : stage === 'first' || stage === 'retell' || stage === 'questions' ? 'first' : stage === 'result' ? 'result' : 'replay'

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (retired || !questionMode || listenOnly || prepared?.attempt === questionAttempt || questionRequestRef.current === questionAttempt) return
    const controller = new AbortController()
    let sent = false
    // StrictMode's discarded setup is canceled before sending; entering the session starts one request.
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return
      sent = true; questionRequestRef.current = questionAttempt
      setProgress({ attempt: questionAttempt, value: { stage: 'preparing', startedAt: Date.now(), reasoningEffort: effort, estimatedSeconds: entry?.estimatedSeconds } })
      try {
        const result = await listeningApi.questions(material, effort, controller.signal, (value) => {
          if (!controller.signal.aborted) setProgress({ attempt: questionAttempt, value })
        }, true)
        if (!controller.signal.aborted) {
          if (result.listenOnly) { budget.setLimit(Infinity); setListenOnly(true) }
          else if (result.level) budget.setLimit(draft.slot('listenOnly', false).value ? Infinity : listeningPlayLimit(result.level))
          setPrepared({ attempt: questionAttempt, questions: result.questions, result })
        }
      } catch (reason) {
        if (!controller.signal.aborted) setPrepared({ attempt: questionAttempt, error: reason instanceof Error ? reason.message : '题目暂时没有准备好，请重试。' })
      }
    })
    // Keep observing the job in App memory, including failures while another page is open.
    return () => { if (!sent) controller.abort() }
  }, [retired, material, effort, questionAttempt, questionMode, entry?.estimatedSeconds, budget, listenOnly, prepared?.attempt, questionRequestRef, draft, setPrepared, setProgress, setListenOnly])
  useEffect(() => {
    if (questionMode || listenOnly) return
    const controller = new AbortController()
    void listeningApi.questionOptions(material, controller.signal).then((value) => {
      if (controller.signal.aborted) return
      setEntry(value); setEntryError('')
      // Started from the catalogue with nothing to redo: there is no choice left to make.
      if (start === 'auto' && !value.previousKey) setQuestionMode('new')
    }).catch((e: unknown) => { if (!controller.signal.aborted) setEntryError(e instanceof Error ? e.message : '本机题组读取失败。') })
    return () => controller.abort()
  }, [material, questionMode, listenOnly, entryAttempt, start, setQuestionMode])
  useEffect(() => {
    document.getElementById('main-content')?.scrollTo({ top: 0 })
    // The question form owns focus while answering, including after slow preparation.
    if (listenOnly || stage !== 'questions') heading.current?.focus({ preventScroll: true })
  }, [stage, listenOnly, questionMode])
  useEffect(() => {
    if (!started || stage === 'result' || listenOnly) return
    const timer = window.setInterval(() => setElapsed(Math.floor((performance.now() - startedAtRef.current!) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [started, stage, listenOnly, startedAtRef, setElapsed])

  const onStarted = () => {
    if (stage === 'first' && startedAtRef.current === undefined) { startedAtRef.current = performance.now(); setStarted(true) }
    if (stage === 'replay') setReplayed(true)
  }
  const confirm = (answer: number | string) => {
    if (!question) return
    setAnswers([...answers, answer])
    if (index + 1 === questions.length) setStage('replay')
  }
  const requestFeedback = (value: ListeningRetell) => {
    const result = prepared?.result
    if (!result?.cacheKey || result.retellComparison === false || !result.points?.length || !value.text) return
    feedbackControllerRef.current?.abort()
    const controller = new AbortController()
    feedbackControllerRef.current = controller
    setFeedbackPending(true); setFeedbackError(undefined)
    const request = listeningApi.retell(result.cacheKey, value.text, controller.signal).then((response) => {
      if (!controller.signal.aborted) { feedbackValueRef.current = response; setFeedback(response) }
      return response
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setFeedbackError(reason instanceof Error ? reason.message : '复述反馈未完成，请重试。')
      return undefined
    }).finally(() => { if (!controller.signal.aborted) setFeedbackPending(false) })
    feedbackRequestRef.current = request
    return request
  }
  const retellWithFeedback = (): ListeningRetell => feedbackValueRef.current && retellValueRef.current.mode !== 'skipped'
    ? { ...retellValueRef.current, points: feedbackValueRef.current.points, feedbackId: feedbackValueRef.current.id } : retellValueRef.current
  const submitRetell = (value: ListeningRetell) => {
    retellValueRef.current = value; setRetell(value)
    if (value.mode !== 'skipped') void requestFeedback(value)
    setStage('questions')
  }
  const retryFeedback = async () => {
    const value = await requestFeedback(retellValueRef.current)
    if (!value) return
    if (savedRef.current) {
      setSaving(true)
      try { await listeningApi.attachRetell(sessionId, value.id); reload() }
      catch { setFeedbackError('反馈已生成，但还没关联到听力记录。请重试。') }
      finally { setSaving(false) }
    } else if (savedInputRef.current) savedInputRef.current.retell = retellWithFeedback()
  }
  const locate = (evidence: string) => setLocated((current) => ({ evidence, serial: (current?.serial ?? 0) + 1 }))
  const nextTrack = useNextTrack(material, stage === 'result' && !today && !listenOnly)
  // `to`: where to go once the record is saved (the catalogue or 今天 by default, the next track for 下一条音轨); false stays.
  const finish = async (to: string | false = homeOf(today, material)) => {
    if (savedRef.current) { if (to) void navigate(to); return }
    if (!questions || pendingSaveRef.current) return
    pendingSaveRef.current = true
    setSaving(true)
    setSaveError(undefined)
    // Feedback starts at retell submission. Results render immediately; the base record
    // waits for that request to settle so successful feedback is not lost on navigation.
    await feedbackRequestRef.current
    const count = (kind: ListeningQuestion['kind']) => ({ total: questions.filter((q) => q.kind === kind).length,
      correct: questions.filter((q, i) => q.kind === kind && grades[i].correct).length })
    const input = savedInputRef.current ??= {
      clientId: recordId(), kind: 'blind', sourceId: material.source.id, episodeId: material.episode.id, title: material.episode.title,
      ...(dailyPractice ? { dailyPractice: true } : {}),
      correct, total: questions.length, responses: [...answers], gaps: questions.filter((q) => q.kind === 'gap').length,
      gapsCorrect: questions.filter((q, index) => q.kind === 'gap' && grades[index].correct).length,
      seconds: Math.min(86_400, Math.max(0.001, ((finishedAtRef.current ?? performance.now()) - startedAtRef.current!) / 1000)), replayed: budget.count > 1, sessionId, ...activity.context,
      sourceRef: material.sourceRef ?? { kind: 'rfi', id: material.source.id, label: material.source.name },
      unitRef: { kind: 'textbook', id: activity.bookId, unit: activity.unit, label: `L’atelier ${activity.level}` },
      comprehension: count('gist'), discrimination: count('discrimination'), sentenceDictation: count('sentence'), retell: retellWithFeedback(),
      levelSource: material.textbook ? 'unit' : 'programme',
      questionCacheKey: prepared?.result?.cacheKey, questionMode,
      retellComparison: prepared?.result?.retellComparison ?? Boolean(prepared?.result?.points?.length),
      level: prepared?.result?.level ?? material.level ?? activity.level, playCount: budget.count, itemId: material.episode.id, transcriptVersion: prepared?.result?.transcriptVersion,
    }
    try { await recordListening(input); savedRef.current = true; clearDraft(); onSaved?.(); if (mounted.current && to) void navigate(to) }
    catch (reason) { setSaveError(reason instanceof Error ? reason.message : '听力记录没有保存上，请重试。') }
    finally { pendingSaveRef.current = false; setSaving(false) }
  }
  const showResult = () => {
    budget.submit()
    finishedAtRef.current = performance.now()
    setElapsed(Math.floor((finishedAtRef.current - startedAtRef.current!) / 1000))
    setStage('result')
    void finish(false)
  }

  const preparation = <>
      {stage !== 'retell' && questions && (prepared?.result?.retellComparison === false || !prepared?.result?.points?.length) && <p className="note3">这组没有核对过的复述要点，复述只保存，不对照。</p>}
      {!questions && !questionError && <ListeningPreparation key={questionAttempt} effort={effort}
        progress={progress?.attempt === questionAttempt ? progress.value : undefined}
        onListenOnly={() => { budget.setLimit(Infinity); setListenOnly(true) }} />}
      {questionError && <div role="alert">{retired && !questions ? <CodexRetired then="可以出题" /> : <p className="error3">{questionError}</p>}<div className="row3">{!(retired && !questions) && <button type="button" className="btn3" onClick={() => { setQuestionMode('new'); setQuestionAttempt((value) => value + 1) }}>重试出题</button>}<button type="button" className="btn3 quiet" onClick={() => { budget.setLimit(Infinity); setListenOnly(true) }}>先只听</button></div></div>}
  </>

  if (!questionMode && !listenOnly) return <div className="page3 session3 listening3 page5-fixed rd-listen rd-listen-entry">
    <PageHead title="盲听" hideTitle={!today} headingRef={heading} subtitle={material.source.name} />
    <Panel tone="rose" className="page5-stack" data-primary>
      <h2>选择题组</h2>
      {material.lastResult && <p>上次 {material.lastResult.correct}/{material.lastResult.total}</p>}
      {!entry && !entryError && <p role="status">正在读取本机题组…</p>}
      {entryError && <p role="alert">{entryError} <button className="btn3" onClick={() => setEntryAttempt((n) => n + 1)}>重新读取</button></p>}
      {entry && <>
        {!entry.previousKey && <p className="note3">没有可重做的本机题组，会重新出题。</p>}
        <div className="row3">
          {entry.previousKey && <button type="button" className="btn3 primary" disabled={entryBusy} onClick={() => {
            setEntryBusy(true); setEntryError('')
            void listeningApi.cachedQuestions(entry.previousKey!).then((result) => {
              setPrepared({ attempt: questionAttempt, questions: result.questions, result }); setQuestionMode('redo')
              if (result.level) budget.setLimit(listeningPlayLimit(result.level))
            }).catch((e: unknown) => { setEntryError(e instanceof Error ? e.message : '旧题组读取失败。'); setEntry(undefined); setEntryAttempt((n) => n + 1) })
              .finally(() => setEntryBusy(false))
          }}>重做上次的题</button>}
          <button type="button" className={`btn3${entry.previousKey ? '' : ' primary'}`} disabled={entryBusy} onClick={() => setQuestionMode('new')}>出一组新题</button>
        </div>
        <p className="note3">新题预计约 {Math.max(1, Math.round((entry.estimatedSeconds ?? listeningPreparationSeconds(effort)) / 60))} 分钟。</p>
      </>}
      <button type="button" className="btn3 quiet" onClick={() => { budget.setLimit(Infinity); setListenOnly(true) }}>先只听</button>
    </Panel>
  </div>

  const steps = ['第 1 遍', '复述', '答题', '重听', '原文复盘'], stepAt = ['first', 'retell', 'questions', 'replay', 'result'].indexOf(stage)
  // The mode beside the step title; « 只听 » and « 盲听 » would repeat the title or the selected sidebar entry.
  const modeLabel = listenOnly ? undefined : timed ? '全真计时' : today ? '盲听' : undefined
  return <div className={`page3 session3 listening3 page5-fixed rd-listen rd-listen-${listenOnly ? 'listen' : stage}`}>
    {!listenOnly && <ToolbarLead><ol className="v8-steps" aria-label="盲听步骤">{steps.map((name, at) => <li key={name} aria-current={at === stepAt ? 'step' : undefined} data-done={at < stepAt || undefined}>
      <i aria-hidden="true">{at + 1}</i>{name}</li>)}</ol></ToolbarLead>}
    <PageHead title={listenOnly ? '只听音频' : stage === 'first' ? '第一遍' : stage === 'retell' ? '复述' : stage === 'questions' ? '答题' : stage === 'replay' ? material.textbook ? '重听与交卷' : '第二遍' : '结果与原文'} headingRef={heading}
      info={<>{stage === 'questions' && questions && <span role="status">{listeningCategoryProgress(questions, index)}{modeLabel ? ' · ' : ''}</span>}{modeLabel}{!listenOnly && timed && started && <> · 已用时 {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</>}</>} />
    <div className="page5-columns listening5-columns">
      <section className={`page5-stack${practiceOpen ? ' listening5-materials' : ''}`}><ScrollArea className="page5-scroll" label="播放状态与提示">
        <h2 lang="fr">{material.source.name}</h2>
        {!listenOnly && <p className="note3">{material.textbook ? '按单元等级' : '按节目等级'} {prepared?.result?.level ?? material.level ?? '…'} 出题</p>}
        {(material.accuracy === 'asr' || prepared?.result?.transcript?.accuracy === 'asr') && <p className="note3">机器转写 · 只出大意题</p>}
    <p className="note3" data-testid="listening-play-count">已播放 {playCount} 遍 · {listenOnly ? '播放不限次数' : stage === 'result' ? '交卷后可无限重听' : Number.isFinite(budget.limit) ? `交卷前最多 ${budget.limit} 遍` : '播放不限次数'}</p>
    <ListeningPlayer src={material.episode.audioUrl} pass={pass} active onStarted={onStarted}
      sourceRef={material.sourceRef} sessionId={sessionId} budget={budget}
      onEnded={() => { if (stage === 'first') firstFinish.current?.focus(); else if (stage === 'replay') resultButton.current?.focus() }} />

    {!listenOnly && <>    <div hidden={stage !== 'first' && stage !== 'replay'}>
      <div className="row3 next3">
        {stage === 'first'
          ? <button ref={firstFinish} type="button" className="btn3 primary" disabled={!started} onClick={() => setStage('retell')}>听完了，开始复述</button>
          : <button ref={resultButton} type="button" className="btn3 primary" onClick={showResult}>{material.textbook ? '交卷，查看结果与原文' : replayed ? '查看结果与原文' : '跳过，查看结果'}</button>}
      </div>
    </div></>}
    {!listenOnly && !material.textbook && stage === 'result' && !practiceOpen && <p><button ref={practiceTrigger} type="button" className="btn3" onClick={() => setPracticeOpen(true)}>对原文出题</button></p>}
    </ScrollArea>
    {!listenOnly && !material.textbook && stage === 'result' && practiceOpen && <MaterialPractice input={{ kind: 'rfi', pageUrl: material.episode.pageUrl }}
      onClose={() => { setPracticeOpen(false); requestAnimationFrame(() => practiceTrigger.current?.focus()) }}
      onLocate={(_position, evidence) => setLocated((current) => ({ evidence, serial: (current?.serial ?? 0) + 1 }))} />}
    </section>
    <Panel tone="rose" className="page5-stack" data-primary>{stage === 'retell' && !listenOnly ? <ListeningRetellForm draft={draft} comparison={!questions || prepared?.result?.retellComparison !== false && Boolean(prepared?.result?.points?.length)} ready={Boolean(questions)} machine={prepared?.result?.transcript?.accuracy === 'asr'}
      preparation={preparation} preparingSince={progress?.attempt === questionAttempt ? progress.value.startedAt : undefined} preparationError={questionError}
      onSubmit={submitRetell} onSkip={() => submitRetell({ mode: 'skipped' })} /> : <><ScrollArea className="page5-scroll" label="听力作答与结果">
    {listenOnly ? <>
      <p>{material.listenOnly || prepared?.result?.listenOnly ? '这段音频太短，不出题。' : '这次先只听，不答题。'}{material.textbook && '听到 80% 会自动记为已听。'}</p>
      <p><Link className="btn3" to={homeOf(today, material)}>{today ? '回到今天' : '回到盲听目录'}</Link></p>
    </> : <>


    {(stage === 'first' || stage === 'questions') && preparation}
    {stage === 'questions' && question && <ListeningQuestionForm key={index} question={question} number={index + 1} total={questions.length} onConfirm={confirm} />}

    {stage === 'result' && questions && <>
      <p className="fluency3-score" role="status">{questions.length} 题，答对 {correct} 题。</p>
      <p role="status" aria-label="各类答题结果">{listeningCategoryResults(questions, answers)}</p>
      {prepared?.result?.warnings?.map((warning, i) => <p key={i} className="note3">{warning}</p>)}
      <ListeningRetellResult retell={retell} feedback={feedback} points={prepared?.result?.points ?? []} pending={feedbackPending} error={feedbackError}
        retryDisabled={saving || feedbackPending} onRetry={() => void retryFeedback()} onLocate={locate} />
      <p lang="fr" className="listening3-programme">{material.episode.title}</p>
      <ListeningAnswers questions={questions} answers={answers} onLocate={locate} />
      {prepared?.result?.transcript ? <section className="listening3-transcript"><h2>{prepared.result.transcript.accuracy === 'asr' ? '机器转写 · 仅供大意题参考' : material.textbook ? '教材原文' : '官方文稿'}</h2>
        <TranscriptReading source={material.sourceRef ?? { kind: 'rfi', id: material.source.id, label: material.source.name }} text={prepared.result.transcript.text} label={material.textbook ? '听力原文' : undefined}
          blindEvidence={questions.map((q) => q.evidence)} located={located}
          dictations={questions.flatMap((q, i) => q.kind === 'sentence' ? [{ evidence: q.evidence, words: gradeListeningSentence(q.answer, String(answers[i] ?? '')).words }] : [])} />
      </section> : <OfficialTranscript material={material} questions={questions} located={located} />}

    </>}
    </>}
    </ScrollArea>{stage === 'result' && questions && <div className="page5-footer">      {saveError && <p className="error3" role="alert">{saveError}</p>}
      {/* From the catalogue the round goes on to the unit's next track by default, and the catalogue is the second choice; 今天's round returns there. */}
      {nextTrack && !saveError && <button type="button" className="btn3 next3" disabled={saving || feedbackPending} onClick={() => void finish()}>完成，回盲听目录</button>}
      <button type="button" className="btn3 primary next3" disabled={saving || feedbackPending} onClick={() => void finish(saveError ? undefined : nextTrack)}>{saving ? '正在保存…' : saveError ? '重试保存听力记录' : today ? '完成，回到今天' : nextTrack ? '下一条音轨' : '完成，回盲听目录'}</button></div>}</>}</Panel></div>
  </div>
}

function OfficialTranscript({ material, questions, located }: { material: BlindListening; questions: ListeningQuestion[]; located?: { evidence: string; serial: number } }) {
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ attempt: number; text?: string; error?: string }>()
  const current = loaded?.attempt === attempt ? loaded : undefined
  useEffect(() => {
    const controller = new AbortController()
    listeningApi.transcript(material.episode.pageUrl, controller.signal)
      .then(({ transcript }) => { if (!controller.signal.aborted) setLoaded({ attempt, text: transcript }) })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ attempt, error: 'RFI 的文稿暂时取不到，请重试读取原文。' }) })
    return () => controller.abort()
  }, [material.episode.pageUrl, attempt])
  return <section className="listening3-transcript" aria-labelledby="listening-transcript-title">
    <h2 id="listening-transcript-title">官方文稿</h2>
    {!current && <p role="status">正在读取官方文稿…</p>}
    {current?.error && <div role="alert"><p className="error3">{current.error}</p><button type="button" className="btn3" onClick={() => setAttempt((value) => value + 1)}>重试读取原文</button></div>}
    {current?.text && <TranscriptReading source={material.sourceRef ?? { kind: 'rfi', id: material.source.id, label: material.source.name }} text={current.text} blindEvidence={questions.map((question) => question.evidence)} located={located} />}
    <p className="note3"><a href={material.episode.pageUrl} target="_blank" rel="noreferrer">RFI 官方节目页</a></p>
  </section>
}
