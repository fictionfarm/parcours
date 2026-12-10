import { itemExcluded } from '@/learn/pruning.mjs'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { activeRecallClock, chunkFinished, chunkInitials, chunkLimitMs, clozeExample, exampleParts, gradeChunk, type ChunkScope } from '@/learn/chunks.mjs'
import type { CoreTask } from '@/learn/coreSession.mjs'
import { useRecords } from '../learn/recordsContext'
import { recordId } from '../learn/outbox'
import { chunkRecords, chunkRoundCounts, chunkCountLabel, median, planChunks } from '../learn/chunks'
import { localDate } from '../learn/schedule'
import { ACCENTS } from '../learn/accents'
import type { Chunk, ChunkRecord, LearnRecords, LearningContext } from '../learn/types'
import { PageHead } from '../ui/PageHead'
import { Workspace } from '../ui/Workspace'
import { useLearningStep } from '../shell/stepContext'
import './drills7.css'
import './drill8.css'

type Verdict = '想起来了' | '慢了' | '没想起'
const verdict = (record: ChunkRecord): Verdict => record.right ? record.inTime ? '想起来了' : '慢了' : '没想起'

export function ChunkRecall({ records, chunks, scope, task, context = {}, dueOnly = false, fromToday = false, onAgain }: {
  records: LearnRecords; chunks: Chunk[]; scope: ChunkScope; task?: CoreTask; context?: LearningContext; dueOnly?: boolean; fromToday?: boolean; onAgain?: () => void
}) {
  const { recordFluency } = useRecords()
  const [sessionId] = useState(() => task?.activityId ?? `chunks-${crypto.randomUUID()}`)
  const [plan] = useState(() => {
    if (!task?.chunkIds?.length) return planChunks({ chunks, records: records.fluency, scope: { ...scope, decisions: records.pruning }, today: localDate(new Date()), dueOnly })
    const ids = task.chunkIds.filter((id) => !itemExcluded(records.pruning, id))
    const items = ids.flatMap((id) => chunks.find((chunk) => chunk.id === id) ?? [])
    return { items, reason: items.length !== ids.length ? '这轮的部分语块暂时不可用，请恢复本机语块文件后继续。' : undefined }
  })
  const [counts] = useState(() => chunkRoundCounts(plan.items, records.fluency, localDate(new Date()), task?.activityId))
  const countLabel = chunkCountLabel(counts)
  const [outcomes, setOutcomes] = useState(() => chunkRecords(records.fluency).filter((r) => r.sessionId === sessionId && r.activityId === task?.activityId))
  const [index, setIndex] = useState(() => plan.items.findIndex((chunk) => !chunkFinished(outcomes, chunk.id)))
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ record: ChunkRecord; message: string }>()
  const [retryMessage, setRetryMessage] = useState('')
  const [ms, setMs] = useState(0)
  const clock = useRef<ReturnType<typeof activeRecallClock> | null>(null)
  const input = useRef<HTMLInputElement>(null), nextButton = useRef<HTMLButtonElement>(null), back = useRef<HTMLAnchorElement>(null), again = useRef<HTMLButtonElement>(null)
  const saving = useRef(false)
  const chunk = plan.items[index]
  const first = outcomes.find((r) => r.chunkId === chunk?.id && !r.retry)
  const result = first ? verdict(first) : undefined
  const retry = Boolean(first && result !== '想起来了')
  const summary = plan.items.length > 0 && index === -1 && !plan.reason
  const blocked = busy || Boolean(failure)
  const toToday = Boolean(task || context.sourceRef) || fromToday
  // Free practice goes on by default while there is something left to recall; leaving is then the second choice.
  const more = Boolean(onAgain && summary && !toToday) && planChunks({ chunks, records: records.fluency, scope: { ...scope, decisions: records.pruning }, today: localDate(new Date()), dueOnly }).items.length > 0
  useLearningStep(chunk && !plan.reason ? { title: '语块回想', progress: `${index + 1} / ${plan.items.length} 个`, ratio: outcomes.filter((r) => !r.retry && plan.items.some((item) => item.id === r.chunkId)).length / plan.items.length, skill: '语块' } : undefined)

  useEffect(() => {
    clock.current = activeRecallClock(() => performance.now(), document.hidden)
    const visibility = () => clock.current?.visibility(document.hidden)
    document.addEventListener('visibilitychange', visibility)
    const timer = window.setInterval(() => setMs(clock.current?.elapsed() ?? 0), 100)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', visibility) }
  }, [index, retry])
  useEffect(() => {
    if (blocked) return
    if (summary || !chunk || plan.reason) (again.current ?? back.current)?.focus()
    else if (result === '想起来了') nextButton.current?.focus()
    else input.current?.focus()
  }, [index, result, blocked, summary, chunk, plan.reason, more])

  const next = (saved = outcomes) => {
    setIndex(plan.items.findIndex((item) => !chunkFinished(saved, item.id)))
    setAnswer(''); setRetryMessage(''); setMs(0)
  }
  const save = async (record: ChunkRecord) => {
    if (saving.current) return
    saving.current = true; setBusy(true); setFailure(undefined)
    try {
      await recordFluency(record)
      const saved = [...outcomes, record]
      setOutcomes(saved); setAnswer('')
      if (record.retry && record.right) next(saved)
      else if (record.retry) {
        setRetryMessage(gradeChunk(chunk.fr, record.answer, chunk.exampleFr).nearMiss ? '变音符号不对，请再打一遍。' : '还不对，请对照答案再打一遍。')
      }
    } catch (reason) {
      setFailure({ record, message: reason instanceof Error ? reason.message : '记录没有保存上。' })
    } finally { saving.current = false; setBusy(false) }
  }
  const submit = () => {
    if (!chunk || blocked || saving.current || result === '想起来了') return
    if (!answer.trim()) { setRetryMessage('先写出答案'); input.current?.focus(); return }
    const elapsed = clock.current?.elapsed() ?? 0, limitMs = chunkLimitMs(chunk.fr)
    void save({ clientId: recordId(), kind: 'chunk', chunkId: chunk.id, source: chunk.source, answer: answer.trim(), right: gradeChunk(chunk.fr, answer, chunk.exampleFr).correct,
      inTime: elapsed <= limitMs, ms: elapsed, limitMs, retry, at: new Date().toISOString(), sessionId, ...context })
  }
  const insert = (character: string) => {
    const field = input.current
    if (!field) return
    const start = field.selectionStart ?? answer.length, end = field.selectionEnd ?? answer.length
    setAnswer(`${answer.slice(0, start)}${character}${answer.slice(end)}`)
    field.focus()
    requestAnimationFrame(() => field.setSelectionRange(start + character.length, start + character.length))
  }
  const backLink = <Link ref={more ? undefined : back} className={`btn3${more ? '' : ' primary'}`} to={toToday ? '/' : '/practice/fluency'}>{toToday ? '回到今天' : '回到练习'}</Link>
  const firsts = outcomes.filter((r) => !r.retry && plan.items.some((item) => item.id === r.chunkId))
  const middle = median(firsts.map((r) => r.ms))
  const example = chunk && clozeExample(chunk)
  // With a sentence frame, feedback marks the part to type inside the full sentence (the whole sentence is accepted too).
  const parts = example ? exampleParts(chunk) : undefined
  const running = Boolean(chunk && !plan.reason), limit = chunk ? chunkLimitMs(chunk.fr) : 0
  return <div className="page3 session3 fluency3 page5-fixed rd-drill v8-page v8-drill">
    <PageHead title={summary ? '语块回想小结' : '语块回想'} hideTitle={running} />
    {failure && <div className="error3" role="alert">记录没有保存上：{failure.message} <button type="button" className="btn3" disabled={busy} onClick={() => void save(failure.record)}>重试保存</button></div>}
    {plan.reason || !plan.items.length ? <section className="page5-stack"><p>{plan.reason ?? '暂时没有可练的语块。'}</p><p>{backLink}</p></section>
      : summary ? <section className="summary3 page5-stack"><div className="page5-scroll" tabIndex={0} aria-label="语块回想小结内容">
        <p className="fluency3-score">{(['想起来了', '慢了', '没想起'] as Verdict[]).map((name) => `${name} ${firsts.filter((r) => verdict(r) === name).length} 个`).join(' · ')}</p>
        <p>中位用时 {middle === undefined ? '暂无记录' : `${(middle / 1000).toFixed(1)} 秒`}</p>
        {firsts.some((r) => verdict(r) !== '想起来了') && <><h2>再熟悉一下</h2><ul className="missed3">{firsts.filter((r) => verdict(r) !== '想起来了').map((r) => {
          const item = plan.items.find((c) => c.id === r.chunkId)!
          return <li key={r.chunkId}><p className="zh">{verdict(r)} · {item.zh}</p><p className="fr" lang="fr">{item.fr}</p></li>
        })}</ul></>}
      </div><p className="row3 page5-footer">{backLink}{more && <button ref={again} type="button" className="btn3 primary" onClick={onAgain}>再来一轮</button>}</p></section>
        : <Workspace fitAside label="语块回想" asideLabel="提示与反馈" aside={<><h2>回忆节奏<span className="v8-tag">限时 {(limit / 1000).toFixed(1)} 秒</span></h2>
          <p className="v8-clock" role="timer" aria-label="本张用时">{((first ? first.ms : ms) / 1000).toFixed(1)}<small> 秒</small></p>
          <div className="v8-limit" data-over={(first ? first.ms : ms) > limit || undefined} aria-hidden="true"><span style={{ width: `${Math.min(100, (first ? first.ms : ms) / Math.max(1, limit) * 100)}%` }} /></div>
          <p className="v8-rail-note">第 {index + 1} / {plan.items.length} 个 · {countLabel}</p>
          <div aria-live="polite" aria-atomic="true">
          {first ? <div className={`feedback3 ${result === '想起来了' ? 'is-right' : 'is-wrong'}`}>
            <p className="verdict">{result}</p><p>{(first.ms / 1000).toFixed(1)} 秒</p>
            {retry && <><p>{gradeChunk(chunk.fr, first.answer, chunk.exampleFr).nearMiss === 'accents' ? '变音符号不对。' : result === '慢了' ? '答案对了，再练到更快想起。' : '对照答案，再打一遍。'}</p>
              {parts ? <><p className="fr" lang="fr">{parts.before}<mark className="key">{parts.chunk}</mark>{parts.after}</p>
                <p className="note3">要打的是标出的部分，整句也算对。</p></>
                : <><p className="key" lang="fr">{chunk.fr}</p>{chunk.exampleFr && <p className="fr" lang="fr">{chunk.exampleFr}</p>}</>}</>}
          </div> : null}
          {retryMessage && <p id="chunk-retry-feedback">{retryMessage}</p>}
        </div></>} footer={<>
          {result === '想起来了' ? <button ref={nextButton} type="button" className="btn3 primary" disabled={blocked} onClick={() => next()}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              if (!event.repeat && !event.nativeEvent.isComposing && !blocked) next()
            }}>{index + 1 === plan.items.length ? '看小结' : '下一张'}</button>
            : <button type="submit" form="chunk-form" className="btn3 primary" disabled={blocked}>{busy ? '正在保存…' : retry ? '检查重打' : '检查'}</button>}
        </>}>
          <form id="chunk-form" className="form3" onSubmit={(event) => { event.preventDefault(); submit() }}>
            <p className="v8-kicker"><span className="v8-tag" data-tone="oat">语块回想</span><span aria-label="语块出处">{chunk.source.kind === 'textbook' ? `L'atelier ${chunk.source.bookId.replace('latelier-', '').toUpperCase()} · 第 ${chunk.source.unit} 单元` : 'Benjour · 衔接语块'}</span></p>
            <p className="what">{chunk.zh}</p>
            <p className="fr" lang="fr" role="note" aria-label="首字母提示">{chunkInitials(chunk.fr)}</p>
            {example && <p className="fr" lang="fr">{example}</p>}
            <label className="ask" htmlFor="chunk-answer">{retry ? '再打一遍法语语块' : '写出法语语块'}</label>
            <input id="chunk-answer" ref={input} lang="fr" value={answer} maxLength={300} disabled={blocked || result === '想起来了'}
              autoComplete="off" spellCheck={false} aria-describedby={retryMessage ? 'chunk-retry-feedback' : undefined} aria-invalid={retryMessage ? true : undefined}
              onChange={(event) => { setAnswer(event.target.value); setRetryMessage('') }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                if (!event.repeat && !event.nativeEvent.isComposing) submit()
              }} />
            {result !== '想起来了' && <div className="accents3" role="group" aria-label="插入法语字母">{ACCENTS.map((character) => <button key={character} type="button" disabled={blocked}
              onMouseDown={(event) => event.preventDefault()} onClick={() => insert(character)}>{character}</button>)}</div>}
          </form>
        </Workspace>}
  </div>
}
