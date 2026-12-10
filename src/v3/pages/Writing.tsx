import { PageHead } from '../ui/PageHead'
import { SupplementalNotes } from '../notes/SupplementalNotes'
import { PagedList } from '../ui/PagedList'
import { Workspace } from '../ui/Workspace'
import { useLearningStep } from '../shell/stepContext'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { writingApi } from '../api'
import { useRecords } from '../learn/recordsContext'
import { recordId } from '../learn/outbox'
import { wordCount } from '../learn/fluency'
import { localDate } from '../learn/schedule'
import { connecteursForLevel, DAILY_WRITING_REQUIREMENT, GENRES, nextSujet, recommendedConnecteurs, SUJETS, pieceTitle, unitWritingChunks, WRITING_WORDS, type Sujet } from '../learn/writing'
import { useTodayPlan } from '../learn/useTodayPlan'
import type { LearnRecords, WritingRecord, WritingResult } from '../learn/types'
import { generationServiceName, useGenerationService } from '../learn/generationService'
import { useWritingDraft } from '../writing/useWritingDraft'
import { WritingFeedback } from '../writing/WritingFeedback'
import { insertChunk } from '../writing/insertChunk'
import { useActivity } from '../learn/activity'
import { unitPrompt } from '../learn/mainline'
import { MaterialPromptLoader } from '../materials/MaterialPromptLoader'
import { MaterialPromptSaved } from '../ui/MaterialPromptSaved'
import { materialReturnLabel, materialReturnPath } from '../materials/returnPath'
import type { MaterialPromptItem } from '../materials/types'
import { QuickLookup } from '../reference/QuickLookup'
import './drills7.css'
import './drill8.css'
import { SettingsLink } from '../shell/settingsLink'

const ACCENTS = ['é', 'è', 'ê', 'ë', 'à', 'â', 'î', 'ï', 'ô', 'û', 'ù', 'ç', 'œ', '’']
interface Connector { fr: string; zh: string; exampleFr: string }

const OUTLINE = ['提出问题', '论点 1 + 例子', '论点 2 + 例子', '结论']

export function WritingPage() {
  const { ready: activityReady } = useActivity()
  const { records, error } = useRecords()
  const [params] = useSearchParams()
  if (error) return <div className="page3"><p className="error3" role="alert">{error}</p></div>
  if (!records || !activityReady) return <div className="page3"><p className="note3">正在打开学习记录…</p></div>
  if (params.has('piece')) {
    const piece = records.writing.find((record) => record.sessionId === params.get('piece'))
    return piece ? <SavedWriting piece={piece} /> : <div className="page3 rd-drill"><h1>没有找到这篇习作</h1><Link to="/me">回到我的</Link></div>
  }
  if (params.has('prompt')) return <MaterialPromptLoader key={params.get('prompt')} id={params.get('prompt')!} kind="writing" back={params.get('back')}>
    {(prompt) => <WritingEditor records={records} exam={false} sujetId={null} materialPrompt={prompt} back={materialReturnPath(prompt.returnTo)} />}
  </MaterialPromptLoader>
  if (params.get('mode') === 'exam' && !params.has('sujet')) return <SujetPicker records={records} />
  return <WritingEditor key={JSON.stringify([records.directory, params.toString()])} records={records} exam={params.get('mode') === 'exam'} sujetId={params.get('sujet')}
    back={params.get('mode') === 'exam' || params.get('from') === 'practice' ? '/practice/output' : '/'} />
}

