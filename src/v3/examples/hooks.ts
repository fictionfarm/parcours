import { useCallback, useEffect, useState } from 'react'
import type { ExampleState } from '@/learn/examples.mjs'
import { examplesApi } from '../api'

export const exampleError = (reason: unknown) => reason instanceof Error ? reason.message : '例句没有保存上，请重试。'
/** Refresh due counts and the local day while this screen remains open. */
export function useExampleClock() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const update = () => { if (document.visibilityState !== 'hidden') setNow(Date.now()) }
    const timer = window.setInterval(update, 60_000)
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update); document.removeEventListener('visibilitychange', update) }
  }, [])
  return now
}
export function useExamples(enabled = true) {
  const [state, setState] = useState<ExampleState>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const reload = useCallback(() => setRevision((n) => n + 1), [])
  useEffect(() => {
    if (!enabled) return
    let alive = true
    void examplesApi.list().then((value) => { if (alive) { setState(value); setError('') } })
      .catch((reason) => { if (alive) setError(exampleError(reason)) })
    return () => { alive = false }
  }, [enabled, revision])
  useEffect(() => {
    if (!enabled) return
    window.addEventListener('parcours:examples-changed', reload)
    return () => window.removeEventListener('parcours:examples-changed', reload)
  }, [enabled, reload])
  return { state, error, reload }
}
