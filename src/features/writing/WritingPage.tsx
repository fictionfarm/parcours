import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { PagedStudyText, StudyPages } from '@/legacy/ArchiveText'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useSearchParams } from 'react-router-dom'
import { curriculumWeeks } from '@/data/curriculum'
import { db } from '@/db/db'
import {
  assignWritingToPortfolio,
  completeSavedWritingFinal,
  restoreWritingVersion,
  saveWritingVersion,
} from '@/db/writing'
import { api } from '@/lib/api'
import { CODEX_MODEL } from '../../../server/codexPreferences.mjs'
import { countFrenchWords } from '@/lib/frenchWordCount'
import { correctionContext } from '@/legacy/writingContext'
import { createId } from '@/lib/ids'
import { addLocalDays, toLocalISODate } from '@/lib/dates'
import { courseLabel, levelLabel } from '@/legacy/labels'
import { formNumber, formText } from '@/legacy/formValues'
import {
  completeTaskFromEvidence,
  formatSessionTime,
  useAutomaticSession,
} from '@/lib/learningSessions'
import { recordEvidence } from '@/lib/learningEvidence'
import { useCourseContinuation } from '@/legacy/useArchiveContinuation'
import { registerWritingDraftFlush } from '@/lib/writingDraftFlush'
import { portfolioEligibility, PORTFOLIO_WORD_LIMITS, WRITING_WORK_TYPE_LABELS } from '@/lib/portfolio'
import {
  MIN_WRITING_TARGET_WORDS,
  writingTargetErrors,
} from '@/lib/writingValidation'
import {
  applyWritingCorrection,
  buildWritingCorrections,
  shiftedCorrectionOffsets,
  writingCorrectionKind,
} from '@/legacy/writingFeedback'
import type {
  AIAnalysis,
  ErrorCategory,
  LearningSession,
  WritingCorrection,
  WritingProject,
  WritingVersion,
  WritingVersionKind,
  WritingWorkType,
} from '@/types/domain'

const kindLabels: Record<WritingVersionKind, string> = {
  initial: '初稿',
  'revision-content': '内容修改',
  'revision-language': '语言修改',
  final: '定稿',
  restored: '恢复版本',
}

type DraftSaveState = 'idle' | 'saving' | 'saved' | 'error'

interface PendingWritingDraft {
  projectId: string
  revision: number
  failed?: boolean
  queued?: boolean
  snapshot: Pick<
    WritingProject,
    'draftBody' | 'draftNote' | 'draftUpdatedAt' | 'updatedAt'
  >
}

