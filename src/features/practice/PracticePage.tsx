import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import { api, type ExerciseGenerationProgress } from '@/lib/api'
import { exerciseAnswerBinding, practiceProgressV2 } from '@/lib/practiceResponses'
import { displayExerciseOptions } from '@/legacy/practiceOptions'
import { endPracticeProgress, practiceContextKey, restorePracticeProgress, savePracticeProgress } from '@/lib/practicePersistence'
import {
  buildPracticeLearnerContext,
  isCorrectExerciseAnswer,
  practiceEvidenceDomainForUnit,
  practiceTaskCategoryForUnit,
  practiceTaskIdForUnit,
  recordDiagnosticPlacement,
  type PracticeScope,
  type DiagnosticPlacementReport,
} from '@/lib/adaptivePractice'
import {
  generateLocalExercise,
  localPracticeCoverage,
  localPracticeCapacity,
} from '@/lib/localPractice'
import { studyUnitById } from '@/legacy/studyCatalog'
import { exerciseLessonContextFor } from '@/lib/exerciseLessonContext'
import { practiceGenerationManager } from '@/lib/practiceGeneration'
import { validateCodexEffort } from '../../../server/codexPreferences.mjs'
import { useCourseContinuation } from '@/legacy/useArchiveContinuation'
import { db } from '@/db/db'
import { createId } from '@/lib/ids'
import { courseLabel, levelLabel, readableGrammarSkillLabel, STUDY_UNIT_KIND_LABELS } from '@/legacy/labels'
import { recordExerciseOutcome } from '@/lib/learningEvidence'
import { formatSessionTime, useAutomaticSession } from '@/lib/learningSessions'
import { useDialogFocus } from '@/legacy/useArchiveDialogFocus'
import { splitTextPages } from '@/legacy/textPaging'
import type { ExerciseGrading, ExerciseSet, PracticeProgressV2, PracticeResponse, StudyUnit } from '@/types/domain'

import { PagedText } from '@/legacy/ArchiveText'

function generationStatus(progress: ExerciseGenerationProgress): string {
  const validCount = (value: number | undefined): value is number => Number.isInteger(value) && (value ?? -1) >= 0
  const reviewBatch = validCount(progress.reviewCompletedBatches) && validCount(progress.reviewBatchCount) && progress.reviewBatchCount > 0 && progress.reviewCompletedBatches <= progress.reviewBatchCount
    ? ` · 已核对 ${progress.reviewCompletedBatches}/${progress.reviewBatchCount} 批`
    : validCount(progress.reviewBatchIndex) && validCount(progress.reviewBatchCount) && progress.reviewBatchIndex > 0 && progress.reviewBatchIndex <= progress.reviewBatchCount
    ? ` · 第 ${progress.reviewBatchIndex}/${progress.reviewBatchCount} 批` : ''
  const passed = validCount(progress.reviewedQuestions) && validCount(progress.reviewTotal) && progress.reviewTotal > 0 && progress.reviewedQuestions <= progress.reviewTotal
    ? ` · 核对通过 ${progress.reviewedQuestions}/${progress.reviewTotal} 题` : ''
  if (progress.stage === 'reviewing') return `正在核对答案与解析${reviewBatch}${passed}`
  if (progress.stage === 'rechecking') return `正在复查修改后的题目${reviewBatch}${passed}`
  if (progress.stage === 'repairing') return validCount(progress.repairQuestions) && progress.repairQuestions > 0
    ? `正在修改 ${progress.repairQuestions} 道需要澄清的题目 · 修改后会再次核对` : '正在修改需要澄清的题目 · 修改后会再次核对'
  if (progress.stage === 'generating' || !progress.stage) {
    const batch = progress.batchIndex > 0 && progress.batchCount >= progress.batchIndex ? ` · 初稿第 ${progress.batchIndex}/${progress.batchCount} 批` : ''
    return `正在出题${batch} · 随后核对答案与解释`
  }
  return '正在准备完整题组'
}

const PRACTICE_DRAFT_VERSION = 1

interface PracticeDraft {
  version: typeof PRACTICE_DRAFT_VERSION
  set: ExerciseSet
  index: number
  answer: string
  outcomes: boolean[]
  revealed: boolean
  elapsedSeconds: number
}

function practiceDraftKey(
  pathname: string,
  search: string,
  focusErrorIds: string[] = [],
) {
  const focusScope = focusErrorIds.length
    ? `.focus.${focusErrorIds.slice().sort().join(',')}`
    : ''
  return `parcours.practice.${PRACTICE_DRAFT_VERSION}.${pathname}${search}${focusScope}`
}

function clearPracticeDraft(key: string) {
  try {
    window.sessionStorage.removeItem(key)
  } catch {
    // A disabled session store must not block practice.
  }
}

function readPracticeDraft(key: string, unitId?: string) {
  if (!unitId) return undefined
  try {
    const raw = window.sessionStorage.getItem(key)
    if (!raw) return undefined
    const draft = JSON.parse(raw) as Partial<PracticeDraft>
    if (
      draft.version !== PRACTICE_DRAFT_VERSION ||
      draft.set?.unitId !== unitId ||
      !Array.isArray(draft.set.questions) ||
      typeof draft.index !== 'number' ||
      !Number.isInteger(draft.index) ||
      draft.index < 0 ||
      draft.index >= draft.set.questions.length ||
      typeof draft.answer !== 'string' ||
      !Array.isArray(draft.outcomes) ||
      !draft.outcomes.every((outcome) => typeof outcome === 'boolean') ||
      draft.outcomes.length > draft.set.questions.length ||
      typeof draft.revealed !== 'boolean' ||
      typeof draft.elapsedSeconds !== 'number' ||
      !Number.isFinite(draft.elapsedSeconds) ||
      draft.elapsedSeconds < 0
    ) {
      clearPracticeDraft(key)
      return undefined
    }
    return draft as PracticeDraft
  } catch {
    clearPracticeDraft(key)
    return undefined
  }
}

