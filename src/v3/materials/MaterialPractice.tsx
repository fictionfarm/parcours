import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRecords } from '../learn/recordsContext'
import { generationServiceName, useGenerationService } from '../learn/generationService'
import { CodexRetired } from '../ai/CodexRetired'
import { requestMaterialQuestions } from './questionsStream'
import { UPLOADED_BOOK_ID } from '../learn/uploadedBooks'
import { MaterialPromptsPanel } from './MaterialPrompts'
import type { MaterialAttempt, MaterialInput, MaterialPosition, MaterialQuestion, MaterialQuestions, MaterialStage } from './types'
import './materials.css'

const stages: Record<MaterialStage, string> = { preparing: '准备原文', drafting: '出题', checking: '核对', filtering: '盲猜过滤', saving: '保存题组' }
const labels = { comprehension: '理解', vocabulary: '上下文词义', rewrite: '结构改写' }
const focusLost = () => !document.activeElement || document.activeElement === document.body || document.activeElement.matches(':disabled')
/** Focus without scrolling the page, then bring the control into view inside the practice area. */
const reveal = (element: HTMLElement | null) => { element?.focus({ preventScroll: true }); element?.scrollIntoView?.({ block: 'nearest' }) }

export function MaterialPractice({ input, onClose, onLocate }: {
  input: MaterialInput; onClose: () => void; onLocate: (position: MaterialPosition, evidence: string) => void
}) {
  const [mode, setMode] = useState<'questions' | 'prompts'>('questions')
  const [promptsOpened, setPromptsOpened] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  // Textbook pages (bundled or imported) only get reading questions: the unit's own writing and
  // speaking prompts cover them, and the service refuses them (server/materialPrompts.mjs).
  const prompts = input.kind !== 'textbook'
  return <section className="material5-practice" aria-label="出题练习">
    <header className="material5-head"><h2 ref={heading} tabIndex={-1}>出题练习</h2><button type="button" className="btn3 quiet" onClick={onClose}>收起练习</button></header>
    {prompts && <div className="material5-tabs" role="group" aria-label="材料题目种类">
      <button type="button" aria-pressed={mode === 'questions'} onClick={() => setMode('questions')}>练习题</button>
      <button type="button" aria-pressed={mode === 'prompts'} onClick={() => { setPromptsOpened(true); setMode('prompts') }}>写作和口语题</button>
    </div>}
    <div className="material5-content" hidden={prompts && mode !== 'questions'}><MaterialExercises input={input} onLocate={onLocate} /></div>
    {prompts && promptsOpened && <div className="material5-content" hidden={mode !== 'prompts'}><MaterialPromptsPanel input={input} onLocate={onLocate} /></div>}
  </section>
}