function textValue(value: unknown, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function nextKind(allVersions: WritingVersion[], rewriteRequired = true): WritingVersionKind {
  const versions = allVersions.filter((version) => version.sourceSnapshot !== true)
  if (!versions.length) return rewriteRequired ? 'initial' : 'final'
  if (versions.at(-1)?.kind === 'final') return 'final'
  if (!versions.some((version) => version.kind === 'initial')) return 'initial'
  if (!rewriteRequired) return 'final'
  if (!versions.some((version) => version.kind === 'revision-content'))
    return 'revision-content'
  if (!versions.some((version) => version.kind === 'revision-language'))
    return 'revision-language'
  return 'final'
}

function feedbackDetails(
  analysis?: AIAnalysis,
): Record<string, unknown> | undefined {
  try {
    return analysis
      ? (JSON.parse(analysis.detailsJson) as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function InlineFeedback({
  analysis,
  corrections,
  body,
  onAccept,
  onReject,
}: {
  analysis?: AIAnalysis
  corrections: WritingCorrection[]
  body: string
  onAccept: (correction: WritingCorrection, addToReview: boolean) => void
  onReject: (correction: WritingCorrection) => void
}) {
  const details = useMemo(() => {
    return feedbackDetails(analysis)
  }, [analysis])
  const [page, setPage] = useState(0)
  if (!details) return <p className="writing-feedback-empty">先写一段正文，再主动请求 Codex 反馈。原稿始终保留在“正文”视图。</p>
  const correctionIds = Array.isArray(details.correctionIds) ? new Set(details.correctionIds) : undefined
  const pending = corrections.filter((item) => item.status === 'pending'
    && (correctionIds ? correctionIds.has(item.id) : item.createdAt === analysis?.createdAt)
    && body.slice(item.startOffset, item.endOffset) === item.original)
    .sort((left, right) => left.startOffset - right.startOffset)
  const current = Math.min(page, pending.length)
  const correction = pending[current]
  const optionalSuggestion = correction && writingCorrectionKind(correction) === 'expression-suggestion'
  const context = correction ? correctionContext(body, correction) : undefined
  const guidance = [textValue(details.summary), ...(Array.isArray(details.priorities) ? details.priorities.map(String) : []), textValue(details.nextStep)].filter(Boolean).join('\n\n')
  const feedbackSource = analysis?.model.toLowerCase().startsWith('deepseek') ? 'DeepSeek'
    : analysis?.model === CODEX_MODEL ? 'Codex' : 'AI'
  return <section className="writing-inline-feedback" aria-label="原文写作建议">
    <header><span>{feedbackSource} 辅助反馈 · 中文解释</span><h2>{correction ? `逐句建议 ${current + 1} / ${pending.length}` : '整体写作建议'}</h2></header>
    <p className="writing-feedback-source-note">以下反馈基于请求时的正文，供修改时参考。</p>
    {correction ? <div className="writing-correction-page">
      <p><strong>{optionalSuggestion ? '可选表达建议' : '语言错误修正'}</strong></p>
      <p lang="fr">
        {context?.omittedBefore ? <><span aria-hidden="true" title="前文已省略">… </span><span className="sr-only" lang="zh">前文已省略。</span></> : null}
        {context?.before}{optionalSuggestion ? <><span>{correction.original}</span><span aria-hidden="true"> → </span></> : <del>{correction.original}</del>}<ins>{correction.replacement}</ins>{context?.after}
        {context?.omittedAfter ? <><span aria-hidden="true" title="后文已省略"> …</span><span className="sr-only" lang="zh">后文已省略。</span></> : null}
      </p>
      <PagedStudyText key={correction.id} text={correction.explanationZh} size={160} />
      <p className="writing-suggestion-guide">{optionalSuggestion ? '原表达可以保留；采用仅更新正文，不计为语言错误，也不安排复测。' : '先核对是否保留原意；需要巩固的改动，可选择“采用并复习”。'}</p>
      <div className="study-actions"><button type="button" onClick={() => onAccept(correction, false)}>{optionalSuggestion ? '采用表达建议' : '采用建议'}</button>{!optionalSuggestion ? <button type="button" onClick={() => onAccept(correction, true)}>采用并复习</button> : null}<button type="button" onClick={() => onReject(correction)}>保留原句</button></div>
    </div> : <PagedStudyText key="guidance" text={guidance} size={320} />}
    {pending.length > 0 ? <nav className="study-pages" aria-label="逐句建议与整体建议">
      <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)}>{correction ? '上一条建议' : '返回逐句建议'}</button>
      <span>{correction ? '逐句建议' : '整体建议'}</span>
      <button type="button" disabled={!correction} onClick={() => setPage(current + 1)}>{!correction ? '已到整体建议' : current === pending.length - 1 ? '查看整体建议' : '下一条建议'}</button>
    </nav> : null}
  </section>
}

function WritingEditor({
  project,
  versions,
  body,
  note,
  setBody,
  setNote,
  onMessage,
  draftSaveState,
  onRetryDraft,
  projectSessions,
  taskId,
  showDiagnosticNextStep,
}: {
  project: WritingProject
  versions: WritingVersion[]
  body: string
  note: string
  setBody: (value: string) => void
  setNote: (value: string) => void
  onMessage: (value: string) => void
  draftSaveState: DraftSaveState
  onRetryDraft: () => void
  projectSessions: LearningSession[]
  taskId?: string
  showDiagnosticNextStep: boolean
}) {
  const [analyzing, setAnalyzing] = useState(false)
  const latestBodyRef = useRef(body)
  const editorMountedRef = useRef(true)
  const adoptingCorrectionRef = useRef(false)
  const updateBody = (value: string) => {
    latestBodyRef.current = value
    setBody(value)
  }
  useEffect(() => { latestBodyRef.current = body }, [body])
  useEffect(() => {
    editorMountedRef.current = true
    return () => { editorMountedRef.current = false }
  }, [])
  const [editorParams] = useSearchParams()
  const [editorView, setEditorView] = useState<'text' | 'feedback' | 'versions' | 'prompt'>(editorParams.get('view') === 'versions' ? 'versions' : 'text')
  const [versionPage, setVersionPage] = useState(0)
  const [previewVersionId, setPreviewVersionId] = useState<string>()
  const previewVersion = versions.find((version) => version.id === previewVersionId)
  const versionPageSize = 2
  const [editingStarted, setEditingStarted] = useState(false)
  const week = project.weekId ? curriculumWeeks[project.weekId - 1] : undefined
  const rewriteRequired = week?.writing.rewriteRequired !== false
  const diagnosticWriting = project.weekId === 1 && !rewriteRequired
  const diagnosticFrozen =
    diagnosticWriting && versions.some((version) => version.kind === 'final')
  const next = nextKind(versions, rewriteRequired)
  const savedFinal = versions.filter((version) => version.kind === 'final')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id))[0]
  const savedFinalId = savedFinal?.id
  const savingVersionRef = useRef(false)
  const [completionError, setCompletionError] = useState('')
  const [verifiedFinalId, setVerifiedFinalId] = useState<string>()
  const retryCompletion = useCallback(async () => {
    try {
      const result = await completeSavedWritingFinal(project.id, taskId)
      if (result) {
        setVerifiedFinalId(result.versionId)
        setCompletionError('')
      }
    } catch (error) {
      setVerifiedFinalId(undefined)
      const message = error instanceof Error ? error.message : '定稿已保存，但完成记录尚未全部提交；请重试。'
      setCompletionError(message)
      onMessage(message)
    }
  }, [onMessage, project.id, taskId])
  useEffect(() => {
    if (diagnosticWriting || project.status !== 'final' || !savedFinalId || savingVersionRef.current) return
    void retryCompletion()
  }, [diagnosticWriting, project.status, savedFinalId, retryCompletion])
  const continuation = useCourseContinuation({
    enabled: !diagnosticWriting && project.status === 'final' && savedFinal?.body === body.trim() && verifiedFinalId === savedFinalId,
    taskId, weekIds: project.weekId ? [project.weekId] : [],
  })
  const wordCount = countFrenchWords(body)
  const diagnosticTargetReady =
    wordCount >= project.targetMin && wordCount <= project.targetMax
  const diagnosticTargetHint =
    wordCount < project.targetMin
      ? `还差 ${project.targetMin - wordCount} 词；达到 ${project.targetMin} 词后即可冻结原稿并完成本任务。`
      : wordCount > project.targetMax
        ? `当前超出 ${wordCount - project.targetMax} 词；精简到 ${project.targetMax} 词以内即可完成本任务。`
        : '词数已达标；冻结原稿后，诊断写作会自动完成。'
  const analysis = useLiveQuery(
    () =>
      db.aiAnalyses
        .where('sourceId')
        .equals(project.id)
        .reverse()
        .sortBy('createdAt')
        .then((items) => items.find((item) => item.kind === 'writing')),
    [project.id],
  )
  const corrections = useLiveQuery(
    () =>
      db.writingCorrections
        .where('projectId')
        .equals(project.id)
        .reverse()
        .sortBy('createdAt'),
    [project.id],
    [],
  )
  const preference = useLiveQuery(() => db.preferences.get('primary'))
  const {
    sessionId,
    elapsedSeconds: currentElapsedSeconds,
    complete,
  } = useAutomaticSession({
    active: editingStarted,
    kind: 'writing',
    taskId,
    sourceId: project.id,
  })
  const elapsedSeconds = projectSessions.reduce(
    (sum, session) =>
      session.kind === 'writing' &&
      session.sourceId === project.id &&
      session.id !== sessionId
        ? sum + Math.max(0, session.activeSeconds)
        : sum,
    // The hook retains its last duration after completion, but clears the id;
    // that finished session is then already included in projectSessions.
    sessionId ? currentElapsedSeconds : 0,
  )

  const saveVersion = async (kind: WritingVersionKind = next) => {
    if (savingVersionRef.current) return
    if (diagnosticFrozen) return onMessage('诊断原稿已经冻结，不能覆盖。')
    if (!body.trim()) return onMessage('正文不能为空。')
    if (kind !== 'initial' && kind !== 'final' && !note.trim())
      return onMessage('保存修改版时，请说明这次改了什么；也可以检查后直接定稿。')
    const version: WritingVersion = {
      id: createId('writing-version'),
      projectId: project.id,
      kind: kind,
      body: body.trim(),
      note: note.trim(),
      wordCount,
      createdAt: new Date().toISOString(),
    }
    savingVersionRef.current = true
    let persisted = false
    let completionRecorded = false
    try {
      const { releasedPortfolioSlot } = await saveWritingVersion(
        project.id,
        version,
      )
      persisted = true
      if (kind === 'final' && !diagnosticWriting) {
        const result = await completeSavedWritingFinal(project.id, taskId)
        completionRecorded = Boolean(result)
        if (result) {
          setVerifiedFinalId(result.versionId)
          setCompletionError('')
        }
      } else await recordEvidence({
        kind: 'writing-revision',
        domain: 'writing',
        componentKey: `project-${project.id}`,
        contribution: kind === 'final' ? 1.1 : 0.35,
        occurredAt: version.createdAt,
        sourceTable: 'writingVersions',
        sourceId: version.id,
        summary: `保存写作${kindLabels[kind]}：${project.title}`,
        metadata: { wordCount },
      })
      setNote('')
      if (kind === 'final') {
        const sessionId = await complete(1, diagnosticWriting)
        if (diagnosticWriting && taskId && !sessionId) await completeTaskFromEvidence(taskId)
        setEditingStarted(false)
      }
      onMessage(
        `${diagnosticWriting ? '诊断原稿已冻结' : `${kindLabels[kind]}已保存为不可覆盖的新版本`}。${releasedPortfolioSlot ? '原作品集槽位已释放。' : ''}`,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : '版本保存失败。'
      if (persisted && kind === 'final' && !diagnosticWriting) {
        if (!completionRecorded) setCompletionError(message)
        onMessage(completionRecorded ? `定稿与完成记录已保存；本次计时保存失败。${message}` : message)
      } else onMessage(persisted ? `${kindLabels[kind]}版本已保存，但学习证据保存失败。${message}` : message)
    } finally {
      savingVersionRef.current = false
    }
  }

  const askFeedback = async () => {
    if (diagnosticWriting)
      return onMessage('诊断原稿不提供 AI 修正，以保留未经辅助的真实起点。')
    if (body.trim().length < 20)
      return onMessage('至少写 20 个字符后再请求反馈。')
    setAnalyzing(true)
    try {
      const result = await api.writingFeedback(
        {
          title: project.title,
          level: project.level,
          genre: project.genre,
          prompt: week?.writing.prompt ?? '',
          targetWords: [project.targetMin, project.targetMax],
          body,
        },
        preference?.aiModel,
      )
      if (!editorMountedRef.current) return
      if (latestBodyRef.current !== body) {
        onMessage('正文在批改期间已变化，旧稿建议未写入档案。请点击下方修正按钮，重新批改当前正文。')
        return
      }
      const data = result.data as Record<string, unknown>
      const localized: unknown[] = [data.summary, data.nextStep]
      if (Array.isArray(data.priorities))
        for (const priority of data.priorities) localized.push(priority)
      if (Array.isArray(data.corrections))
        for (const correction of data.corrections)
          localized.push(
            typeof correction === 'object' && correction !== null
              ? (correction as Record<string, unknown>).reason
              : undefined,
          )
      if (
        localized.some(
          (value) =>
            typeof value !== 'string' || !/\p{Script=Han}/u.test(value),
        )
      )
        throw new Error('模型没有返回完整中文解释，本次结果未写入档案。')
      const analysisId = createId('analysis')
      const createdAt = new Date().toISOString()
      const nextCorrections = await db.transaction(
        'rw',
        db.writingProjects,
        db.writingVersions,
        db.aiAnalyses,
        db.writingCorrections,
        async () => {
          if (!await db.writingProjects.get(project.id))
            throw new Error('写作项目已不存在，本次反馈未写入档案。')
          const savedVersions = await db.writingVersions.where('projectId').equals(project.id).toArray()
          const sourceVersion = savedVersions.find((version) => version.body === body)
          if (!editorMountedRef.current || latestBodyRef.current !== body)
            throw new Error('正文在批改期间已变化，旧稿建议未写入档案。请重新批改当前正文。')
          const versionId = sourceVersion?.id ?? createId('writing-version')
          if (!sourceVersion) await db.writingVersions.add({
            id: versionId,
            projectId: project.id,
            kind: 'revision-language',
            sourceSnapshot: true,
            body,
            note: 'AI 批改原稿快照；尚未接受修正，不计入写作修改阶段。',
            wordCount: countFrenchWords(body),
            createdAt,
          })
          const corrections = buildWritingCorrections(project.id, versionId, body, data, createdAt)
          await db.aiAnalyses.add({
            id: analysisId,
            kind: 'writing',
            sourceId: project.id,
            model: result.model,
            summary: textValue(data.summary),
            detailsJson: JSON.stringify({ ...data, correctionIds: corrections.map(correction => correction.id) }),
            createdAt,
          })
          if (corrections.length) await db.writingCorrections.bulkAdd(corrections)
          return corrections
        },
      )
      setEditorView('feedback')
      onMessage(
        nextCorrections.length
          ? `Codex 反馈已叠加在原文中；${nextCorrections.length} 条建议等待你逐项决定。`
          : '本轮没有需逐项采用的修正；整体建议已保存，可在“反馈”中查看。',
      )
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '写作反馈失败。')
    } finally {
      setAnalyzing(false)
    }
  }

  const restoreVersion = async (version: WritingVersion) => {
    if (
      !window.confirm(
        `把“${kindLabels[version.kind]}”恢复为一个新版本吗？原版本不会被覆盖。`,
      )
    )
      return
    await restoreWritingVersion(project.id, version)
    updateBody(version.body)
    setNote('')
    onMessage('已创建恢复版本，原版本仍完整保留。')
  }

  const acceptCorrection = async (correction: WritingCorrection, addToReview: boolean) => {
    if (adoptingCorrectionRef.current) return
    const sourceBody = latestBodyRef.current
    const nextBody = applyWritingCorrection(sourceBody, correction)
    if (nextBody === undefined)
      return onMessage(
        '原文或位置已经改变，无法安全套用这条修正；请重新请求反馈。',
      )
    const now = new Date().toISOString()
    const errorId = `error-${correction.id}`
    let applied = false
    let committed = false
    let reviewCategory: ErrorCategory | undefined
    adoptingCorrectionRef.current = true
    const requireUnchangedBody = () => {
      if (!editorMountedRef.current || latestBodyRef.current !== sourceBody)
        throw new Error('正文在采用建议期间已变化，本次建议未采用；新输入已保留，请重新核对建议。')
    }
    try {
      await db.transaction('rw', db.writingCorrections, db.errors, async () => {
        const storedCorrection = await db.writingCorrections.get(correction.id)
        if (storedCorrection?.status !== 'pending') return
        // Recheck persisted classification so even a stale review action cannot
        // turn a correct optional expression into an error or scheduled retest.
        reviewCategory = addToReview && writingCorrectionKind(storedCorrection) === 'language-error'
          ? storedCorrection.category : undefined
        requireUnchangedBody()
        const pending = await db.writingCorrections
          .where('projectId')
          .equals(project.id)
          .filter(
            (item) => item.status === 'pending' && item.id !== correction.id
              && item.versionId === correction.versionId && item.createdAt === correction.createdAt,
          )
          .toArray()
        await db.writingCorrections.update(correction.id, {
          status: 'accepted',
          updatedAt: now,
        })
        for (const item of pending) {
          const shifted = shiftedCorrectionOffsets(correction, item)
          await db.writingCorrections.update(
            item.id,
            shifted
              ? { ...shifted, updatedAt: now }
              : { status: 'rejected', updatedAt: now },
          )
        }
        if (reviewCategory) await db.errors.put({
          id: errorId,
          original: correction.original,
          correction: correction.replacement,
          rule: correction.explanationZh,
          componentKey: reviewCategory,
          newExample: correction.replacement,
          category: reviewCategory,
          sourceType: 'writing',
          sourceId: project.id,
          sourceDetached: false,
          nextRetestDate: addLocalDays(toLocalISODate(), 1),
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        })
        requireUnchangedBody()
        // Apply synchronously after the last awaited write. Later typing starts
        // from this body, and nothing overwrites it when the transaction settles.
        applied = true
        setEditingStarted(true)
        updateBody(nextBody)
      })
      committed = true
      if (!applied) return
      if (reviewCategory) await recordEvidence({
        kind: 'exercise-error',
        domain: reviewCategory === 'collocation' ? 'vocabulary' : 'grammar',
        componentKey: reviewCategory,
        contribution: 0,
        errorDebtDelta: 1,
        occurredAt: now,
        sourceTable: 'errors',
        sourceId: errorId,
        summary: `写作修正：${correction.original} → ${correction.replacement}`,
      })
      if (editorMountedRef.current) onMessage(reviewCategory ? '已采用建议，并安排次日复习。' : '已采用建议，草稿已更新。')
    } catch (error) {
      if (!editorMountedRef.current) return
      if (!committed && applied && latestBodyRef.current === nextBody) updateBody(sourceBody)
      onMessage(error instanceof Error ? error.message : '建议保存失败，当前正文仍保留。')
    } finally {
      adoptingCorrectionRef.current = false
    }
  }

  const rejectCorrection = async (correction: WritingCorrection) => {
    await db.writingCorrections.update(correction.id, {
      status: 'rejected',
      updatedAt: new Date().toISOString(),
    })
    onMessage('已保留原句；这条建议不会进入错误日志。')
  }

  return (
    <div className="writing-editor-grid inline-review-layout" data-editor-view={editorView}>
      <section className="writing-editor-v2">
        <header>
          <div>
            <span>
              {levelLabel(project.level)} · {project.genre}
            </span>
            <h1>{project.title}</h1>
          </div>
          <div className="writing-auto-time">
            <small>{editingStarted ? '自动计时' : '输入后开始'}</small>
            <strong>{formatSessionTime(elapsedSeconds)}</strong>
          </div>
        </header>
        <nav className="study-view-tabs" aria-label="写作视图">
          <button type="button" aria-pressed={editorView === 'text'} onClick={() => setEditorView('text')}>正文</button>
          {!diagnosticWriting ? <button type="button" aria-pressed={editorView === 'feedback'} onClick={() => setEditorView('feedback')}>反馈</button> : null}
          <button type="button" aria-pressed={editorView === 'versions'} onClick={() => setEditorView('versions')}>版本 {versions.length}</button>
          {week ? <button type="button" aria-pressed={editorView === 'prompt'} onClick={() => setEditorView('prompt')}>题目</button> : null}
        </nav>
        <div className="writing-editor-scroll" data-scroll-restoration="writing-editor-scroll">
          {week && editorView === 'prompt' ? <PagedStudyText text={week.writing.prompt} lang="fr" /> : null}
          <label hidden={editorView !== 'text'}>
            <span className="visually-hidden">法语正文</span>
            <textarea
              data-vocabulary-source="writing"
              lang="fr"
              value={body}
              readOnly={diagnosticFrozen}
              onChange={(event) => {
                setEditingStarted(true)
                updateBody(event.target.value)
              }}
              placeholder="Commencez à écrire ici…"
            />
          </label>
          {diagnosticWriting && editorView === 'text' ? (
            <p className="diagnostic-writing-note">
              {diagnosticFrozen
                ? '诊断原稿已冻结。后续词汇提取与诊断基线只读取这个版本，不会被草稿或 AI 反馈改变。'
                : '诊断原稿冻结前不提供 AI 修正；请保留停顿、用词和句法的真实起点。'}
            </p>
          ) : null}
          <div className="writing-editor-meta" hidden={editorView !== 'text'}>
            <span
              className={
                wordCount < project.targetMin || wordCount > project.targetMax
                  ? 'is-warning'
                  : ''
              }
            >
              {wordCount} / {project.targetMin}–{project.targetMax} 词
            </span>
            <span>
              {diagnosticFrozen
                ? '诊断原稿已冻结'
                : `下一版本：${diagnosticWriting ? '诊断原稿' : kindLabels[next]}`}
            </span>
            {diagnosticFrozen ? null : draftSaveState === 'error' ? (
              <button
                className="text-button"
                type="button"
                onClick={onRetryDraft}
              >
                草稿未保存 · 重试
              </button>
            ) : (
              <span role="status" aria-live="polite">
                {draftSaveState === 'saving'
                  ? '正在保存草稿…'
                  : draftSaveState === 'saved'
                    ? '草稿已保存在本机'
                    : '草稿会自动保存在本机'}
              </span>
            )}
          </div>
          {!diagnosticWriting && editorView === 'feedback' ? (
            <InlineFeedback key={analysis?.id}
              analysis={analysis}
              corrections={corrections}
              body={body}
              onAccept={(correction, addToReview) => { void acceptCorrection(correction, addToReview).catch(() => onMessage('建议尚未完整保存，请检查正文后重试。')) }}
              onReject={(correction) => void rejectCorrection(correction)}
            />
          ) : null}
          {next !== 'initial' && !diagnosticWriting ? (
            <label className="revision-note" hidden={editorView !== 'text'}>
              修改说明（保存修改版时必填）
              <textarea
                required
                value={note}
                onChange={(event) => {
                  setEditingStarted(true)
                  setNote(event.target.value)
                }}
                placeholder="说明修改内容；直接定稿时可留空。"
              />
            </label>
          ) : null}
        </div>
      <aside className="writing-side-v2 version-only" hidden={editorView !== 'versions'}>
        <div className="side-tabs">
          <strong>版本 {versions.length}</strong>
        </div>
        {previewVersion ? <section className="writing-version-preview" aria-label="历史版本只读回看">
          <header><div><h3>只读回看 · {previewVersion.sourceSnapshot ? '批改原稿快照' : kindLabels[previewVersion.kind]}</h3>
            <span>{previewVersion.wordCount} 词 · {new Date(previewVersion.createdAt).toLocaleString('zh-CN')}</span></div>
            <button type="button" onClick={() => setPreviewVersionId(undefined)}>返回版本列表</button>
          </header>
          <textarea aria-label="历史版本正文" lang="fr" readOnly value={previewVersion.body} />
        </section> : <div className="version-list-v2">
          {[...versions].reverse().slice(versionPage * versionPageSize, versionPage * versionPageSize + versionPageSize).map((version) => (
            <article key={version.id}>
              <header>
                <strong>{version.sourceSnapshot ? '批改原稿快照' : kindLabels[version.kind]}</strong>
                <span>{version.wordCount} 词</span>
              </header>
              <time>{new Date(version.createdAt).toLocaleString('zh-CN')}</time>
<PagedStudyText text={version.note || (version.kind === 'initial' ? '原始初稿' : '未附说明')} size={100} />
              <div className="study-actions">
              <button type="button" aria-label={`查看${version.sourceSnapshot ? '批改原稿快照' : kindLabels[version.kind]}正文`} onClick={() => setPreviewVersionId(version.id)}>查看正文</button>
              {!diagnosticWriting && !version.sourceSnapshot ? (
                <button
                  type="button"
                  onClick={() => void restoreVersion(version)}
                >
                  恢复为新版本
                </button>
              ) : null}
              </div>
            </article>
          ))}
<StudyPages page={versionPage} count={Math.ceil(versions.length / versionPageSize)} onChange={setVersionPage} label="写作版本分页" /></div>}
      </aside>
        {!diagnosticFrozen ? (
          <footer>
            {continuation ? <>
              <p className="writing-course-finished" role="status">本课写作已完成，定稿与修改过程已保留。</p>
              <Link className="v2-button primary" to={continuation.to}>{continuation.actionLabel}</Link>
            </> : null}
            {diagnosticWriting ? (
              <p className="writing-completion-hint" role="status">
                {diagnosticTargetHint}
              </p>
            ) : null}
            {completionError ? <button className="v2-button ghost" type="button" onClick={() => void retryCompletion()}>重试完成记录</button> : null}
            <button
              className={`v2-button ${continuation || (!diagnosticWriting && next !== 'final') ? 'ghost' : 'primary'}`}
              type="button"
              disabled={diagnosticWriting && !diagnosticTargetReady}
              onClick={() => { setEditorView('text'); void saveVersion() }}
            >
              {diagnosticWriting
                ? '冻结原稿并完成诊断写作'
                : next === 'final'
                  ? '保存定稿'
                  : `保存${kindLabels[next]}`}
            </button>
            {!diagnosticWriting && next !== 'final' ? <button className="v2-button primary" type="button" onClick={() => { setEditorView('text'); void saveVersion('final') }}>直接定稿</button> : null}
            {!diagnosticWriting ? (
              <button
                className="v2-button ghost"
                type="button"
                disabled={analyzing}
                onClick={() => void askFeedback()}
              >
                {analyzing ? '正在批改并定位原文…' : '请求 Codex 写作建议'}
              </button>
            ) : null}
          </footer>
        ) : (
          <footer className="writing-task-complete">
            <p role="status">
              <strong>诊断写作已完成</strong>
              <span>
                {showDiagnosticNextStep
                  ? '原稿已冻结；下一步记录原始词数、停顿点和错误类型。'
                  : '原稿已冻结；当前诊断基线读取的正是这个版本。'}
              </span>
            </p>
            {showDiagnosticNextStep ? (
              <Link
                className="v2-button primary"
                to="/writing?week=1&task=task-w1-review&review=1"
              >
                继续：记录诊断基线
              </Link>
            ) : null}
          </footer>
        )}
      </section>

    </div>
  )
}