function PracticeRunner({
  set,
  unit,
  draftKey,
  contextKey,
  initialDraft,
  onRestart,
  onReturn,
  returnTo,
  returnLabel,
  answerReviewEnabled,
  reviewModel,
}: {
  set: ExerciseSet
  unit: StudyUnit
  draftKey: string
  contextKey: string
  initialDraft?: PracticeProgressV2 & { set: ExerciseSet }
  onRestart: () => Promise<void>
  onReturn?: () => void
  returnTo?: string
  returnLabel?: string
  answerReviewEnabled: boolean
  reviewModel?: string
}) {
  const navigate = useNavigate()
  const restored = initialDraft?.set.id === set.id ? initialDraft : undefined
  const [index, setIndex] = useState(restored?.index ?? 0)
  const [answer, setAnswer] = useState(restored?.answer ?? '')
  const [responses, setResponses] = useState<Record<string, PracticeResponse>>(restored?.responses ?? {})
  const responsesRef = useRef(responses)
  const positionRef = useRef(index)
  const [revealed, setRevealed] = useState(restored?.revealed ?? false)
  const [summary, setSummary] = useState(restored?.summary ?? false)
  const [finished, setFinished] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const committingRef = useRef(false)
  const [committing, setCommitting] = useState(false)
  const reviewRequest = useRef<AbortController | undefined>(undefined)
  const completedSession = useRef<string | undefined>(undefined)
  const [placementReport, setPlacementReport] = useState<DiagnosticPlacementReport>()
  const [saveError, setSaveError] = useState('')
  const [draftError, setDraftError] = useState('')
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [ending, setEnding] = useState(false)
  const endDialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(confirmEnd, endDialogRef)
  const question = set.questions[index]
  const longQuestion = splitTextPages(question.prompt, 180, 40).length > 1
    || question.answer.length > 180 || (revealed && answer.length > 180)
  const canReviewAnswer = answerReviewEnabled && question.retestPolicy !== 'closed'
  const response = responses[question.id]
  const taskId = set.taskId
  const { sessionId, elapsedSeconds: currentElapsedSeconds, complete } = useAutomaticSession({
    active: !finished, kind: 'practice', taskId, unitId: unit.id, sourceId: set.id,
  })
  const elapsedSeconds = (restored?.elapsedSeconds ?? 0) + currentElapsedSeconds
  const snapshot = (nextResponses = responsesRef.current): PracticeProgressV2 => ({
    version: 2, contextKey, index, answer, responses: nextResponses, revealed, summary, elapsedSeconds, updatedAt: new Date().toISOString(),
  })
  const updateResponses = (next: Record<string, PracticeResponse>) => {
    responsesRef.current = next
    setResponses(next)
  }
  useEffect(() => {
    if (finished) { clearPracticeDraft(draftKey); return }
    void savePracticeProgress(set.id, {
      version: 2, contextKey, index, answer, responses, revealed, summary, elapsedSeconds, updatedAt: new Date().toISOString(),
    }).then(() => { clearPracticeDraft(draftKey); setDraftError('') })
      .catch(() => setDraftError('续练进度尚未保存到本机，请保持应用打开；恢复存储后可重试。'))
  }, [answer, contextKey, draftKey, elapsedSeconds, finished, index, responses, revealed, set.id, summary])
  useEffect(() => () => { reviewRequest.current?.abort(); reviewRequest.current = undefined }, [])
  const resolved = Object.values(responses).filter((item) => item.status !== 'pending')
  const outcomes = resolved.map((item) => item.status === 'correct')
  const pendingCount = Object.values(responses).filter((item) => item.status === 'pending').length
  const unansweredCount = set.questions.length - Object.keys(responses).length
  const score = resolved.length ? Math.round(outcomes.filter(Boolean).length / resolved.length * 100) : 0
  const coverage = useMemo(() => localPracticeCoverage(unit, set.questions), [set.questions, unit])
  const isScheduledDiagnostic = unit.id === 'grammar-week-1' && taskId === 'task-w1-grammar'
  const completesWeeklyTask = Boolean(taskId && !pendingCount && !unansweredCount && (placementReport || (!isScheduledDiagnostic && score >= 80 && coverage.completionEligible)))
  const continuation = useCourseContinuation({
    enabled: finished && score >= 80 && coverage.completionEligible && !placementReport && set.scope !== 'level' && unit.kind === 'grammar',
    taskId, weekIds: unit.weekIds, fallbackCategory: 'grammar',
  })

  const gradingFor = (correct: boolean, method: ExerciseGrading['method'], explanation = question.explanation, correction: string | null = correct ? null : question.answer): ExerciseGrading => ({
    method, questionId: question.id, questionFingerprint: exerciseAnswerBinding(question), userAnswer: answer.trim(),
    verdict: correct ? 'correct' : 'incorrect', explanation, correction, reviewedAt: new Date().toISOString(),
  })
  const commitGrading = async (grading: ExerciseGrading) => {
    if (!sessionId) throw new Error('学习会话尚未就绪，请稍后重试保存。')
    committingRef.current = true; setCommitting(true)
    try {
      const attempt = await recordExerciseOutcome({
        submissionId: `practice:${set.id}:${question.id}`, setId: set.id, sessionId, question, answer: grading.userAnswer, correct: grading.verdict === 'correct', grading,
        componentKey: question.conceptKey ?? unit.concepts[0] ?? unit.id,
        domain: practiceEvidenceDomainForUnit(unit), retestErrorId: question.retestErrorId,
      })
      updateResponses({ ...responsesRef.current, [question.id]: { answer: attempt.answer, status: attempt.correct ? 'correct' : 'incorrect', grading: attempt.grading } })
      setAnswer(attempt.answer)
      setRevealed(true)
    } finally { committingRef.current = false; setCommitting(false) }
  }
  const submit = async () => {
    if (busyRef.current || !answer.trim() || !sessionId || responsesRef.current[question.id] || positionRef.current !== index) return
    busyRef.current = true; setBusy(true); setSaveError('')
    try {
      const correct = isCorrectExerciseAnswer(question, answer)
      if (correct || question.type === 'multiple-choice' || question.retestPolicy === 'closed') {
        await commitGrading(gradingFor(correct, question.type === 'multiple-choice' ? 'choice' : 'reference'))
      } else {
        const next = { ...responsesRef.current, [question.id]: { answer: answer.trim(), status: 'pending' as const } }
        await savePracticeProgress(set.id, { ...snapshot(next), answer: answer.trim(), revealed: true })
        updateResponses(next); setAnswer(answer.trim()); setRevealed(true)
      }
    } catch (error) { setSaveError(error instanceof Error ? error.message : '作答尚未保存，请重试。') }
    finally { busyRef.current = false; setBusy(false) }
  }
  const cancelReview = () => {
    if (committingRef.current) return
    reviewRequest.current?.abort(); reviewRequest.current = undefined
    busyRef.current = false; setBusy(false)
  }
  const reviewAnswer = async () => {
    const pending = responsesRef.current[question.id]
    if (busyRef.current || pending?.status !== 'pending' || !sessionId || question.type === 'multiple-choice') return
    if (!pending.grading && !canReviewAnswer) return
    busyRef.current = true; setBusy(true); setSaveError('')
    const controller = new AbortController()
    reviewRequest.current = controller
    try {
      let grading = pending.grading
      if (!grading) {
        const result = await api.reviewExerciseAnswer({ questionId: question.id, type: question.type, answerUnit: question.answerUnit, prompt: question.prompt,
          answer: question.answer, acceptableAnswers: question.acceptableAnswers, userAnswer: pending.answer }, reviewModel, { signal: controller.signal })
        if (controller.signal.aborted || reviewRequest.current !== controller || positionRef.current !== index || responsesRef.current[question.id]?.answer !== pending.answer) return
        if (result.data.verdict === 'uncertain') {
          updateResponses({ ...responsesRef.current, [question.id]: { ...pending, reviewMessage: '暂时无法确定这份答案，仍保留待核对；可以继续答其他题。' } })
          return
        }
        grading = { ...gradingFor(result.data.verdict === 'correct', 'codex', result.data.explanation, result.data.correction), userAnswer: pending.answer, model: result.model }
        updateResponses({ ...responsesRef.current, [question.id]: { ...pending, grading } })
      }
      await commitGrading(grading)
    } catch (error) {
      if (reviewRequest.current === controller && !controller.signal.aborted) setSaveError(error instanceof Error ? error.message : '核对或保存失败，答案仍保留。')
    } finally {
      if (reviewRequest.current === controller) { reviewRequest.current = undefined; busyRef.current = false; setBusy(false) }
    }
  }
  const editPending = () => {
    if (committingRef.current) return
    cancelReview()
    const next = { ...responsesRef.current }; delete next[question.id]
    updateResponses(next); setRevealed(false); setSaveError('')
  }
  const goTo = (next: number) => {
    cancelReview(); positionRef.current = next
    const nextResponse = responsesRef.current[set.questions[next].id]
    setIndex(next); setAnswer(nextResponse?.answer ?? ''); setRevealed(Boolean(nextResponse)); setSummary(false); setSaveError('')
  }
  const advance = async () => {
    if (busyRef.current || positionRef.current !== index) return
    busyRef.current = true; setBusy(true); setSaveError('')
    try {
      const next = set.questions.findIndex((item, i) => i > index && !responsesRef.current[item.id])
      const anyUnanswered = set.questions.findIndex((item) => !responsesRef.current[item.id])
      if (next >= 0 || anyUnanswered >= 0) { goTo(next >= 0 ? next : anyUnanswered); return }
      if (Object.values(responsesRef.current).some((item) => item.status === 'pending')) { setSummary(true); return }
      const finalOutcomes = set.questions.map((item) => responsesRef.current[item.id].status === 'correct')
      const finalScore = Math.round(finalOutcomes.filter(Boolean).length / set.questions.length * 100)
      const nextPlacement = isScheduledDiagnostic && coverage.completionEligible ? await recordDiagnosticPlacement(set.questions, finalOutcomes) : undefined
      const completesTask = Boolean(taskId && (nextPlacement || (!isScheduledDiagnostic && finalScore >= 80 && coverage.completionEligible)))
      completedSession.current ??= await complete(finalScore / 100, completesTask)
      if (!completedSession.current) return
      await endPracticeProgress(set.id, 'completed')
      setPlacementReport(nextPlacement); setFinished(true)
    } catch (error) { setSaveError(error instanceof Error ? error.message : '结果尚未保存，请重试。') }
    finally { busyRef.current = false; setBusy(false) }
  }

  const saveAndReturn = async () => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setSaveError('')
    try {
      await savePracticeProgress(set.id, snapshot())
      await navigate(returnTo ?? `/units/${unit.id}`)
    } catch (error) { setSaveError(error instanceof Error ? error.message : '作答尚未保存，请重试后再返回。') }
    finally { busyRef.current = false; setBusy(false) }
  }

  if (summary && !finished) return <section className="practice-complete" aria-live="polite">
    <h2>作答已暂存，还有 {pendingCount} 题待核对</h2>
    <p>已判定 {resolved.length} 题，其中 {outcomes.filter(Boolean).length} 题正确；待核对 {pendingCount} 题，未答 {unansweredCount} 题。</p>
    <p>待核对答案没有记错，不计为课程达标或语法诊断结果。离开后可以继续这组题。</p>
    <button className="v2-button primary" type="button" onClick={() => goTo(Math.max(0, set.questions.findIndex((item) => responsesRef.current[item.id]?.status === 'pending')))}>回到待核对题</button>
    <button className="v2-button ghost" type="button" disabled={busy} onClick={() => void saveAndReturn()}>保存并返回{ returnLabel ?? '单元' }</button>
    {saveError || draftError ? <p role="alert">{saveError || draftError}</p> : null}
  </section>

  if (finished) {
    return (
      <section className="practice-complete" aria-live="polite">
        <span className="v2-kicker">练习结果</span>
        <strong>{score}%</strong>
        <h2>
          {set.scope === 'level' ? '同级综合复习已记录' : completesWeeklyTask
            ? '本次课程任务已完成'
            : score >= 80 && coverage.completionEligible
              ? '本次练习已完成'
              : score >= 80
                ? '本次练习已完成，课程任务尚未完成'
                : '已记录，建议再练一组'}
        </h2>
        <p>
          应用已自动记录 {formatSessionTime(elapsedSeconds)}、
          {outcomes.filter(Boolean).length}/{set.questions.length} 题正确。
          {set.scope === 'level' ? `${set.level} 同级综合复习，不关联课程任务` : coverage.reason}。
        </p>
        <details className="practice-covered-concepts">
          <summary>查看本次练到的结构</summary>
          <p>{[...new Set(set.questions.map((item) => readableGrammarSkillLabel(item.conceptKey ?? 'general-practice')))].join('、')}。</p>
        </details>
        {placementReport ? (
          <div className="diagnostic-result">
            <header>
              <span>这次练习建议的起点</span>
              <strong>{placementReport.level}</strong>
              <p>
                基于本次 {placementReport.total} 道语法题 · 可随时调整
              </p>
            </header>
            <dl>
              {placementReport.breakdown.map((band) => (
                <div key={band.level}>
                  <dt>{band.level}</dt>
                  <dd>
                    {band.correct}/{band.total}
                    <small>
                      {band.total
                        ? `${Math.round(band.accuracy * 100)}%`
                        : '未覆盖'}
                    </small>
                  </dd>
                </div>
              ))}
            </dl>
            <p>
              这只是语法起点参考，不代表听说读写的整体等级。
              {placementReport.recommendedWeek > 3
                ? `${courseLabel(3)}–${courseLabel(placementReport.recommendedWeek - 1)} 作为诊断免修，从${courseLabel(placementReport.recommendedWeek)}进入主线。`
                : '从课程 03 进入 A1 主线。'}
            </p>
          </div>
        ) : null}
        <div>
          {placementReport ? (
            <Link
              className="v2-button primary"
              to={`/units/grammar-week-${placementReport.recommendedWeek}?week=${placementReport.recommendedWeek}&task=task-w${placementReport.recommendedWeek}-grammar`}
            >
              进入建议起点{courseLabel(placementReport.recommendedWeek)}
            </Link>
          ) : continuation ? (
            <Link className="v2-button primary" to={continuation.to}>{continuation.actionLabel}</Link>
          ) : null}
          {!placementReport ? (
            <button
              className={`v2-button ${continuation ? 'ghost' : 'primary'}`}
              type="button"
              onClick={() => void onRestart()}
            >
              再练一组
            </button>
          ) : null}
          {!placementReport && onReturn ? (
            <button
              className="v2-button ghost"
              type="button"
              onClick={onReturn}
            >
              返回{returnLabel ?? '单元'}
            </button>
          ) : (
            <Link
              className="v2-button ghost"
              to={
                placementReport
                  ? '/curriculum'
                  : (returnTo ?? `/units/${unit.id}`)
              }
            >
              {placementReport
                ? '查看完整学习路径'
                : `返回${returnLabel ?? '单元'}`}
            </Link>
          )}
        </div>
      </section>
    )
  }

  return (
    <div className={`practice-runner${revealed ? ' is-reviewed' : ''}${longQuestion ? ' has-long-question' : ''}`}>
      <section className="practice-question-panel">
        <div className="question-progress">
          <span>
            题目 {index + 1} / {set.questions.length}
          </span>
          <span>
            {question.type === 'multiple-choice'
              ? '选择'
              : question.type === 'fill-blank'
                ? '填空'
                : '改写'}
          </span>
        </div>
        <div className="practice-question-copy" role={longQuestion ? 'region' : undefined} aria-label={longQuestion ? '完整题目' : undefined} tabIndex={longQuestion ? 0 : undefined}>
          {longQuestion ? <><span className="practice-reading-label">完整题目 · 可在此滚动阅读</span><h2 lang="fr">{question.prompt}</h2></> : <PagedText as="h2" lang="fr" text={question.prompt} label="题目" budget={180} lineBreakWeight={40} />}
        </div>
        <div className="practice-answer-workspace">
        {revealed ? (
          <div className="practice-submitted-answer">
            <span>你的答案</span>
            <p lang="fr" tabIndex={answer.length > 180 ? 0 : undefined}>{answer}</p>
          </div>
        ) : question.type === 'multiple-choice' ? (
          <div
            className="answer-options"
            role="radiogroup"
            aria-label="答案选项"
          >
            {displayExerciseOptions(question.options, set.id, question.id).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={answer === option}
                disabled={revealed || busy}
                className={answer === option ? 'is-selected' : ''}
                onClick={() => setAnswer(option)}
              >
                {option}
              </button>
            ))}
          </div>
        ) : question.type === 'fill-blank' ? (
          <label className="answer-field">
            填写空格中的法语
            {question.answer.length > 100 ? <textarea
              lang="fr"
              autoComplete="off"
              rows={4}
              value={answer}
              disabled={revealed || busy}
              onChange={(event) => setAnswer(event.target.value)}
            /> : <input
              lang="fr"
              autoComplete="off"
              value={answer}
              disabled={revealed || busy}
              onChange={(event) => setAnswer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submit()
              }}
            />}
          </label>
        ) : (
          <label className="answer-field">
            写出完整改写句
            <textarea
              lang="fr"
              rows={4}
              value={answer}
              disabled={revealed || busy}
              onChange={(event) => setAnswer(event.target.value)}
            />
          </label>
        )}
        {!revealed ? (
          <button
            className="v2-button primary"
            type="button"
            disabled={!answer.trim() || !sessionId || busy}
            onClick={() => void submit()}
          >
            {sessionId ? '提交答案' : '正在开始计时…'}
          </button>
        ) : response?.status === 'pending' ? (
          <div className="answer-feedback is-pending" aria-live="polite"><span>{busy ? committing ? '正在保存…' : '正在用 Codex 核对…' : '这份答案尚未核对'}</span>
            <p>{busy ? '请稍候，结果保存前不会记分。' : response.reviewMessage ?? '与参考答案不同不等于法语错误；可以暂存并继续后面的题。'}</p>
            {!busy && canReviewAnswer && !response.grading ? <p>点击核对会将本题及本次答案发送给 Codex。</p> : !busy && !response.grading ? <p>单题核对暂不可用，已保留答案；其他题仍可离线继续。</p> : null}
            <div className="practice-pending-actions">
              {response.grading ? <button className="v2-button ghost" type="button" disabled={busy || !sessionId} onClick={() => void reviewAnswer()}>重试保存核对结果</button> : canReviewAnswer ? <button className="v2-button ghost" type="button" disabled={busy || !sessionId} onClick={() => void reviewAnswer()}>用 Codex 核对</button> : null}
              {busy ? <button className="v2-button ghost" type="button" disabled={committing} onClick={cancelReview}>取消核对</button> : null}
              <button className="v2-button ghost" type="button" disabled={committing} onClick={editPending}>修改这份答案</button>
              <button className="v2-button primary" type="button" disabled={busy} onClick={() => void advance()}>{unansweredCount > 0 ? '暂存，继续答题' : '查看暂存结果'}</button>
            </div>
          </div>
        ) : (
          <div
            className={`answer-feedback ${(response?.status === 'correct') ? 'is-correct' : 'is-wrong'}`}
          >
            <span>{(response?.status === 'correct') ? '正确' : '需要修正'}</span>
            <PagedText continuous text={[
              response?.status !== 'correct' ? `一种参考表达：${response?.grading?.correction ?? question.answer}` : '',
              response?.grading?.explanation ?? question.explanation,
              question.retestErrorId
                ? response?.status === 'correct' ? '这条到期错误已通过复测并关闭，待巩固错误同步减少。' : '原错误仍保留，下一次复测已延后 3 天；不会重复新增同一条错误。'
                : response?.status !== 'correct' ? '这次错答已自动写入错误日志，并安排延迟复测。' : '',
            ].filter(Boolean).join('\n')} label="题目反馈" budget={240} lineBreakWeight={25} />
            <button
              className="v2-button primary"
              type="button"
              disabled={busy}
              onClick={() => void advance()}
            >
              {unansweredCount > 0 ? '下一题' : '查看结果'}
            </button>
          </div>
        )}
        </div>
      </section>
      {(saveError || draftError) && <p role="alert">{saveError || draftError}</p>}
      <aside className="practice-live-panel" aria-label="本次练习记录">
        <div className="practice-exit-actions">
          <button type="button" className="v2-button ghost" disabled={busy || ending} onClick={() => void saveAndReturn()}>保存并返回{returnLabel ?? '本课'}</button>
          <button type="button" className="v2-button ghost" disabled={busy || ending} onClick={() => setConfirmEnd(true)}>结束本组并重新选题</button>
        </div>
        <span>已用时</span>
        <strong>{formatSessionTime(elapsedSeconds)}</strong>
        <dl>
          <div>
            <dt>已作答</dt>
            <dd>
              {Object.keys(responses).length}/{set.questions.length}
            </dd>
          </div>
          <div>
            <dt>已判定题正确率</dt>
            <dd>
              {outcomes.length ? score : '—'}
              {outcomes.length ? '%' : ''}
            </dd>
          </div>
          <div><dt>待核对</dt><dd>{pendingCount}</dd></div>
          <div>
            <dt>生成方式</dt>
            <dd>
              {set.generator === 'local'
                ? '本地题库'
                : set.generator === 'hybrid'
                  ? `${set.model?.startsWith('gpt-') ? 'Codex' : 'DeepSeek'} 生成 · 本地补题`
                  : set.generator === 'codex' ? 'Codex 生成' : 'DeepSeek 生成'}
              {set.reviewModel ? ' · 已检查格式与一致性' : ''}
            </dd>
          </div>
        </dl>
      </aside>
      {confirmEnd ? <div className="practice-end-backdrop">
        <div className="practice-end-dialog" role="dialog" aria-modal="true" aria-labelledby="practice-end-title" aria-describedby="practice-end-description" ref={endDialogRef} onKeyDown={(event) => {
          if (event.key === 'Escape' && !ending) { event.preventDefault(); setConfirmEnd(false) }
        }}>
          <h2 id="practice-end-title">结束本组练习？</h2>
          <p id="practice-end-description">已提交的作答记录会保留；本组续练状态和未提交草稿将清除，之后无法从这里继续本组。暂时离开请取消，再选择“保存并返回”。</p>
          <div><button type="button" className="v2-button ghost" disabled={ending} onClick={() => setConfirmEnd(false)}>取消，继续本组</button>
            <button type="button" className="v2-button primary" disabled={ending} onClick={() => {
              setEnding(true)
              void onRestart().finally(() => { setEnding(false); setConfirmEnd(false) })
            }}>{ending ? '正在结束…' : '确认结束并重新选题'}</button></div>
        </div>
      </div> : null}
    </div>
  )
}