export function MaterialExercises({ input, onLocate, requestQuestions = requestMaterialQuestions, onRoundComplete, taskMode = false, failureAction }: {
  input: MaterialInput; onLocate: (position: MaterialPosition, evidence: string) => void
  requestQuestions?: typeof requestMaterialQuestions; onRoundComplete?: (attempts: MaterialAttempt[]) => Promise<string>; taskMode?: boolean; failureAction?: ReactNode
}) {
  const service = useGenerationService(), drafter = generationServiceName(service), retired = service === 'codex'
  const [result, setResult] = useState<MaterialQuestions>()
  const [checkingCache, setCheckingCache] = useState(true)
  const [stage, setStage] = useState<MaterialStage>()
  const [error, setError] = useState<string>()
  const [cancelled, setCancelled] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const start = useRef<HTMLButtonElement>(null)
  const stableInput = JSON.stringify(input)
  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    void requestQuestions(JSON.parse(stableInput) as MaterialInput, true, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setResult(value) })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '缓存读取失败。') })
      .finally(() => { if (!controller.signal.aborted) { setCheckingCache(false); request.current = undefined } })
    return () => { controller.abort(); request.current?.abort() }
  }, [stableInput, requestQuestions])

  const generate = async (refresh = false) => {
    if (retired || (request.current && !request.current.signal.aborted)) return
    const controller = new AbortController()
    request.current = controller
    setError(undefined); setCancelled(false); setStage('preparing')
    try {
      const value = await requestQuestions({ ...input, refresh }, false, controller.signal, (progress) => setStage(progress.stage))
      if (!controller.signal.aborted) setResult(value)
    } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '出题失败，请重试。') }
    finally { if (!controller.signal.aborted) { setStage(undefined); request.current = undefined } }
  }
  const cancel = () => {
    request.current?.abort(); request.current = undefined
    setStage(undefined); setCheckingCache(false); setCancelled(true)
    start.current?.focus()
  }
  const ready = result?.status === 'ready' && result.questions?.length
  const range = result?.material.range
  // A textbook imported into 书库 is counted in PDF pages, not the printed folios of a bundled one.
  const imported = input.kind === 'textbook' && UPLOADED_BOOK_ID.test(input.id)
  const pages = (from: number, to: number) => `${imported ? 'PDF ' : ''}第 ${from === to ? from : `${from}–${to}`} 页`
  return <div className="material5-scroll" tabIndex={0} aria-label="材料练习内容">
      <p className="note3">{range ? range.unit === 'page' ? pages(range.from, range.to) : range.unit === 'paragraph' ? `第 ${range.from}–${range.to} 段` : `${input.kind === 'rfi' ? '文稿' : '文章'}第 1–${range.to} 字符` : input.range ? `第 ${input.range.from}–${input.range.to} 段` : input.kind === 'textbook' ? imported ? pages(input.pages[0], input.pages.at(-1)!) : `第 ${input.pages.join('、')} 页` : input.kind === 'rfi' ? '本期官方文稿' : '当前文章'}{result?.material.truncated ? ' · 长文节选，仅使用上述范围' : ''}</p>
      {ready ? <p className="note3">AI 出题 · 已核对原文依据</p> : !retired && <p className="note3">点击开始后，本节或本篇文字会发给 {drafter} 出题{service === 'deepseek' ? '、核对' : '并核对'}。</p>}
      {retired && <CodexRetired then={ready ? '可以换一组' : '可以出题'} />}
      {result?.accuracy === 'ocr' && <p className="note3">{input.kind === 'textbook' && !imported ? '课本识别文字 · 依据行置信度均达到 0.9 的题自动判分，其余自评' : '识别文字，待核对 · 不自动判分'}</p>}
      {taskMode && ready && result.questions!.filter((q) => q.grading === 'auto').length < 3 && <p role="status">自动判分题不足 3 道，请换一份材料。</p>}
      <p role="status">{checkingCache ? '正在读取本机题组…' : stage ? `${stages[stage]}…` : cancelled ? '已取消，可以继续阅读或重新出题。' : result?.cached ? '已读取本机缓存。' : ''}</p>
      {(checkingCache || stage) && <button type="button" className="btn3" onClick={cancel}>取消出题</button>}
      {stage && <ol className="material5-stages" aria-label="出题进度">{Object.entries(stages).map(([key, label]) => <li key={key} aria-current={stage === key ? 'step' : undefined}>{label}</li>)}</ol>}
      {error && <div className="error3" role="alert">{error}{failureAction}</div>}
      {!stage && result?.status === 'insufficient' && <div role="status">{result.message}{failureAction}</div>}
      {!checkingCache && !stage && <>
        {ready ? <MaterialRound key={result.groupId} result={result} onLocate={onLocate} onRoundComplete={onRoundComplete} />
          : !retired && <button ref={start} type="button" className="btn3 primary" onClick={() => void generate()}>{error || result?.status === 'insufficient' ? '重试出题' : '开始出题'}</button>}
        {ready && !retired && <button type="button" className="btn3 quiet" onClick={() => void generate(true)}>换一组</button>}
        {result?.counts && <details className="material5-counts"><summary>查看题目筛选数量</summary><p className="note3">候选 {result.counts.received} · 格式淘汰 {result.counts.formatRejected} · 依据淘汰 {result.counts.evidenceRejected} · 非正文淘汰 {result.counts.contentRejected} · 词语、结构或重复淘汰 {result.counts.anchorRejected} · 答案不一致 {result.counts.answerRejected} · 盲猜答对 {result.counts.blindRejected} · 组内不足撤回 {result.counts.minimumRejected} · 超出目标 {result.counts.surplus} · 保留 {result.counts.retained}</p></details>}
      </>}
    </div>
}

function MaterialRound({ result, onLocate, onRoundComplete }: { result: MaterialQuestions; onLocate: (position: MaterialPosition, evidence: string) => void; onRoundComplete?: (attempts: MaterialAttempt[]) => Promise<string> }) {
  const [sessionId, setSessionId] = useState(() => `mq-${crypto.randomUUID()}`)
  const [index, setIndex] = useState(0)
  const [saved, setSaved] = useState<MaterialAttempt[]>([])
  const [message, setMessage] = useState(''), [error, setError] = useState(''), [saving, setSaving] = useState(false)
  const summary = useRef<HTMLHeadingElement>(null)
  const questions = result.questions ?? []
  useEffect(() => { if (index === questions.length && focusLost()) summary.current?.focus() }, [index, questions.length])
  const complete = async (attempts: MaterialAttempt[]) => {
    if (!onRoundComplete) return
    setSaving(true); setError('')
    try { setMessage(await onRoundComplete(attempts)) } catch (e) { setError(e instanceof Error ? e.message : '任务进度未保存，请重试。') } finally { setSaving(false) }
  }
  if (index === questions.length) return <div><h3 ref={summary} tabIndex={-1}>本组小结</h3>
    <p>自动判分 {saved.filter((entry) => entry.grading === 'auto' && entry.correct).length} / {saved.filter((entry) => entry.grading === 'auto').length} 题答对。</p>
    <p>自评掌握 {saved.filter((entry) => entry.selfAssessment === 'understood').length} 题，需再练 {saved.filter((entry) => entry.selfAssessment === 'again').length} 题。</p>
    <p role="status">{saved.length} 条材料练习记录已保存。{saving ? '正在保存任务进度…' : message}</p>
    {error && <p role="alert">{error} <button className="btn3" onClick={() => void complete(saved)}>重试保存任务进度</button></p>}
    {onRoundComplete && <button className="btn3" disabled={saving} onClick={() => { setSessionId(`mq-${crypto.randomUUID()}`); setSaved([]); setMessage(''); setError(''); setIndex(0) }}>重新作答</button>}
  </div>
  return <MaterialTurn key={questions[index].id} question={questions[index]} index={index} total={questions.length} groupId={result.groupId!} sessionId={sessionId}
    onLocate={onLocate} onNext={(record) => { const next = [...saved, record]; setSaved(next); setIndex(index + 1); if (next.length === questions.length) void complete(next) }} />
}

