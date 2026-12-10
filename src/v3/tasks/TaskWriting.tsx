import { useCallback, useEffect, useRef, useState } from 'react'
import { useRecords } from '../learn/recordsContext'
import { MarkedWriting } from '../writing/WritingFeedback'
import { CORRECTION_LABELS } from '../learn/writing'
import { taskPassed, TASK_RULES, TASK_SPEAKING } from '@/learn/tasks.mjs'
import { tasksApi } from './api'
import { generationServiceName, useGenerationService } from '../learn/generationService'
import { RecordingTurn } from '../speaking/RecordingTurn'
import type { TimedTake } from '../speaking/useTimedRecording'
import type { TaskChecks, TaskDraft, TaskDraftSource, TaskMark, TaskView } from './types'
import { SettingsLink } from '../shell/settingsLink'

const draftStorageKey = (data: TaskView) => `tasks10:${data.task.taskId}${data.task.rung === 5 ? `:${data.task.at}` : ''}`
function initialDraft(data: TaskView) {
  if (data.task.rung === 2 && data.task.form === 'spoken') return data.drafts.at(-1)?.source === 'spoken' ? data.drafts.at(-1)!.text : ''
  try { return sessionStorage.getItem(draftStorageKey(data)) ?? data.drafts.at(-1)?.text ?? '' }
  catch { return data.drafts.at(-1)?.text ?? '' }
}
export function TaskWriting({ data, refresh, primaryAction = true, onFormSwitched }: { data: TaskView; refresh: () => void; primaryAction?: boolean; onFormSwitched?: (next: TaskView) => void }) {
  const { registerBeforeFlush } = useRecords()
  const service = useGenerationService(), serviceName = generationServiceName(service)
  const [text, setText] = useState(() => initialDraft(data)), [error, setError] = useState(''), [status, setStatus] = useState('')
  const [checks, setChecks] = useState<TaskChecks>(), [checkError, setCheckError] = useState(''), [busy, setBusy] = useState(false)
  const [self, setSelf] = useState(false), [points, setPoints] = useState<string[]>(() => data.criteria.map(() => ''))
  const [selectedMark, setSelectedMark] = useState(''), [switching, setSwitching] = useState(false)
  const { task } = data, taskId = task.taskId
  const spoken = task.rung === 2 && task.form === 'spoken'
  const [take, setTake] = useState<TimedTake>(), [active, setActive] = useState(false), [unconfirmed, setUnconfirmed] = useState(false)
  const [checkedText, setCheckedText] = useState(text)
  const last = data.drafts.at(-1)
  const [hasSource, setHasSource] = useState(!spoken || last?.source === 'spoken')
  const source = useRef<TaskDraftSource | undefined>(spoken ? last?.source === 'spoken' ? { source: 'spoken', seconds: last.seconds!, asrText: last.asrText!, model: last.model!, edited: last.edited! } : undefined : { source: 'written' })
  const confirmed = useRef(true)
  const textRef = useRef(text), saved = useRef(data.drafts.at(-1)), pendingSave = useRef<Promise<TaskDraft> | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined), lock = useRef(false)
  const save = useCallback(async (confirm = false) => {
    const value = textRef.current
    const metadata = source.current?.source === 'spoken' ? { ...source.current, edited: value !== source.current.asrText } : source.current
    if (spoken && (!metadata || !value.trim() || (!confirm && !confirmed.current))) throw new Error('请先录音并确认文字，再保存或批改。')
    if (spoken && confirm) { confirmed.current = true; setUnconfirmed(false); setCheckedText(value) }
    // Save operations serialize so a slow older version cannot replace a newer one.
    const operation = (async () => {
      await pendingSave.current?.catch(() => {})
      if (saved.current?.text === value && (!spoken || Object.entries(metadata!).every(([k, v]) => saved.current?.[k as keyof TaskDraft] === v))) return saved.current
      const draft = spoken ? await tasksApi.draft(taskId, value, metadata) : await tasksApi.draft(taskId, value)
      saved.current = draft
      return draft
    })()
    pendingSave.current = operation
    try { const draft = await operation; setStatus(`第 ${draft.version} 版已保存`); return draft }
    finally { if (pendingSave.current === operation) pendingSave.current = undefined }
  }, [taskId, spoken])
  useEffect(() => registerBeforeFlush?.(async () => {
    // A confirmed save must finish before quit; an unconfirmed recording is never auto-confirmed.
    if (spoken) await pendingSave.current
    else await save()
  }), [registerBeforeFlush, save, spoken])
  useEffect(() => {
    if (spoken || !text && !saved.current) return
    const timer = window.setTimeout(() => { void save().catch((e: unknown) => setError(e instanceof Error ? e.message : '稿子未保存，请重试。')) }, 800)
    return () => window.clearTimeout(timer)
  }, [text, save, spoken])
  const checkText = spoken ? checkedText : text
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void tasksApi.check(taskId, checkText, controller.signal).then((value) => { if (!controller.signal.aborted) { setChecks(value); setCheckError('') } })
        .catch((e: unknown) => { if (!controller.signal.aborted) setCheckError(e instanceof Error ? e.message : '本机检查暂不可用。') })
    }, 400)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [taskId, checkText])
  useEffect(() => () => { request.current?.abort() }, [])
  const change = (value: string) => {
    textRef.current = value; setText(value)
    if (spoken) { confirmed.current = false; setUnconfirmed(true); setStatus('请改正识别错误，再保存这一版。'); return }
    setStatus('稿子尚在保存中…')
    try { sessionStorage.setItem(draftStorageKey(data), value) } catch { setError('当前窗口无法暂存稿子，请点保存后再离开。') }
  }
  // 'redo' is the second opinion, from the service chosen in 设置 › AI 服务.
  const [marking, setMarking] = useState<'first' | 'redo'>()
  const mark = async (kind: 'first' | 'redo' | 'self') => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(''); setMarking(kind === 'self' ? undefined : kind)
    const controller = new AbortController(); request.current = controller
    try {
      const draft = await save()
      const result = kind === 'self' ? await tasksApi.self(taskId, draft.version, points.map(Number)) : await tasksApi.mark(taskId, kind === 'redo', controller.signal)
      setSelectedMark(result.markId); setStatus(`第 ${draft.version} 版${kind === 'self' ? '自评' : '批改'}已保存`); refresh()
      window.dispatchEvent(new Event('parcours:learning-changed'))
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '批改失败，可以重试或自评。') }
    finally { request.current = undefined; lock.current = false; setBusy(false); setMarking(undefined) }
  }
  const confirmSpoken = () => {
    // RecordingTurn only calls this once the recorder and the transcription have settled.
    if (source.current?.source === 'spoken' && textRef.current.trim()) void save(true).catch((e: unknown) => setError(e instanceof Error ? e.message : '稿子未保存。'))
  }
  const switchForm = async () => {
    if (lock.current) return
    lock.current = true; setBusy(true); setSwitching(true); setError('')
    try {
      if (!spoken) await save()
      else await pendingSave.current
      const next = await tasksApi.switchForm(taskId)
      try { sessionStorage.removeItem(draftStorageKey(data)) } catch { /* The saved draft remains authoritative. */ }
      if (onFormSwitched) onFormSwitched(next); else refresh()
    } catch (e) { setError(e instanceof Error ? e.message : '形式未能切换，请重试。') }
    finally { lock.current = false; setBusy(false); setSwitching(false) }
  }
  const canMark = !spoken || !active && !unconfirmed && hasSource && Boolean(text.trim())
  const result = data.marks.find((m) => m.markId === selectedMark) ?? data.marks.at(-1)
  const resultDraft = data.drafts.find((d) => d.version === result?.version)
  const length = task.template.length
  const required = length?.unit === 'sentences' ? `${length.min} 句` : length?.max ? `${length.min}–${length.max} 词` : `${length?.min} 词以上`
  // Nothing is held against an empty draft; what is not met yet shows once there is text.
  const written = Boolean(checkText.trim())
  const missing = checks ? task.hints.filter((hint) => !checks.chunks.find((chunk) => chunk.id === hint.id)?.used) : []
  const issues = !checks || !written ? [] : [
    !checks.lengthOk && '长度还不符合要求',
    missing.length > 0 && `还没用上：${missing.map((hint) => hint.zh).join('、')}`,
    checks.comparisonAvailable !== false && checks.overlaps.length > 0 && `${checks.overlaps.length} 处连续 8 词与材料重合`,
  ].filter((issue): issue is string => Boolean(issue))
  return <div className="tasks10-writing">
    {task.rung === 2 && <div className="tasks10-form">
      <p className="note3">{spoken ? '这一级用说：录音后在本机转写，改正识别错误再交。录音不保存、不发送。' : '这一级用写：用自己的话写出要点。'}</p>
      {task.formSwitched ? <p className="note3">已改过形式，每个阶梯的第 2 级只能改一次。</p> : !data.completed && <button type="button" className="btn3 quiet" data-motion-busy={switching} disabled={busy || active} onClick={() => void switchForm()}>{spoken ? '改成写的版本' : '改成说的版本'}</button>}
    </div>}
    {spoken ? <>
      <RecordingTurn maximum={TASK_SPEAKING.maximum} target={TASK_SPEAKING.targets[task.level]} take={take} onTake={setTake}
        transcript={text} onTranscript={change} onActivity={setActive} disabled={busy} typed={false} onType={() => {}} inputLabel="" allowTyping={false} primaryAction={!canMark}
        beforeStart={() => { source.current = undefined; setHasSource(false); confirmed.current = false; setUnconfirmed(true) }} label="转述"
        microphoneHint={!task.formSwitched && !data.completed ? '也可以改成写的版本。' : undefined}
        transcriptHelp="只改识别错误，不改你说的内容；批改看你确认的文字。" onTranscriptBlur={confirmSpoken}
        onTranscribed={(value) => { source.current = value.text.trim() ? { source: 'spoken', seconds: take!.seconds, asrText: value.text, model: value.modelId, edited: false } : undefined; setHasSource(Boolean(source.current)) }} />
      {!take && text && <><p className="note3">最近保存的转述文字；录音已释放，可以重录一版。</p><p lang="fr" className="tasks10-saved-transcript">{text}</p></>}
    </> : <><label htmlFor="task-draft">你的稿子</label>
      <textarea id="task-draft" lang="fr" value={text} maxLength={TASK_RULES.maximumDraft} rows={7} onChange={(e) => change(e.target.value)} aria-describedby="task-checks" /></>}
    {/* One line under the draft: what is asked, where the draft stands, and only the checks that are not met.
        The full list and the reminder that checks never block are behind 检查详情. */}
    <div id="task-checks" className="tasks10-checks" aria-live="polite">
      <p className="tasks10-check-line"><span>{required}{written && checks && ` · 现在 ${checks.words} 词 · ${checks.sentences} 句`}</span>
        {issues.map((issue) => <span key={issue} className="v8-tag" data-tone="oat">{issue}</span>)}
        {written && checks && issues.length === 0 && <span className="v8-tag" data-tone="sage">检查没有发现问题</span>}</p>
      {checks && written && <details className="tasks10-check-more"><summary>检查详情</summary>
        <p>{checks.words} 词 · {checks.sentences} 句 · {checks.lengthOk ? '长度符合要求' : '长度还不符合要求'} · 最多 6000 字符</p>
        <ul>{task.hints.map((h) => <li key={h.id}>{h.zh}：{checks.chunks.find((c) => c.id === h.id)?.used ? '已找到' : '还没有找到'}</li>)}</ul>
        <p>{checks.comparisonAvailable === false ? '这份材料没有可比对的文字' : checks.overlaps.length ? `有 ${checks.overlaps.length} 处连续 8 词与材料重合，可试着换成自己的话。` : '没有发现连续 8 词与材料重合。'}</p>
        {checks.overlaps.map((r) => <p key={`${r.materialIndex ?? 0}:${r.start}`} lang="fr">{r.materialIndex !== undefined && <span lang="zh">材料{r.materialIndex === 0 ? '一' : '二'}：</span>}<mark>{checkText.slice(r.start, r.end)}</mark></p>)}
        <p className="note3">检查只作提醒，可以继续交稿。</p>
      </details>}
      {checkError && <p>{checkError}</p>}
    </div>
    <div className="row3 tasks10-actions">
      {!self && <><button className={`btn3${primaryAction && canMark ? ' primary' : ''}`} data-motion-busy={busy && !switching} disabled={busy || !canMark} onClick={() => void mark('first')}>{busy ? switching ? '正在改形式…' : marking === 'redo' ? `${serviceName} 正在批改…` : '正在批改…' : '请 AI 批改'}</button>
        {/* The second opinion comes from the service chosen in 设置; Codex is no longer offered there. */}
        {service !== 'codex' && <button className="btn3" data-motion-busy={busy && !switching} disabled={busy || !canMark} onClick={() => void mark('redo')}>请 {serviceName} 再批改一遍</button>}</>}
      <button className="btn3" disabled={busy || spoken && (active || !hasSource || !text.trim())} onClick={() => { setError(''); void save(spoken).catch((e: unknown) => setError(e instanceof Error ? e.message : '稿子未保存。')) }}>{spoken ? '保存这一版' : '保存稿子'}</button>
      <button className="btn3 quiet" disabled={busy} aria-expanded={self} onClick={() => setSelf(!self)}>{self ? '收起自评' : '按评分表自评'}</button>
      {busy && !switching && <button className="btn3" onClick={() => { request.current?.abort(); setStatus('已取消批改，稿子仍保留。') }}>取消批改</button>}
      <details className="tasks10-sends"><summary>会发送什么</summary>
        <p>点击批改后会{spoken ? '发送确认后的文字，不发送录音；另发任务要求和评分表；' : '发送稿子、任务要求和评分表；'}{task.rung === 5 ? '综合另带材料一、材料二两组题的题干和正确答案。' : '转述另带第 1 级题的题干和正确答案。'}首次批改用 DeepSeek，再批改用设置里选的服务。</p>
        {service === 'codex' && <p>以前选的 Codex 不再提供。在「<SettingsLink>设置 › AI 服务</SettingsLink>」里重选一个服务后，可以再批改一遍。</p>}
      </details>
    </div>
    {self && <form className="tasks10-self" onSubmit={(e) => { e.preventDefault(); void mark('self') }}>
      <h3>逐项自评</h3>{data.criteria.map((c, i) => <label key={c.nameFr}><span lang="fr">{c.nameFr}</span>（满分 {c.maxPoints}）
        <select required value={points[i]} disabled={busy} onChange={(e) => setPoints((old) => old.map((v, index) => index === i ? e.target.value : v))}>
          <option value="">请选择分数</option>{c.values.map((v) => <option key={v} value={v}>{v}</option>)}
        </select></label>)}<button className={`btn3${primaryAction && canMark ? ' primary' : ''}`} data-motion-busy={busy && !switching} disabled={busy || !canMark} type="submit">保存自评</button>
    </form>}
    <p role="status">{status}</p>{error && <p className="error3" role="alert">{error}</p>}
    {data.marks.length > 1 && <label>查看批改版本<select value={result?.markId ?? ''} onChange={(e) => setSelectedMark(e.target.value)}>
      {data.marks.map((m) => <option key={m.markId} value={m.markId}>第 {m.version} 版 · {m.provider === 'self' ? '自评' : generationServiceName(m.provider)} · {m.score}/{m.total}</option>)}
    </select></label>}
    {result && resultDraft && <TaskFeedback mark={result} text={resultDraft.text} data={data} refresh={refresh} />}
  </div>
}
function TaskFeedback({ mark, text, data, refresh }: { mark: TaskMark; text: string; data: TaskView; refresh: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const choose = async (index: number, accepted: boolean) => {
    setBusy(true); setError('')
    try { await tasksApi.choice(data.task.taskId, mark.markId, index, accepted); refresh() }
    catch (e) { setError(e instanceof Error ? e.message : '修改选择未保存，请重试。') } finally { setBusy(false) }
  }
  return <section className="tasks10-feedback" aria-label="任务批改结果">
    <h3>第 {mark.version} 版 · {mark.provider === 'self' ? '自评' : 'AI 参考批改'} · {mark.score} / {mark.total}</h3>
    <p>{taskPassed(mark.score, mark.total) ? '达到 60%，这一级已完成。' : '还没有达到 60%，可以改了再交。'}</p>
    <dl className="tasks10-scores">{mark.criteria.map((c) => <div key={c.nameFr}><dt><span lang="fr">{c.nameFr}</span> · {c.points}/{c.maxPoints}</dt><dd>{c.reasonZh}</dd></div>)}</dl>
    {mark.provider !== 'self' && <><h3>逐条修改</h3><MarkedWriting text={text} corrections={mark.corrections} />
      {!mark.corrections.length && <p>这次没有列出语言修改。</p>}
      <ol>{mark.corrections.map((c, i) => {
        const choice = [...data.choices].reverse().find((e) => e.markId === mark.markId && e.index === i)
        return <li key={i}><p lang="fr">{c.original} → {c.corrected}</p><p>{CORRECTION_LABELS[c.type]} · {c.explanationZh}</p>
          <div className="row3" role="group" aria-label={`第 ${i + 1} 处修改`}>
            <button className="btn3" aria-pressed={choice?.accepted === true} disabled={busy} onClick={() => void choose(i, true)}>接受</button>
            <button className="btn3" aria-pressed={choice?.accepted === false} disabled={busy} onClick={() => void choose(i, false)}>不接受</button>
          </div></li>
      })}</ol><h3>任务要求</h3><ul>{mark.requirements.map((r) => <li key={r.id}>{data.task.hints.find((h) => h.id === r.id)?.zh ?? data.task.grammar.nameZh}：{r.used ? '用了' : '还没有用'} · {r.noteZh}</li>)}</ul></>}
    <p>{mark.adviceZh}</p>{error && <p role="alert">{error}</p>}
  </section>
}