interface PracticeLaunchState {
  questionCount?: number
  sourceText: string
  autoGenerate: boolean
  preferredMode: 'local' | 'ai'
  focusErrorIds: string[]
  focusLabel?: string
  includeNotDue: boolean
  returnTo?: string
  returnLabel?: string
  returnByHistory: boolean
}

function practiceLaunchState(value: unknown): PracticeLaunchState {
  if (!value || typeof value !== 'object')
    return {
      sourceText: '',
      autoGenerate: false,
      preferredMode: 'local',
      focusErrorIds: [],
      includeNotDue: false,
      returnByHistory: false,
    }
  const state = value as Record<string, unknown>
  return {
    questionCount: typeof state.questionCount === 'number' && [6, 25, 50, 75].includes(state.questionCount) ? state.questionCount : undefined,
    sourceText: typeof state.sourceText === 'string' ? state.sourceText : '',
    autoGenerate: state.autoGenerate === true,
    preferredMode: state.preferredMode === 'ai' ? 'ai' : 'local',
    focusErrorIds: Array.isArray(state.focusErrorIds)
      ? state.focusErrorIds.filter((id): id is string => typeof id === 'string')
      : [],
    focusLabel:
      typeof state.focusLabel === 'string' ? state.focusLabel : undefined,
    includeNotDue: state.includeNotDue === true,
    returnTo:
      typeof state.returnTo === 'string' && state.returnTo.startsWith('/')
        ? state.returnTo
        : undefined,
    returnLabel:
      typeof state.returnLabel === 'string' ? state.returnLabel : undefined,
    returnByHistory: state.returnByHistory === true,
  }
}