function MaterialTurn({ question, index, total, groupId, sessionId, onLocate, onNext }: {
  question: MaterialQuestion; index: number; total: number; groupId: string; sessionId: string
  onLocate: (position: MaterialPosition, evidence: string) => void; onNext: (saved: MaterialAttempt) => void
}) {
  const { recordMaterialAttempt } = useRecords()
  const [answer, setAnswer] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [saved, setSaved] = useState<MaterialAttempt>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const pending = useRef(false)
  const next = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const self = useRef<HTMLButtonElement>(null)
  const retry = useRef<HTMLButtonElement>(null)
  const assessment = useRef<'understood' | 'again' | undefined>(undefined)
  const locked = revealed || saving || Boolean(saved) || Boolean(error)
  useEffect(() => { if (focusLost()) reveal(title.current) }, [index])
  useEffect(() => {
    if (!focusLost()) return
    if (saved) reveal(next.current)
    else if (error) reveal(retry.current)
    else if (revealed) reveal(self.current)
  }, [saved, error, revealed])
  const save = async (selfAssessment?: 'understood' | 'again') => {
    if (pending.current || saved) return
    assessment.current = selfAssessment
    pending.current = true; setSaving(true); setError(undefined)
    try {
      const record = await recordMaterialAttempt({ groupId, questionId: question.id, sessionId, answer, ...(selfAssessment ? { selfAssessment } : {}) })
      setSaved(record); setRevealed(true)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '作答记录没有保存，请重试。') }
    finally { pending.current = false; setSaving(false) }
  }
  const reference = question.kind === 'rewrite' ? question.referenceAnswer : question.options[question.answer]
  return <div className="material5-turn">
    <p className="note3">{index + 1} / {total} · {labels[question.kind]} · {question.grading === 'self' ? '自评' : '自动判分'}</p>
    <h3 ref={title} tabIndex={-1} lang="fr">{question.question}</h3>
    <form onSubmit={(event) => { event.preventDefault(); if (!answer.trim()) return; if (question.grading === 'self') setRevealed(true); else void save() }}>
      {question.kind === 'rewrite' ? <><p lang="fr">{question.sentence}</p><label>你的改写<textarea lang="fr" maxLength={6000} value={answer} disabled={locked} onChange={(event) => setAnswer(event.target.value)} required /></label></>
        : <fieldset disabled={locked} aria-label="选择答案">{question.options.map((option, optionIndex) => <label className={`material5-option${saved?.grading === 'auto' && question.answer === optionIndex ? ' is-correct' : ''}`} key={optionIndex}>
          <input type="radio" name={question.id} value={optionIndex} checked={answer === String(optionIndex)} onChange={(event) => setAnswer(event.target.value)} required />
          <span lang={question.kind === 'vocabulary' && /\p{Script=Han}/u.test(option) ? 'zh' : 'fr'}>{option}</span>
        </label>)}</fieldset>}
      {!revealed && !error && <button className="btn3 primary" type="submit" data-motion-busy={saving} disabled={saving}>{saving ? '正在保存…' : question.grading === 'self' ? '看参考答案' : '确认答案'}</button>}
    </form>
    {error && <><p role="alert" className="error3">{error}</p><button ref={retry} type="button" className="btn3" data-motion-busy={saving} disabled={saving} onClick={() => void save(assessment.current)}>重试保存</button></>}
    {revealed && <div className="material5-feedback">
      <p role="status">{saved?.grading === 'auto' ? saved.correct ? '✓ 答对了' : '× 这题答错了' : '参考答案 · 请自行核对'}</p>
      <p lang="fr">{reference}</p><blockquote lang="fr">{question.evidence}</blockquote><p>{question.explanationZh}</p>
      <button type="button" className="btn3 quiet" onClick={() => onLocate(question.position, question.evidence)}>定位原文依据{question.position.paragraph ? ` · 第 ${question.position.paragraph} 段` : question.position.page !== undefined ? ` · 第 ${question.position.page} 页` : ''}</button>
      {question.grading === 'self' && !saved && <div className="material5-actions">
        <button ref={self} type="button" className="btn3" disabled={saving} onClick={() => void save('understood')}>自评已掌握</button>
        <button type="button" className="btn3" disabled={saving} onClick={() => void save('again')}>自评需再练</button>
      </div>}
      {saved && <button ref={next} type="button" className="btn3 primary" onClick={() => onNext(saved)}>{index + 1 === total ? '查看小结' : '下一题'}</button>}
    </div>}
  </div>
}