function SujetPicker({ records }: { records: LearnRecords }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [genre, setGenre] = useState('all'), [level, setLevel] = useState('all')
  useEffect(() => { heading.current?.focus() }, [])
  const used = new Set(records.writing.map((record) => record.sujetId))
  return <div className="page3 writing3 page5-fixed rd-drill v8-page v8-drill">
    <PageHead title="考试作文 · 选题" headingRef={heading} actions={<>
      <label>文体<select value={genre} onChange={(event) => setGenre(event.target.value)}><option value="all">全部文体</option>{Object.entries(GENRES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>等级<select value={level} onChange={(event) => setLevel(event.target.value)}><option value="all">全部等级</option><option>B1</option><option>B2</option></select></label>
    </>} />
    <PagedList key={`${genre}:${level}`} label="作文题目" rowHeight={72} items={SUJETS.filter((sujet) => (genre === 'all' || sujet.genre === genre) && (level === 'all' || sujet.level === level)).map((sujet) => <li key={sujet.id}>
      <div className="page5-index-row"><span lang="fr">{sujet.titleFr}<small lang="zh">{sujet.level} · {GENRES[sujet.genre]} · {sujet.words} 词{used.has(sujet.id) && ' · 写过'}</small></span>
      <Link className="btn3" to={`/writing?mode=exam&sujet=${sujet.id}`} aria-label={`写：${sujet.titleFr}`}>写这题</Link></div>
    </li>)} />
  </div>
}

function SavedWriting({ piece }: { piece: WritingRecord }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  return <div className="page3 writing3 page5-fixed rd-drill v8-page v8-drill">
    <PageHead title="写过的习作" headingRef={heading} subtitle={pieceTitle(piece)} info={`${localDate(piece.at)} · ${piece.words} 词 · ${piece.corrections.length} 处修改 · 接受 ${piece.corrections.filter((correction) => correction.accepted).length} 处`} actions={<Link className="btn3" to="/me">回到我的</Link>} />
    <WritingFeedback text={piece.text} corrections={piece.corrections} structure={piece.structure} daily={piece.mode !== 'exam'} choices={piece.corrections.map((correction) => correction.accepted)} footer={<p className="note3">{generationServiceName(piece.provider)} 批改 · 批改由 AI 生成，可能有错。</p>} />
  </div>
}

type EditorSujet = Omit<Sujet, 'genre'> & { genre?: Sujet['genre'] }

function WritingEditor({ records, exam, sujetId, back, materialPrompt }: { records: LearnRecords; exam: boolean; sujetId: string | null; back: string; materialPrompt?: MaterialPromptItem }) {
  const { recordWriting } = useRecords()
  const activity = useActivity()
  const navigate = useNavigate()
  const [sujet] = useState<EditorSujet | undefined>(() => {
    if (materialPrompt) return { id: materialPrompt.id, genre: 'essai', level: materialPrompt.level, titleFr: materialPrompt.material.label,
      consigneFr: materialPrompt.questionFr, consigneZh: materialPrompt.explanationZh, angleZh: materialPrompt.anglesZh[0], words: WRITING_WORDS[materialPrompt.level] }
    if (exam) return SUJETS.find((sujet) => sujet.id === sujetId)
    const prompt = unitPrompt(activity.bookId, activity.unit)
    if (prompt) return { id: activity.task?.itemId ?? `mainline-${activity.bookId}-${activity.unit}-write`, level: activity.level,
      titleFr: `Unité ${activity.unit}`, consigneFr: prompt.write, consigneZh: '围绕本单元写一段。', angleZh: '', words: WRITING_WORDS[activity.level] }
    return SUJETS.find((s) => s.id === activity.task?.itemId) ?? nextSujet(records.writing, SUJETS.filter((s) => s.level === activity.level))
  })
  const draftMode = materialPrompt ? 'material' : exam ? 'exam' : activity.context.sourceRef ? 'mainline' : 'daily'
  const { chunks } = useTodayPlan()
  // Mainline writing suggests this unit's chunks; only a unit without any falls back to general connectors, and says so.
  const [unitChunks] = useState(() => draftMode === 'mainline' ? unitWritingChunks(chunks, activity.bookId, activity.unit, records.writing.length, records.pruning) : [])
  const draft = useWritingDraft(`writing11c:${JSON.stringify([records.directory, draftMode, sujet?.id])}`)
  const { text, setText, outline, setOutline, sessionId, startedAt } = draft
  const [activeConnector, setActiveConnector] = useState<Connector>()
  const [elapsed, setElapsed] = useState(() => Math.min(86_400, (Date.now() - startedAt) / 1000))
  const [showTimer, setShowTimer] = useState(true)
  const [result, setResult] = useState<WritingResult>()
  const [choices, setChoices] = useState<(boolean | undefined)[]>([])
  // 'redo' is the second opinion, from the service chosen in 设置 › AI 服务.
  const [busy, setBusy] = useState<'first' | 'redo'>()
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string>()
  const [saveError, setSaveError] = useState<string>()
  // The record's clientId: 重试保存 after the queue already saved it is answered with the stored row, not written twice.
  const [clientId] = useState(recordId)
  const [lastRedo, setLastRedo] = useState(false)
  const service = useGenerationService(), serviceName = generationServiceName(service)
  const field = useRef<HTMLTextAreaElement>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const request = useRef<AbortController | null>(null)
  const saveLock = useRef(false)
  const blocks = useRef<HTMLDetailsElement>(null)
  const target = materialPrompt ? WRITING_WORDS[materialPrompt.level] : exam ? sujet?.words ?? 160 : activity.task?.words ?? WRITING_WORDS[activity.level]
  const beginner = sujet?.level === 'A1' || sujet?.level === 'A2'
  const words = wordCount(text)
  useLearningStep(sujet && !saved ? { title: exam ? '计时写作' : '写作', progress: result ? '核对修改' : `${words} / ${target} 词`, skill: '写作' } : undefined)
  useEffect(() => {
    if (result) { resultHeading.current?.focus(); document.getElementById('main-content')?.scrollTo({ top: 0 }) }
    else field.current?.focus()
  }, [result])
  useEffect(() => {
    if (result) return
    const timer = window.setInterval(() => setElapsed(Math.min(86_400, (Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt, result])
  useEffect(() => () => request.current?.abort(), [])

  if (saved && materialPrompt) return <MaterialPromptSaved prompt={materialPrompt} />
  if (!sujet) return <div className="page3 rd-drill"><h1>{exam ? '没有找到这个题目' : '每日仿写的题目都写过了'}</h1><p className="sub">可以在考试作文里选题再写。</p><p className="row3"><Link className="btn3" to="/writing?mode=exam">选择考试作文</Link><Link className="btn3 quiet" to={back}>返回</Link></p></div>

  const correct = async (redo: boolean) => {
    if (request.current || saveLock.current || words < Math.ceil(target / 2)) return
    const controller = new AbortController()
    request.current = controller
    setBusy(redo ? 'redo' : 'first'); setLastRedo(redo); setError(undefined)
    const consigne = materialPrompt ? `${sujet.consigneFr}\nNiveau ${sujet.level}, environ ${target} mots. Évaluez uniquement selon cette consigne.` : exam ? sujet.consigneFr : beginner ? `${sujet.consigneFr}\nNiveau ${sujet.level}, environ ${target} mots. Évaluez selon cette consigne simple ; n'exigez pas un paragraphe argumentatif, une problématique ou une conclusion.` : `${sujet.consigneFr}\n${DAILY_WRITING_REQUIREMENT}\n请按这次的一个论证段要求评价结构，不按题目原文的整篇作文要求评价。\nPour cet exercice, écrivez seulement un paragraphe argumentatif d’environ ${target} mots : un argument, un exemple concret et au moins deux connecteurs. Une problématique et une conclusion ne sont pas exigées.`
    try {
      const corrected = await writingApi.correct(consigne, text, redo, records.settings.reasoningEffort, controller.signal)
      if (!controller.signal.aborted) { setResult(corrected); setChoices(corrected.corrections.map(() => undefined)); setSaveError(undefined); setElapsed(Math.min(86_400, (Date.now() - startedAt) / 1000)) }
    } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '批改失败，请重试。') }
    finally { if (!controller.signal.aborted) setBusy(undefined); request.current = null }
  }
  const save = async () => {
    if (!result || request.current || saveLock.current || choices.some((choice) => choice === undefined)) return
    saveLock.current = true; setSaving(true); setSaveError(undefined)
    try {
      await recordWriting({ kind: 'piece', mode: materialPrompt ? 'material' : exam ? 'exam' : 'daily', sujetId: sujet.id, text, words, seconds: elapsed,
        provider: result.provider, corrections: result.corrections.map((correction, index) => ({ ...correction, accepted: choices[index]! })), structure: result.structure, sessionId,
        ...(materialPrompt ? { sourceRef: materialPrompt.sourceRef } : activity.context), clientId })
      draft.clear()
      if (materialPrompt) setSaved(true)
      else void navigate(back)
    } catch (reason) { setSaveError(reason instanceof Error ? reason.message : '习作没有保存上，请重试。') }
    finally { saveLock.current = false; setSaving(false) }
  }
  const insert = (value: string, spaced = false) => {
    const input = field.current
    if (!input || busy) return
    const start = input.selectionStart; const end = input.selectionEnd
    const { text: next, caret } = spaced ? insertChunk(text, start, end, value)
      : { text: text.slice(0, start) + value + text.slice(end), caret: start + value.length }
    if (next.length > 6000) return
    // Commit before restoring the caret; a delayed frame could steal focus from a later action.
    flushSync(() => setText(next))
    input.focus()
    input.setSelectionRange(caret, caret)
  }

  // While writing, the toolbar counts the words (useLearningStep above) and so does the field's note.
  return <div className="page3 writing3 writing3-editor page5-fixed rd-drill v8-page v8-drill" data-wide="">
    <PageHead title={result ? '批改结果' : materialPrompt ? '材料写作' : exam ? '写一篇作文' : '仿写一段'} headingRef={resultHeading} hideTitle={!result} info={result ? <>{sujet.level} · {materialPrompt ? '材料主题' : sujet.genre ? GENRES[sujet.genre] : '短文'} · {words} / {target} 词</> : undefined} actions={!result && <>
        {materialPrompt && <Link className="btn3 quiet" to={back}>{materialReturnLabel(back)}</Link>}
        {exam && <div className="row3 writing3-clock">
          {showTimer && <span role="timer" aria-label="写作用时">已用时 {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, '0')}</span>}
          <button type="button" className="btn3 quiet" aria-pressed={showTimer} onClick={() => setShowTimer((shown) => !shown)}>{showTimer ? '隐藏计时' : '显示计时'}</button>
        </div>}</>} />
    {!result && <QuickLookup wide />}
    {!result && <SupplementalNotes placement={`writing:${sujet.level}`} />}
    {!result ? <Workspace fitAside={!exam && !materialPrompt} label="写作工作区" asideLabel="题目与提示" footer={<>      <p id="writing-count" className="note3 v8-foot-note">{words} / {target} 词 · 写到 {Math.ceil(target / 2)} 词可以交给 AI 批改</p>
      <button type="submit" form="writing-form" className="btn3 primary" data-motion-busy={Boolean(busy)} disabled={Boolean(busy) || words < Math.ceil(target / 2)}>交给 AI 批改</button></>} aside={<><h2>{materialPrompt ? '材料写作' : exam ? '作文题目' : '写作题目'}<span className="v8-tag" data-tone="oat">{sujet.level} · {materialPrompt ? '材料主题' : sujet.genre ? GENRES[sujet.genre] : '短文'} · {target} 词</span></h2>
        <p className="writing3-sujet" lang="fr">{sujet.titleFr}</p>        {!exam && <p className="writing3-requirement">{materialPrompt ? `围绕这个主题写 ${target} 词，不需要复述原文。` : beginner ? `用本单元学过的表达写 ${target} 词。` : DAILY_WRITING_REQUIREMENT}</p>}
        <p className="writing3-consigne" lang="fr">{sujet.consigneFr}</p>
        <details className="writing3-details"><summary className="btn3 quiet">看中文</summary><p>{sujet.consigneZh}</p><p>{sujet.angleZh}</p></details>
        {materialPrompt && <details className="writing3-details"><summary>查看主题依据</summary>{materialPrompt.evidence.map((quote, i) => <p key={i} lang="fr">{quote}</p>)}<p className="note3">{materialPrompt.accuracy === 'ocr' ? '识别文字，待核对' : '已核对原文依据'}</p></details>}
      {exam && <details className="writing3-details"><summary className="btn3 quiet">提纲（可选）</summary><div className="writing3-outline">{OUTLINE.map((label, index) => <label key={label}>{label}
          <input lang="fr" maxLength={500} value={outline[index]} onChange={(event) => setOutline((current) => current.map((value, at) => at === index ? event.target.value : value))} />
        </label>)}</div></details>}</>}>
      <form id="writing-form" onSubmit={(event) => { event.preventDefault(); void correct(false) }}>
        <p className="v8-write-head"><label className="writing3-label" htmlFor="writing-text">你的习作</label>
          <span className={draft.error ? 'error3' : 'note3'} role={draft.error ? 'alert' : 'status'}>{draft.error ? '当前窗口无法暂存稿子，请先交稿并保存，再离开。' : '已暂存在本窗口，关闭 App 后不保留'}</span></p>
        <ConnectorButtons label={unitChunks.length ? '本单元语块' : '推荐语块'} items={unitChunks.length ? unitChunks : recommendedConnecteurs(records.writing.length, sujet.level)} disabled={Boolean(busy)}
          onFocus={setActiveConnector} onInsert={(item) => { setActiveConnector(item); insert(item.fr, true) }} />
        <ConnectorHelp item={activeConnector} />
        {draftMode === 'mainline' && !unitChunks.length && <p className="note3">本单元还没有语块，先用通用衔接词。</p>}
        <textarea id="writing-text" ref={field} lang="fr" value={text} maxLength={6000} rows={5} disabled={Boolean(busy)}
          onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
          onChange={(event) => setText(event.target.value)} aria-describedby="writing-count" spellCheck={false} />
        <div className="accents3" role="group" aria-label="插入法语字母">{ACCENTS.map((character) => <button key={character} type="button" disabled={Boolean(busy)}
          onMouseDown={(event) => event.preventDefault()} onClick={() => insert(character)}>{character}</button>)}</div>
        <details ref={blocks} className="writing3-details" onKeyDown={(event) => {
          if (event.key === 'Escape' && blocks.current?.open) { blocks.current.open = false; blocks.current.querySelector('summary')?.focus(); event.stopPropagation() }
        }}><summary className="btn3 quiet">全部语块</summary><div className="writing3-blocks">{connecteursForLevel(sujet.level).map((group) => <section key={group.key}>
          <h3>{group.labelZh}</h3>
          <ConnectorButtons label={group.labelZh} items={group.items} disabled={Boolean(busy)}
            onFocus={setActiveConnector} onInsert={(item) => { setActiveConnector(item); insert(item.fr, true) }} />
          {group.items.some((item) => item.fr === activeConnector?.fr) && <ConnectorHelp item={activeConnector} />}
        </section>)}</div></details>
      </form>

    </Workspace> : <>
      <WritingFeedback text={text} corrections={result.corrections} structure={result.structure} correctedText={result.correctedText} daily={!exam} history={records.writing}
        choices={choices} disabled={Boolean(busy) || saving} onChoose={(index, accepted) => setChoices((current) => current.map((value, at) => at === index ? accepted : value))} footer={<div className="writing5-result-actions">
      <p className="note3">{generationServiceName(result.provider)} 批改 · 批改由 AI 生成，可能有错。</p>
      {/* Codex is no longer offered; a profile that chose it is asked to choose again rather than moved to another service. */}
      {service === 'codex' ? <p className="note3">以前选的 Codex 不再提供。在「<SettingsLink>设置 › AI 服务</SettingsLink>」里重选一个服务后，可以再批改一遍。</p>
        : <p className="row3"><button type="button" className="btn3 quiet" data-motion-busy={Boolean(busy)} disabled={Boolean(busy) || saving} onClick={() => void correct(true)}>请 {serviceName} 再批改一遍</button></p>}
      <div className="row3">
        <button type="button" className="btn3" disabled={Boolean(busy) || saving || !choices.length} onClick={() => setChoices(choices.map(() => true))}>全部接受</button>
        <button type="button" className="btn3" disabled={Boolean(busy) || saving || !choices.length} onClick={() => setChoices(choices.map(() => false))}>全部不接受</button>
        <button type="button" className="btn3 quiet" disabled={Boolean(busy) || saving} onClick={() => { setResult(undefined); setError(undefined) }}>继续修改</button>
      </div>
      <p className="note3">已选择 {choices.filter((choice) => choice !== undefined).length} / {choices.length} 处，逐条选择后可以保存。</p>
      {saveError && <p className="error3" role="alert">{saveError}</p>}
      <p className="row3"><button type="button" className="btn3 primary" data-motion-busy={saving} data-motion-done={saved} disabled={Boolean(busy) || saving || choices.some((choice) => choice === undefined)} onClick={() => void save()}>{saving ? '正在保存…' : saveError ? '重试保存' : '保存'}</button></p></div>} />
    </>}
    <p className="note3" role="status">{busy === 'redo' ? `${serviceName} 正在批改…` : busy ? 'DeepSeek 正在批改…' : ''}</p>
    {error && <div className="error3" role="alert"><p>{error}</p><button type="button" className="btn3" disabled={Boolean(busy)} onClick={() => void correct(lastRedo)}>重试批改</button></div>}
  </div>
}

function ConnectorButtons({ label, items, disabled, onFocus, onInsert }: {
  label: string; items: Connector[]; disabled: boolean; onFocus: (item: Connector) => void; onInsert: (item: Connector) => void
}) {
  return <div className="writing3-connecteurs" role="group" aria-label={label}>{items.map((item) => <button key={item.fr} type="button" className="btn3 quiet" lang="fr"
    disabled={disabled} onFocus={() => onFocus(item)} onMouseDown={(event) => event.preventDefault()} onClick={() => onInsert(item)}>{item.fr}</button>)}</div>
}

function ConnectorHelp({ item }: { item?: Connector }) {
  return item ? <p className="note3 writing3-connector-help">{item.zh} <span lang="fr">{item.exampleFr}</span></p> : null
}