export function WritingPage() {
  const [searchParams] = useSearchParams()
  return (
    <WritingPageContent
      key={`${searchParams.get('project') ?? ''}:${searchParams.get('view') ?? ''}:${searchParams.get('workType') ?? ''}:${searchParams.get('week') ?? ''}:${searchParams.get('task') ?? ''}:${searchParams.get('start') ?? ''}:${searchParams.get('review') ?? ''}`}
    />
  )
}

function WritingPageContent() {
  const [searchParams] = useSearchParams()
  const startRequested = searchParams.get('start') === '1'
  const requestedType = searchParams.get('workType')
  const initialWorkType = requestedType && Object.hasOwn(WRITING_WORK_TYPE_LABELS, requestedType) ? requestedType as WritingWorkType : 'practice'
  const initialLimits = initialWorkType === 'practice' ? [80, 120] : PORTFOLIO_WORD_LIMITS[initialWorkType]
  const reviewRequested = searchParams.get('review') === '1'
  const requestedWeek = Number(searchParams.get('week'))
  const week =
    Number.isInteger(requestedWeek) && requestedWeek >= 1 && requestedWeek <= 64
      ? curriculumWeeks[requestedWeek - 1]
      : undefined
  const projects = useLiveQuery(
    () => db.writingProjects.orderBy('updatedAt').reverse().toArray(),
    [],
    [],
  )
  const slots = useLiveQuery(
    () => db.portfolioSlots.orderBy('position').toArray(),
    [],
    [],
  )
  const learnerSettings = useLiveQuery(() => db.settings.get('primary'))
  const [activeId, setActiveId] = useState<string | undefined>(searchParams.get('project') ?? undefined)
  const [projectPage, setProjectPage] = useState(0)
  const projectPageSize = 4
  const [taskBriefOpen, setTaskBriefOpen] = useState(false)
  const [newOpen, setNewOpen] = useState(startRequested || reviewRequested)
  const [creating, setCreating] = useState(false)
  const [baselineSaving, setBaselineSaving] = useState(false)
  const [baselinePausePoints, setBaselinePausePoints] = useState('')
  const [baselineErrorTypes, setBaselineErrorTypes] = useState('')
  const [draftBodies, setDraftBodies] = useState<Record<string, string>>({})
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({})
  const [draftSaveState, setDraftSaveState] =
    useState<DraftSaveState>('idle')
  const titleInputRef = useRef<HTMLInputElement>(null)
  const creatingRef = useRef(false)
  const focusEditorAfterCreateRef = useRef(false)
  const draftRevisionRef = useRef(0)
  const pendingDraftRef = useRef<PendingWritingDraft | undefined>(undefined)
  const draftWriteRef = useRef<Promise<void>>(Promise.resolve())
  const [message, setMessage] = useState(
    '写作时间、字数和版本均由应用记录；反馈由你主动请求。',
  )
  const scopedProjects = week
    ? projects.filter((project) => project.weekId === week.id)
    : projects
  const fallbackActiveId = scopedProjects[0]?.id
  const resolvedActiveId =
    activeId && scopedProjects.some((project) => project.id === activeId)
      ? activeId
      : fallbackActiveId
  const active = scopedProjects.find((project) => project.id === resolvedActiveId)
  const requestedTaskId = searchParams.get('task') ?? undefined
  const requestedTask = useLiveQuery(
    async () =>
      requestedTaskId ? await db.tasks.get(requestedTaskId) : undefined,
    [requestedTaskId],
  )
  const writingTaskId =
    requestedTask?.category === 'writing' && requestedTask.weekId === week?.id
      ? requestedTask.id
      : undefined
  const formOpen =
    !reviewRequested && newOpen && !(requestedTaskId && active && week)
  const versions = useLiveQuery<WritingVersion[], WritingVersion[]>(
    () =>
      resolvedActiveId
        ? db.writingVersions
            .where('projectId')
            .equals(resolvedActiveId)
            .sortBy('createdAt')
        : Promise.resolve([]),
    [resolvedActiveId],
    [],
  )
  const diagnosticFinalVersion =
    active?.weekId === 1
      ? versions.find((version) => version.kind === 'final')
      : undefined
  const recoveredDraft = useMemo(() => {
    if (!active) return undefined
    try {
      const saved = JSON.parse(sessionStorage.getItem(`parcours.writing.draft.${active.id}`) ?? 'null') as Record<string, unknown> | null
      if (saved?.projectCreatedAt === active.createdAt
        && (saved?.baseDraftUpdatedAt === (active.draftUpdatedAt ?? '')
          || (typeof saved.bufferedAt === 'string' && saved.bufferedAt >= (active.draftUpdatedAt ?? '')))
        && typeof saved.body === 'string' && typeof saved.note === 'string')
        return saved as { body: string; note: string }
    } catch { /* An unavailable recovery buffer does not block the database draft. */ }
    return undefined
  }, [active])
  const persistedBody = active?.draftBody
  const body = active
    ? (diagnosticFinalVersion?.body ??
      draftBodies[active.id] ??
      recoveredDraft?.body ??
      persistedBody ??
      versions.at(-1)?.body ??
      '')
    : ''
  const note = active ? (draftNotes[active.id] ?? recoveredDraft?.note ?? active.draftNote ?? '') : ''
  const activeDraftBody = active ? (draftBodies[active.id] ?? recoveredDraft?.body) : undefined
  const activeDraftNote = active ? (draftNotes[active.id] ?? recoveredDraft?.note) : undefined
  const activeProjectId = active?.id
  const currentProjectIdRef = useRef(activeProjectId)
  const projectErrors = useLiveQuery(
    async () =>
      activeProjectId
        ? await db.errors.where('sourceId').equals(activeProjectId).toArray()
        : [],
    [activeProjectId],
    [],
  )
  const projectSessions = useLiveQuery(
    async () =>
      activeProjectId
        ? await db.sessions.where('sourceId').equals(activeProjectId).toArray()
        : [],
    [activeProjectId],
    [],
  )
  const baselineEvent = useLiveQuery(
    async () => {
      if (!reviewRequested || requestedTask?.category !== 'review') return undefined
      return db.evidenceEvents
        .where('sourceId')
        .equals(requestedTask.id)
        .filter(
          (event) =>
            event.domain === 'review' &&
            event.componentKey === 'week-1-diagnostic-baseline',
        )
        .first()
    },
    [requestedTask?.id, reviewRequested],
  )
  const baselineSnapshot = useMemo(() => {
    if (!baselineEvent) return undefined
    try {
      return JSON.parse(baselineEvent.metadataJson) as Record<string, unknown>
    } catch {
      return undefined
    }
  }, [baselineEvent])

  useEffect(() => {
    if (!baselineEvent || !requestedTask || requestedTask.status === 'completed')
      return
    void completeTaskFromEvidence(requestedTask.id).catch(() =>
      setMessage('诊断基线已保存，但任务状态尚未更新；应用会继续重试。'),
    )
  }, [baselineEvent, requestedTask])
  useEffect(() => {
    if (
      !diagnosticFinalVersion ||
      requestedTask?.category !== 'writing' ||
      requestedTask.weekId !== 1 ||
      requestedTask.status === 'completed'
    )
      return
    void completeTaskFromEvidence(requestedTask.id).catch(() =>
      setMessage('诊断原稿已冻结，但任务状态尚未更新；请重新进入本页重试。'),
    )
  }, [diagnosticFinalVersion, requestedTask])
  const activeMinutes = Math.round(
    projectSessions.reduce(
      (sum, session) => sum + session.activeSeconds,
      0,
    ) / 60,
  )

  const persistDraft = useCallback(
    (draft: PendingWritingDraft, reportResult = true) => {
      if (draft.queued && !draft.failed) return
      draft.queued = true
      draft.failed = false
      draftWriteRef.current = draftWriteRef.current.then(async () => {
        try {
          await db.writingProjects.update(draft.projectId, draft.snapshot)
          try {
            const key = `parcours.writing.draft.${draft.projectId}`
            const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Record<string, unknown> | null
            if (saved?.body === draft.snapshot.draftBody && saved?.note === draft.snapshot.draftNote)
              sessionStorage.removeItem(key)
          } catch { /* Keep the successful database write even if browser storage is unavailable. */ }
          if (pendingDraftRef.current?.revision !== draft.revision) return
          pendingDraftRef.current = undefined
          if (reportResult && currentProjectIdRef.current === draft.projectId)
            setDraftSaveState('saved')
        } catch {
          if (pendingDraftRef.current?.revision !== draft.revision) return
          draft.failed = true
          if (reportResult && currentProjectIdRef.current === draft.projectId) {
            setDraftSaveState('error')
            setMessage(
              '草稿自动保存失败，内容仍在当前页面；请重试后再离开。',
            )
          }
        } finally {
          draft.queued = false
        }
      })
    },
    [],
  )

  useEffect(() => registerWritingDraftFlush(async () => {
    const pending = pendingDraftRef.current
    if (pending) persistDraft(pending, false)
    await draftWriteRef.current
    if (pendingDraftRef.current?.failed) throw new Error('写作草稿尚未保存。')
  }), [persistDraft])

  useEffect(() => {
    if (formOpen) titleInputRef.current?.focus()
  }, [formOpen])

  useEffect(() => {
    if (!activeProjectId || !focusEditorAfterCreateRef.current) return
    focusEditorAfterCreateRef.current = false
    const frame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('textarea[data-vocabulary-source="writing"]')?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeProjectId])

  useEffect(() => {
    currentProjectIdRef.current = activeProjectId
  }, [activeProjectId])

  useEffect(() => {
    if (
      !activeProjectId ||
      (activeDraftBody === undefined && activeDraftNote === undefined)
    )
      return
    const updatedAt = new Date().toISOString()
    const pending: PendingWritingDraft = {
      projectId: activeProjectId,
      revision: ++draftRevisionRef.current,
      snapshot: {
        draftBody: body,
        draftNote: note,
        draftUpdatedAt: updatedAt,
        updatedAt,
      },
    }
    pendingDraftRef.current = pending
    const timer = window.setTimeout(() => {
      if (pendingDraftRef.current?.revision === pending.revision) persistDraft(pending)
    }, 150)
    return () => {
      window.clearTimeout(timer)
    }
  }, [
    activeProjectId,
    activeDraftBody,
    activeDraftNote,
    body,
    note,
    persistDraft,
  ])

  useEffect(() => {
    return () => {
      const latest = pendingDraftRef.current
      if (latest && latest.projectId === activeProjectId)
        persistDraft(latest, false)
    }
  }, [activeProjectId, persistDraft])

  useEffect(() => {
    const flush = () => {
      const pending = pendingDraftRef.current
      if (pending) persistDraft(pending, false)
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [persistDraft])

  const bufferDraft = (nextBody: string, nextNote: string) => {
    if (!active) return
    try {
      sessionStorage.setItem(`parcours.writing.draft.${active.id}`, JSON.stringify({
        body: nextBody, note: nextNote, projectCreatedAt: active.createdAt,
        bufferedAt: new Date().toISOString(),
        baseDraftUpdatedAt: active.draftUpdatedAt ?? '',
      }))
    } catch {
      // The regular IndexedDB save still runs; do not prevent text entry.
      setMessage('快速恢复缓冲不可用，请等待草稿保存完成后再离开。')
    }
  }

  const retryDraft = () => {
    const pending = pendingDraftRef.current
    if (!pending || pending.projectId !== activeProjectId) return
    pending.failed = false
    setDraftSaveState('saving')
    persistDraft(pending)
  }

  const createProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const timestamp = new Date().toISOString()
    const workType = formText(values, 'workType') as WritingWorkType
    const project: WritingProject = {
      id: createId('writing'),
      weekId: week?.id,
      title: formText(values, 'title'),
      level: formText(values, 'level') as WritingProject['level'],
      genre: formText(values, 'genre'),
      workType,
      targetMin: formNumber(values, 'targetMin'),
      targetMax: formNumber(values, 'targetMax'),
      timed: workType === 'timed-b2',
      status: 'draft',
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    const targetErrors = writingTargetErrors(
      project.targetMin,
      project.targetMax,
    )
    if (targetErrors.length) {
      const targetMaxInput = form.elements.namedItem('targetMax') as HTMLInputElement | null
      targetMaxInput?.setCustomValidity(targetErrors[0])
      targetMaxInput?.focus()
      targetMaxInput?.reportValidity()
    }
    if (!project.title || !project.genre || targetErrors.length)
      return setMessage(targetErrors[0] ?? '请完整填写标题和文体。')
    if (creatingRef.current) return
    creatingRef.current = true
    setCreating(true)
    try {
      await db.writingProjects.add(project)
      focusEditorAfterCreateRef.current = true
      setActiveId(project.id)
      setDraftSaveState('idle')
      setNewOpen(false)
      setMessage('项目已建立；开始输入后自动计时。')
    } catch {
      setMessage('项目建立失败，表单内容仍保留；请重试。')
    } finally {
      creatingRef.current = false
      setCreating(false)
    }
  }

  const assignPortfolio = async (slotId: string) => {
    if (!active || active.status !== 'final') return
    try {
      await assignWritingToPortfolio(active.id, slotId || undefined)
      setMessage(slotId ? '定稿已加入作品集。' : '已从作品集移除。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '不能加入作品集。')
    }
  }
  const saveDiagnosticBaseline = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (
      !requestedTask ||
      requestedTask.category !== 'review' ||
      requestedTask.weekId !== 1 ||
      !active ||
      !diagnosticFinalVersion
    )
      return setMessage('请先冻结起步诊断原稿。')
    const pausePoints = baselinePausePoints.trim()
    const errorTypes = baselineErrorTypes.trim()
    if (!pausePoints || !errorTypes)
      return setMessage('请记录停顿点和错误类型；没有发现错误时填写“未发现”。')
    setBaselineSaving(true)
    try {
      const errorCategories = [...new Set(projectErrors.map((error) => error.category))]
      await recordEvidence({
        kind: 'writing-revision',
        domain: 'review',
        componentKey: 'week-1-diagnostic-baseline',
        contribution: 1,
        sourceTable: 'tasks',
        sourceId: requestedTask.id,
        eventKey: active.id,
        summary: '保存第 1 周诊断基线',
        metadata: {
          projectId: active.id,
          versionId: diagnosticFinalVersion.id,
          wordCount: diagnosticFinalVersion.wordCount,
          activeMinutes,
          pausePoints,
          errorTypes,
          errorCategories,
        },
      })
      await completeTaskFromEvidence(requestedTask.id)
      setMessage('诊断基线已保存；词数、时间、停顿点和错误类型不会再随草稿改变。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '诊断基线保存失败。')
    } finally {
      setBaselineSaving(false)
    }
  }
  const clearTargetValidity = (event: FormEvent<HTMLInputElement>) => {
    const targetMaxInput = event.currentTarget.form?.elements.namedItem('targetMax') as HTMLInputElement | null
    targetMaxInput?.setCustomValidity('')
  }
  const availableSlots = active
    ? slots.filter((slot) => !slot.projectId || slot.projectId === active.id)
    : []

  return (
    <div className="v2-page writing-page-v2">
      <header className="v2-page-header compact">
        <div>
          <span className="v2-kicker">写作</span>
          <h1>写作</h1>
        </div>
        {week && requestedTask && !reviewRequested ? <button className="v2-button ghost" type="button" aria-pressed={taskBriefOpen} onClick={() => setTaskBriefOpen(!taskBriefOpen)}>{taskBriefOpen ? '返回写作' : '本课任务'}</button> : null}
        {(!requestedTask || !active) && (scopedProjects.length || formOpen) ? <button
          className="v2-button primary"
          type="button"
          disabled={creating}
          onClick={() => setNewOpen(!formOpen)}
        >
          {formOpen ? '取消' : '新建写作'}
        </button> : null}
      </header>
      <p className="v2-live-message" aria-live="polite">
        {message}
      </p>
      {week && requestedTask && (taskBriefOpen || reviewRequested) ? (
        <section className="learning-task-brief writing-task-brief" aria-label="本课写作任务">
          <div>
            <span>
              {courseLabel(week.id)} ·{' '}
              {reviewRequested ? '诊断基线' : '写作任务'}
            </span>
            <strong>
              {reviewRequested ? week.assessment : week.writing.title}
            </strong>
<PagedStudyText text={reviewRequested ? '基线直接读取未经润色的诊断稿、实际写作时间与已记录错误，不会再次生成语法题。' : week.writing.prompt} />
          </div>
          {reviewRequested && active ? (
            baselineSnapshot ? (
              <dl className="diagnostic-baseline-record">
                <div>
                  <dt>原始词数</dt>
                  <dd>{typeof baselineSnapshot.wordCount === 'number' ? baselineSnapshot.wordCount : '—'}</dd>
                </div>
                <div>
                  <dt>实际写作</dt>
                  <dd>{typeof baselineSnapshot.activeMinutes === 'number' ? baselineSnapshot.activeMinutes : 0} 分钟</dd>
                </div>
                <div>
                  <dt>停顿点</dt>
                  <dd>{textValue(baselineSnapshot.pausePoints, '—')}</dd>
                </div>
                <div>
                  <dt>错误类型</dt>
                  <dd>{textValue(baselineSnapshot.errorTypes, '—')}</dd>
                </div>
              </dl>
            ) : diagnosticFinalVersion ? (
              <form
                className="diagnostic-baseline-form"
                aria-busy={baselineSaving}
                onSubmit={(event) => void saveDiagnosticBaseline(event)}
              >
                <p>
                  已冻结 {diagnosticFinalVersion.wordCount} 词 · 实际写作{' '}
                  {activeMinutes} 分钟 · 本地记录{' '}
                  {new Set(projectErrors.map((error) => error.category)).size}{' '}
                  类错误
                </p>
                <label>
                  停顿点（必填）
                  <textarea
                    value={baselinePausePoints}
                    onChange={(event) => setBaselinePausePoints(event.target.value)}
                    placeholder="例如：第二段开头停顿，想不起“表达观点”的说法。"
                    required
                  />
                </label>
                <label>
                  错误类型（必填）
                  <textarea
                    value={baselineErrorTypes}
                    onChange={(event) => setBaselineErrorTypes(event.target.value)}
                    placeholder="例如：冠词、语序；没有则填写“未发现”。"
                    required
                  />
                </label>
                <button
                  className="v2-button primary"
                  type="submit"
                  disabled={baselineSaving}
                >
                  {baselineSaving ? '正在保存…' : '保存诊断基线'}
                </button>
              </form>
            ) : (
              <Link
                className="v2-button primary"
                to="/writing?week=1&task=task-w1-writing&start=1"
              >
                先完成并冻结诊断原稿
              </Link>
            )
          ) : null}
        </section>
      ) : null}
      {formOpen && !taskBriefOpen ? (
        <form
          className="new-writing-form"
          aria-busy={creating}
          onSubmit={(event) => void createProject(event)}
        >
          <label>
            标题（必填）
            <input
              ref={titleInputRef}
              name="title"
              defaultValue={week?.writing.title ?? ''}
              required
            />
          </label>
          <label>
            等级
            <select key={week?.id ?? learnerSettings?.currentLevel ?? 'A1'} name="level" defaultValue={week?.level ?? (learnerSettings?.currentLevel === 'diagnostic' ? 'A1' : learnerSettings?.currentLevel) ?? 'A1'}>
              <option value="diagnostic">诊断</option>
              <option>A1</option>
              <option>A2</option>
              <option>B1</option>
              <option>B2</option>
            </select>
          </label>
          <label>
            文体（必填）
            <input
              name="genre"
              defaultValue={week?.writing.genre ?? (initialWorkType === 'practice' ? '' : WRITING_WORK_TYPE_LABELS[initialWorkType])}
              required
            />
          </label>
          <label>
            类型
            <select aria-label="类型" name="workType" defaultValue={initialWorkType}>
              {Object.entries(WRITING_WORK_TYPE_LABELS).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>
          <label>
            最少词数（必填）
            <input
              name="targetMin"
              type="number"
              min={MIN_WRITING_TARGET_WORDS}
              required
              onInput={clearTargetValidity}
              defaultValue={week?.writing.targetMin ?? initialLimits[0]}
            />
          </label>
          <label>
            最多词数（必填）
            <input
              name="targetMax"
              type="number"
              min={MIN_WRITING_TARGET_WORDS}
              required
              onInput={clearTargetValidity}
              defaultValue={week?.writing.targetMax ?? initialLimits[1]}
            />
          </label>
          <button className="v2-button primary" type="submit" disabled={creating}>{creating ? '正在建立…' : '建立并开始写作'}</button>
        </form>
      ) : null}
      <div className="writing-shell-v2" hidden={formOpen || taskBriefOpen || reviewRequested}>
        <aside className="writing-projects-v2">
          <header>
            <span>写作项目</span>
            <strong>{scopedProjects.length}</strong>
          </header>
          {scopedProjects.slice(projectPage * projectPageSize, projectPage * projectPageSize + projectPageSize).map((project) => (
            <button
              key={project.id}
              className={project.id === resolvedActiveId ? 'is-active' : ''}
              onClick={() => {
                setActiveId(project.id)
                const pending = pendingDraftRef.current
                setDraftSaveState(
                  pending?.projectId === project.id
                    ? pending.failed
                      ? 'error'
                      : 'saving'
                    : 'idle',
                )
              }}
            >
              <span>{project.title}</span>
              <small>
                {levelLabel(project.level)} · {countFrenchWords(project.draftBody ?? '')} 词 ·{' '}
                {project.status === 'final' ? '已定稿' : '进行中'}
              </small>
            </button>
          ))}
          {!scopedProjects.length ? <p>还没有项目。</p> : null}
          {scopedProjects.length > projectPageSize ? <StudyPages page={projectPage} count={Math.ceil(scopedProjects.length / projectPageSize)} onChange={setProjectPage} label="写作项目分页" /> : null}
          {active?.status === 'final' && active.weekId !== 1 ? (
            <label>
              作品集位置
              <select
                aria-label="作品集位置"
                value={active.portfolioSlotId ?? ''}
                onChange={(event) => void assignPortfolio(event.target.value)}
              >
                <option value="">暂不加入</option>
                {availableSlots.map((slot) => {
                  const eligibility = portfolioEligibility(
                    active,
                    slot,
                    versions,
                  )
                  return (
                    <option
                      key={slot.id}
                      value={slot.id}
                      disabled={!eligibility.eligible}
                    >
                      {slot.label}{!eligibility.eligible ? ` · ${eligibility.reasons.join('；')}` : ''}
                    </option>
                  )
                })}
              </select>
            </label>
          ) : null}
          {active?.status === 'final' && !availableSlots.some((slot) => portfolioEligibility(active, slot, versions).eligible) ? <p className="portfolio-guidance">{active.workType === 'practice' ? '这篇是自由练习，已保存在写作项目中。作品集收藏正式信、论证文、叙事等指定类型。' : availableSlots.filter((slot) => slot.type === active.workType).flatMap((slot) => portfolioEligibility(active, slot, versions).reasons).join('；') || '对应位置已有作品，可在作品集中回看。'}<Link to="/portfolio">查看作品集要求 →</Link></p> : null}
          <Link to="/resources">从资料单元找题材 →</Link>
        </aside>
        {active ? (
          <WritingEditor
            key={active.id}
            project={active}
            versions={versions}
            body={body}
            note={note}
            setBody={(value) => {
              setMessage((current) =>
                current === '正文不能为空。'
                  ? '正文已更新；草稿会自动保存在本机。'
                  : current,
              )
              setDraftSaveState('saving')
              bufferDraft(value, note)
              setDraftBodies((current) => ({ ...current, [active.id]: value }))
            }}
            setNote={(value) => {
              setDraftSaveState('saving')
              bufferDraft(body, value)
              setDraftNotes((current) => ({ ...current, [active.id]: value }))
            }}
            onMessage={setMessage}
            draftSaveState={draftSaveState}
            onRetryDraft={retryDraft}
            projectSessions={projectSessions}
            taskId={writingTaskId ?? (active.weekId ? `task-w${active.weekId}-writing` : undefined)}
            showDiagnosticNextStep={!reviewRequested}
          />
        ) : reviewRequested ? (
          <section className="writing-empty-v2">
            <span className="v2-kicker">诊断原稿</span>
            <h2>先留下未经辅助的真实起点</h2>
            <p>冻结诊断原稿后，再记录词数、停顿点和错误类型。</p>
            <Link
              className="v2-button primary"
              to="/writing?week=1&task=task-w1-writing&start=1"
            >
              去完成诊断写作
            </Link>
          </section>
        ) : (
          <section className="writing-empty-v2">
            <span className="v2-kicker">第一篇</span>
            <h2>建立写作项目</h2>
            <p>正文输入后自动计时；每次保存生成不可覆盖的新版本。</p>
            {!formOpen ? <button
              className="v2-button primary"
              type="button"
              onClick={() => setNewOpen(true)}
            >
              新建写作
            </button> : null}
          </section>
        )}
      </div>
    </div>
  )
}
