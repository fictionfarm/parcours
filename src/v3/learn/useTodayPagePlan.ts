import { useCallback, useEffect, useRef, useState } from 'react'
import { mainlineApi } from '../api'
import { useRecords } from './recordsContext'
import { useTodayPlan } from './useTodayPlan'
import { taskUrl } from './mainline'
import type { CoreLine } from '@/learn/coreSession.mjs'

/** Selection writes belong to Today and explicit start actions, never the sidebar. */
export function useTodayPagePlan() {
  const plan = useTodayPlan(), { reload, addMainlineEvent } = useRecords()
  const [error, setError] = useState<string>(), [busy, setBusy] = useState(false), [retry, setRetry] = useState(0)
  const running = useRef(false)
  const tried = useRef('')
  const model = plan.model
  const needsStart = Boolean(model?.current && !model.core)
  const needsCompletion = Boolean(model?.core?.complete && !plan.records?.mainline?.some((e) => e.type === 'core-complete' && e.sessionId === model.core?.sessionId))
  useEffect(() => {
    const key = `${model?.core?.sessionId ?? plan.today}:${model?.current?.bookId}:${model?.current?.unit}:${retry}:${needsCompletion}`
    if (!plan.ready || plan.error || (!needsStart && !needsCompletion) || !model?.current || !model.candidates || running.current || tried.current === key) return
    tried.current = key
    running.current = true
    const action = needsCompletion ? mainlineApi.sync()
      : mainlineApi.start({ sourceRef: model.current.sourceRef, candidates: model.candidates }).then((saved) => { addMainlineEvent?.(saved) })
    void action.then(() => reload())
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '核心一局没有保存上。'))
      .finally(() => { running.current = false })
  }, [needsStart, needsCompletion, model, reload, addMainlineEvent, retry, plan.today, plan.ready, plan.error])
  const startExtra = useCallback(async (line: CoreLine) => {
    if (!model?.current || !model.candidates || running.current) return undefined
    running.current = true; setBusy(true); setError(undefined)
    try {
      const saved = await mainlineApi.start({ mode: 'extra', line, sourceRef: model.current.sourceRef, candidates: model.candidates })
      // The session page freezes its queue on first render: it must already see this session,
      // or it falls back to fresh unit items and drops the due reviews (QA 21b).
      addMainlineEvent?.(saved)
      reload()
      const task = saved.tasks.find((t) => t.line === line)
      return task ? taskUrl(task) : undefined
    } catch (reason) { setError(reason instanceof Error ? reason.message : '加练没有保存上。'); return undefined }
    finally { running.current = false; setBusy(false) }
  }, [model, reload, addMainlineEvent])
  return { ...plan, error: plan.error ?? error, busy, startExtra, retry: () => { plan.retryContent?.(); setError(undefined); setRetry((n) => n + 1) } }
}
