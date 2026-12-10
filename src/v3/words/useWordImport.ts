import { useEffect, useRef, useState } from 'react'
import type { ImportProgress, ImportReport } from '@/learn/words.mjs'
import { wordsApi } from '../api'
import { errorMessage } from './hooks'

interface ImportState {
  busy: boolean; progress?: ImportProgress; report?: ImportReport; error?: string; cancelled?: boolean
  retry: boolean; batches?: number[]
}
const initial: ImportState = { busy: false, retry: false }
const pendingBatches = (progress: ImportProgress | undefined, selected?: number[]) => {
  if (!progress) return selected
  const completed = new Set(progress.report.completedBatches ?? [])
  const pending = (selected ?? Array.from({ length: progress.totalBatches }, (_, index) => index + 1)).filter((batch) => !completed.has(batch))
  return [...new Set([...pending, ...(progress.report.failedBatches ?? []).map((failure) => failure.batch)])].sort((a, b) => a - b)
}

export function useWordImport() {
  const [state, setState] = useState<ImportState>(initial)
  const request = useRef<AbortController | null>(null)
  const csv = useRef('')
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])
  const run = async (file?: File, batches?: number[]) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    let progress: ImportProgress | undefined
    setState({ busy: true, retry: false })
    try {
      if (file) {
        if (!/\.csv$/iu.test(file.name)) throw new Error('只支持 CSV 文件（生词本导出的 .csv）。')
        if (file.size > 20_000_000) throw new Error('CSV 超过 20 MB，请分批导入。')
        csv.current = await file.text()
      }
      controller.signal.throwIfAborted()
      const report = await wordsApi.importFrhelper(csv.current, { signal: controller.signal, batches, onProgress: (next) => {
        progress = next
        if (request.current === controller && !controller.signal.aborted) setState({ busy: true, retry: false, progress: next, report: next.report })
      } })
      controller.signal.throwIfAborted()
      if (request.current === controller) setState({ busy: false, report, progress,
        retry: Boolean(report.failedBatches?.length), batches: report.failedBatches?.map((failure) => failure.batch) })
    } catch (reason) {
      if (request.current === controller) {
        const remaining = pendingBatches(progress, batches)
        setState({ busy: false, progress, report: progress?.report, cancelled: controller.signal.aborted,
          error: controller.signal.aborted ? undefined : errorMessage(reason), retry: Boolean(csv.current) && Boolean(progress || controller.signal.aborted) && (remaining === undefined || remaining.length > 0), batches: remaining })
      }
    } finally { if (request.current === controller) request.current = null }
  }
  return { ...state, start: (file: File) => run(file), retryImport: () => run(undefined, state.batches),
    cancel: () => request.current?.abort(), reset: () => { csv.current = ''; setState(initial) } }
}