export function PracticePage() {
  const location = useLocation()
  const { unitId } = useParams()
  const [searchParams] = useSearchParams()
  return (
    <PracticePageContent
      key={`${location.key}:${unitId ?? 'tasks'}:${searchParams.get('task') ?? ''}:${searchParams.get('start') ?? ''}`}
    />
  )
}

function PracticePageContent() {
  const { unitId } = useParams()
  const [searchParams] = useSearchParams()
  const requestedTaskId = searchParams.get('task') ?? undefined
  const unit = studyUnitById(unitId)
  const location = useLocation()
  const navigate = useNavigate()
  const launch = useMemo(
    () => ({
      ...practiceLaunchState(location.state),
      autoGenerate:
        searchParams.get('start') === '1' ||
        practiceLaunchState(location.state).autoGenerate,
    }),
    [location.state, searchParams],
  )
  const draftKey = practiceDraftKey(
    location.pathname,
    location.search,
    launch.focusErrorIds,
  )
  const contextKey = practiceContextKey(unit?.id ?? '', requestedTaskId ?? (unit ? practiceTaskIdForUnit(unit) : undefined), launch.focusErrorIds)
  const [set, setSet] = useState<ExerciseSet | undefined>()
  const [initialDraft, setInitialDraft] = useState<PracticeProgressV2 & { set: ExerciseSet }>()
  const [restoring, setRestoring] = useState(Boolean(unit))
  const [restoreError, setRestoreError] = useState('')
  const [restoreAttempt, setRestoreAttempt] = useState(0)
  const [sourceText, setSourceText] = useState(launch.sourceText)
  const [questionCount, setQuestionCount] = useState(launch.questionCount ?? 25)
  const [scope, setScope] = useState<PracticeScope>('unit')
  const lessonContext = unit && exerciseLessonContextFor(unit, scope)
  const durationMinutes = questionCount === 6 ? 15 : questionCount
  const selectedCount = unit?.level === 'diagnostic' ? 8 : questionCount
  const capacity = useMemo(() => unit ? localPracticeCapacity(unit, scope) : undefined, [scope, unit])
  const levelCapacity = useMemo(() => unit ? localPracticeCapacity(unit, 'level') : undefined, [unit])
  const localAvailable = Boolean(capacity && selectedCount <= capacity.maxQuestionCount)
  const manager = practiceGenerationManager()
  const generation = useSyncExternalStore(manager.subscribe, () => manager.snapshot(contextKey))
  const hasGenerationHistory = Boolean(generation)
  const generatedSetId = generation?.status === 'saved' ? generation.resultSetId : undefined
  const [generationLoaded, setGenerationLoaded] = useState(false)
  const autoStarted = useRef(false)
  const [notice, setMessage] = useState('')
  const generating = generation?.status === 'running' || generation?.status === 'saving'
  const message = notice || (!generating ? generation?.message : '') || ''
  const savingGeneratedSet = generation?.status === 'saving'
  const generationProgress = generation?.message ?? ''
  const pendingSet = generation?.candidate
  const generationNeedsRetry = !set && !pendingSet && (generation?.status === 'failed' || generation?.status === 'interrupted')
  useEffect(() => {
    let current = true
    void manager.load(contextKey).then((saved) => {
      if (!current) return
      if (saved) {
        autoStarted.current = true
        setQuestionCount(saved.request.count)
        setScope(saved.request.scope)
        setSourceText(saved.request.sourceText)
      }
      setGenerationLoaded(true)
    }).catch(() => { if (current) { setRestoreError('无法读取本机出题恢复记录。已有题组保留，未开始新请求。'); setRestoring(false) } })
    return () => { current = false }
  }, [contextKey, manager, restoreAttempt])
  const [aiStatusAttempt, setAIStatusAttempt] = useState(0)
  const aiStatus = useLiveQuery(
    async () => api.aiStatus().catch(() => null),
    [aiStatusAttempt],
    undefined,
  )
  const preference = useLiveQuery(() => db.preferences.get('primary'))

  useEffect(() => {
    if (!unit || !generationLoaded) return
    let cancelled = false
    void restorePracticeProgress(unit.id, requestedTaskId ?? practiceTaskIdForUnit(unit), contextKey, readPracticeDraft(draftKey, unit.id), launch.focusErrorIds.length > 0)
      .then((saved) => {
        if (cancelled) return
        if (saved) { setInitialDraft({ ...practiceProgressV2(saved.set, saved.draft), set: saved.set }); setSet(saved.set) }
        setRestoring(false)
      }).catch(() => { if (!cancelled) { setRestoreError('无法读取本机续练进度。原题组和已保存的答案仍保留，未生成新题。'); setRestoring(false) } })
    return () => { cancelled = true }
  }, [contextKey, draftKey, generatedSetId, generationLoaded, launch.focusErrorIds.length, requestedTaskId, unit])
  const retryPendingSave = () => manager.retry(contextKey)

  const generate = useCallback(
    async (mode: 'local' | 'ai') => {
      if (!unit || pendingSet || generating) return
      const selectedPreference = await db.preferences.get('primary')
      if (mode === 'local' && !localAvailable) {
        setMessage(`当前范围离线最多可组成 ${capacity?.maxQuestionCount ?? 0} 道不同题；请选本地短练（含前置基础）、同级综合复习或 Codex。`)
        return
      }
      setMessage('')
      const request = { contextKey, unitId: unit.id, taskId: requestedTaskId ?? practiceTaskIdForUnit(unit), scope,
        count: selectedCount, mode, sourceText, focusErrorIds: [...launch.focusErrorIds], includeNotDue: launch.includeNotDue,
        reasoningEffort: validateCodexEffort(selectedPreference?.aiReasoningEffort) }
      await manager.start(request, async (signal, reportProgress) => {
        const learnerContext = await buildPracticeLearnerContext(
          unit,
          durationMinutes,
          db,
          {
            questionCount: selectedCount,
            scope,
            focusErrorIds: scope === 'level' ? [] : launch.focusErrorIds,
            includeNotDue: launch.includeNotDue,
          },
        )
        signal.throwIfAborted()
        let generator: ExerciseSet['generator'] = 'local'
        let generated
        let sourceNotice = ''
        if (mode === 'ai') {
          try {
            const aiGenerated = await api.generateExercise(
              unit,
              sourceText,
              learnerContext,
              selectedPreference?.aiModel,
              {
                signal,
                reasoningEffort: request.reasoningEffort,
                onProgress: (progress) => reportProgress(generationStatus(progress)),
              },
            )
            generated = aiGenerated
            if (aiGenerated.localReplacementCount) {
              generator = 'hybrid'
              sourceNotice = `${learnerContext.targetQuestionCount - aiGenerated.localReplacementCount} 道 AI 题 + ${aiGenerated.localReplacementCount} 道本地替补。`
            } else {
              generator = 'codex'
              if (aiGenerated.aiRepairedQuestionCount) {
                sourceNotice = `其中 ${aiGenerated.aiRepairedQuestionCount} 道题曾修改。`
              }
            }
          } catch (error) {
            if (signal.aborted) throw error
            throw new Error(`Codex 未能完成选定的 ${selectedCount} 题，题数和级别保持不变，未保存不完整题组。${error instanceof Error ? error.message : ''}`, { cause: error })
          }
        } else {
          generated = generateLocalExercise(unit, learnerContext)
        }
        signal.throwIfAborted()
        if (generated.questions.length !== selectedCount) throw new Error(`需要完整的 ${selectedCount} 题，本次返回 ${generated.questions.length} 题，未保存。`)
        const scheduledTaskId = scope === 'level' || launch.focusErrorIds.length
          ? undefined
          : requestedTaskId ?? practiceTaskIdForUnit(unit)
        const scheduledTask = scheduledTaskId
          ? await db.tasks.get(scheduledTaskId)
          : undefined
        const expectedCategory = practiceTaskCategoryForUnit(unit)
        const exerciseSet: ExerciseSet = {
          ...generated,
          scope,
          title: scope === 'level' ? `${unit.level} 同级综合复习 · ${selectedCount} 题` : generated.title,
          id: createId('set'),
          unitId: unit.id,
          taskId:
            unit.kind === 'grammar' &&
            scheduledTask?.status !== 'completed' &&
            scheduledTask?.category === expectedCategory &&
            unit.weekIds.includes(scheduledTask.weekId)
              ? scheduledTask.id
              : undefined,
          level: unit.level,
          generator,
          durationMinutes: generated.durationMinutes ?? durationMinutes,
          learnerContextHash:
            generated.learnerContextHash ?? learnerContext.contextHash,
          generationReason:
            generated.generationReason ?? learnerContext.generationReason,
          createdAt: new Date().toISOString(),
        }
        signal.throwIfAborted()
        exerciseSet.updatedAt = exerciseSet.createdAt
        exerciseSet.practiceState = 'active'
        exerciseSet.draft = { version: 1, contextKey, index: 0, answer: '', outcomes: [], revealed: false, elapsedSeconds: 0, updatedAt: new Date().toISOString() }
        return { set: exerciseSet, sourceNotice }
      })
    },
    [capacity, contextKey, durationMinutes, generating, launch, localAvailable, manager, pendingSet, requestedTaskId, scope, selectedCount, sourceText, unit],
  )

  useEffect(() => {
    if (
      restoring || restoreError ||
      !generationLoaded ||
      hasGenerationHistory ||
      set ||
      !launch.autoGenerate ||
      Boolean(launch.sourceText.trim()) ||
      autoStarted.current ||
      !unit ||
      (launch.preferredMode === 'ai' && aiStatus === undefined)
    )
      return
    if (launch.preferredMode === 'ai' && (!aiStatus?.configured || !aiStatus.reachable)) return
    autoStarted.current = true
    // Schedule an authorized launch after the entry view commits. StrictMode or
    // navigation can cancel this not-yet-started launch; an actual job belongs to the manager.
    const timer = window.setTimeout(() => { void generate(launch.preferredMode) }, 0)
    return () => { window.clearTimeout(timer); autoStarted.current = false }
  }, [aiStatus, generate, generationLoaded, hasGenerationHistory, launch.autoGenerate, launch.preferredMode, launch.sourceText, restoreError, restoring, set, unit])

  if (unitId && !unit) return <Navigate to="/resources" replace />
  if (!unit) return null
  if (restoreError) return <section className="practice-recovery-error">
    <h1>未能恢复本课练习</h1><p role="alert">{restoreError}</p>
    <div><button className="v2-button primary" type="button" onClick={() => {
      autoStarted.current = true
      setRestoreError(''); setRestoring(true); setGenerationLoaded(false); setRestoreAttempt((attempt) => attempt + 1)
    }}>重新读取续练进度</button><Link className="v2-button ghost" to={launch.returnTo ?? `/units/${unit.id}`}>返回{launch.returnLabel ?? '本课'}</Link></div>
  </section>
  if (restoring) return <p role="status">{restoreError || '正在读取本机续练进度…'}</p>

  return (
    <div className="v2-page practice-page">
      <header className="v2-page-header compact">
        <div>
          {launch.returnByHistory ? (
            <button
              className="v2-back v2-back-button"
              type="button"
              onClick={() => navigate(-1)}
            >
              ← {launch.returnLabel ?? '单元'}
            </button>
          ) : (
            <Link
              className="v2-back"
              to={launch.returnTo ?? `/units/${unit.id}`}
            >
              ← {launch.returnLabel ?? '单元'}
            </Link>
          )}
          <span className="v2-kicker">
            {levelLabel(unit.level)} · {STUDY_UNIT_KIND_LABELS[unit.kind]}
          </span>
          <h1>
            {launch.focusErrorIds.length
              ? '语法错题定向练习'
              : unit.title}
          </h1>
        </div>
        <span
          className={`ai-state ${!generationNeedsRetry && aiStatus?.configured && aiStatus.reachable ? 'is-ready' : ''}`}
        >
          {generationNeedsRetry ? '出题未完成' : aiStatus === undefined
            ? '检查可选模型…'
            : aiStatus?.configured && aiStatus.reachable
              ? '可选 AI 辅助已就绪'
              : '可选 AI 未就绪'}
        </span>
      </header>
      {message && !generationNeedsRetry ? (
        <p className="inline-notice" role="status">
          {message}
        </p>
      ) : null}
      {launch.focusLabel && launch.focusErrorIds.length ? (
        <p className="targeted-practice-banner">
          <strong>定向修复：</strong>
          {launch.focusLabel}
          。题目优先练相关结构，必要时包含本级基础回顾；未到期原错题的答案不会提前显示，原记录也不会因此关闭。
        </p>
      ) : null}
      {!set ? (
        <section className="practice-setup">
          <div>
            <h2>{pendingSet ? '保存这组练习' : generationNeedsRetry ? '这次出题未完成' : unit.level === 'diagnostic' ? '找一个合适的语法起点' : '设置这次练习'}</h2>
            {generationNeedsRetry ? <div className="practice-generation-failure" role="alert">
              <p>{message}</p>
              <p>范围、题数和短段已保留。检查下方选择后可重新生成，也可以改选本地短练。</p>
            </div> : <p>
              {pendingSet ? '范围与题量已保留。若要重新选题，请先放弃这份未保存题组。' : unit.level === 'diagnostic'
                ? '8 道语法题帮助选择从哪一课开始。它是可调整的参考，不代表听说读写的整体等级。'
                : '先选练习范围和题数。每题作答后查看解释，错题会留到之后复习。'}
            </p>}
            {unit.level !== 'diagnostic' ? (
              <fieldset className="practice-duration">
                <legend>练习范围</legend>
                <button type="button" disabled={generating || Boolean(pendingSet)} aria-pressed={scope === 'unit'} className={scope === 'unit' ? 'is-active' : ''} onClick={() => setScope('unit')}>本课精练</button>
                <button type="button" disabled={generating || Boolean(pendingSet)} aria-pressed={scope === 'level'} className={scope === 'level' ? 'is-active' : ''} onClick={() => setScope('level')}>{unit.level} 同级综合复习</button>
              </fieldset>
            ) : null}
            <fieldset className="practice-duration">
              <legend>练习规模</legend>
              {(unit.level === 'diagnostic' ? [8] : [6, 25, 50, 75]).map((count) => (
                <button key={count} type="button" disabled={generating || Boolean(pendingSet)} aria-pressed={selectedCount === count}
                  className={selectedCount === count ? 'is-active' : ''} onClick={() => setQuestionCount(count)}>
                  <strong>{count} 道题</strong>
                  <small>{count === 8 ? '可选语法起点' : count === 6 ? (scope === 'unit' ? '短练 · 本地含前置基础' : '短练') : '正式练习'}</small>
                  <span>{count <= (capacity?.maxQuestionCount ?? 0) ? '离线可用' : '此范围需 Codex'}</span>
                </button>
              ))}
            </fieldset>
            <section className="practice-start-options" aria-label="开始当前选择">
              <h3>{unit.level === 'diagnostic' ? '语法起点' : scope === 'unit' ? '本课精练' : `${unit.level} 同级综合复习`} · {selectedCount} 题</h3>
              <p className="practice-capacity-note">
                {unit.level === 'diagnostic'
                  ? '8 道起步题覆盖不同难度，帮助选择语法起点，不是正式等级测评。'
                  : scope === 'level'
                  ? `${unit.level} 本级离线题 ${levelCapacity?.uniqueQuestionCount ?? 0} 道，不纳入相邻级别，不关联课程任务。`
                  : !/^grammar-week-\d+$/u.test(unit.id)
                  ? `本地练习结合本级及较低级别基础题，最多 ${capacity?.maxQuestionCount ?? 0} 道不同题；未按课程先后限定。`
                  : `本地练习含前置基础：本课相关题 ${capacity?.relevantQuestionCount ?? 0} 道，可包含此前课程和较低级别内容，不纳入后续课程题目；最多 ${capacity?.maxQuestionCount ?? 0} 道不同题。Codex 本课题仅围绕本课目标。`}
              </p>
              {!localAvailable ? <p className="practice-local-unavailable">
                当前范围本地最多 {capacity?.maxQuestionCount ?? 0} 题，不能组成所选的 {selectedCount} 题。{aiStatus?.configured && aiStatus.reachable ? '可使用 Codex，或在上方改选范围、题量。' : '可在上方改选范围、题量。'}
              </p> : null}
              {!pendingSet ? <div className="practice-generation-actions">
                {localAvailable ? <button
                  className="v2-button primary"
                  type="button"
                  disabled={generating || Boolean(pendingSet)}
                  onClick={() => void generate('local')}
                >
                  {`开始 ${selectedCount} 道本地练习${selectedCount === 6 && scope === 'unit' ? '（含前置基础）' : ''}`}
                </button> : null}
                {aiStatus?.configured && aiStatus.reachable ? (
                  <button
                    className={`v2-button ${localAvailable ? 'ghost' : 'primary'}`}
                    type="button"
                    disabled={
                      generating || Boolean(pendingSet) ||
                      (unit.kind !== 'grammar' && sourceText.trim().length < 40)
                    }
                    onClick={() => void generate('ai')}
                  >
                    {generationNeedsRetry ? '重新用 Codex 生成' : '使用 Codex 生成'} {selectedCount} 题
                  </button>
                ) : null}
              </div> : null}
              {!pendingSet && aiStatus === undefined ? <p className="practice-ai-availability">正在检查可选 Codex。不会自动开始练习或更改选择。</p>
                : !pendingSet && (!aiStatus?.configured || !aiStatus.reachable) ? <p className="practice-ai-availability">
                  {aiStatus?.configured ? 'Codex 暂时无法连接。' : 'Codex 尚未配置。'}
                  可到 <Link to="/settings">设置</Link> 检查；也可在上方选择本地可用的题量和范围。
                </p> : null}
            </section>
            {pendingSet && !generating ? <div role="group" aria-label="待保存题组">
              <p>{generation?.durable ? '完整题组已保存在本机恢复记录中；换页或重开 App 后可重试保存，不会重新出题。' : '本机恢复记录尚未保存；可以在 App 内换页，关闭前请先重试保存。'}</p>
              <button type="button" className="v2-button primary" onClick={() => void retryPendingSave()}>重试保存</button>
              <button type="button" className="v2-button ghost" onClick={() => {
                void manager.discard(contextKey).then(() => setMessage('已放弃这份未保存题组，原有学习记录保持不变。'))
              }}>放弃未保存题组</button>
            </div> : null}
            {!pendingSet && aiStatus !== undefined && (!aiStatus?.configured || !aiStatus.reachable) ? <button type="button" onClick={() => setAIStatusAttempt((attempt) => attempt + 1)}>重新检查 Codex 连接</button> : null}
            {generating ? <div role="status"><p>{generationProgress}</p><p>在 App 内换页会继续出题并保存。退出 App 会中断未完成的生成，重开后由你决定是否重新生成。</p><button type="button" className="v2-button ghost" disabled={savingGeneratedSet} onClick={() => void manager.cancel(contextKey)}>取消生成</button></div> : null}

          </div>
          <aside>
            {unit.kind !== 'grammar' || launch.sourceText.trim() ? (
              <details className="practice-source-preview">
                <summary>本次短段 · {sourceText.length} 字符 · 仅用于 AI</summary>
                <label>
                  查看或编辑本次短段
                  <textarea
                    lang="fr"
                    value={sourceText}
                    disabled={generating || Boolean(pendingSet)}
                    onChange={(event) => setSourceText(event.target.value)}
                    placeholder="可清空或修改。只有点击 Codex 生成时才会发送。"
                  />
                </label>
              </details>
            ) : null}
            <span>{scope === 'level' ? `${unit.level} 综合复习范围` : '本单元能力'}</span>
            {scope === 'level' ? <p>在当前级别内轮换多种语法结构；不关联任何课程任务。</p> : <ul>
              {unit.concepts.map((concept) => (
                <li key={concept}>{concept}</li>
              ))}
            </ul>}
            {lessonContext ? <p>点击 Codex 生成时，会发送《{lessonContext.title}》的原文、讲解和易错提醒{sourceText.trim() ? '及本次短段' : ''}。</p> : null}
            <details>
              <summary>练习如何选择与判分</summary>
              <p>优先轮换近期没练过的题目，并穿插需要巩固的错题。本地题按指定句式和列明变体判分，并提供中文解释。</p>
            </details>
          </aside>
        </section>
      ) : (
        <>
          <details className="practice-generation-reason">
            <summary>为什么是这组题</summary>
            <p>{set.generationReason}</p>
          </details>
          <PracticeRunner
            key={set.id}
            set={set}
            unit={unit}
            draftKey={draftKey}
            contextKey={contextKey}
            initialDraft={initialDraft}
            answerReviewEnabled={Boolean(aiStatus?.answerReviewEnabled && aiStatus.configured && aiStatus.reachable)}
            reviewModel={set.reviewModel ?? set.model ?? preference?.aiModel}
            onRestart={() => endPracticeProgress(set.id, 'dismissed').then(async () => { await manager.discard(contextKey); autoStarted.current = true; clearPracticeDraft(draftKey); setSet(undefined); setInitialDraft(undefined); setMessage('') }).catch(() => setMessage('未能保存结束状态，请稍后重试；已有作答记录仍保留。'))}
            onReturn={launch.returnByHistory ? () => navigate(-1) : undefined}
            returnTo={launch.returnTo}
            returnLabel={launch.returnLabel}
          />
        </>
      )}
    </div>
  )
}
