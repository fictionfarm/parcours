import { useEffect, useState } from 'react'
import { audioAnalysisApi, type AudioAnalysisStatus } from '../api'

export type AudioAnalysisStatusState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; data: AudioAnalysisStatus }
  | { state: 'unknown' }

/** Checks whether a Gemini API key is present locally (no network call to Google). */
export function useAudioAnalysisStatus(enabled = true): AudioAnalysisStatusState {
  const [result, setResult] = useState<Exclude<AudioAnalysisStatusState, { state: 'idle' | 'loading' }>>()
  const [refreshTick, setRefreshTick] = useState(0)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    audioAnalysisApi.status(controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResult({ state: 'ready', data }) })
      .catch(() => { if (!controller.signal.aborted) setResult((current) => current ?? { state: 'unknown' }) })
    return () => controller.abort()
  }, [enabled, refreshTick])

  useEffect(() => {
    if (!enabled) return
    const refresh = () => setRefreshTick((count) => count + 1)
    window.addEventListener('parcours:audio-status-changed', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('parcours:audio-status-changed', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [enabled])

  if (!enabled) return { state: 'idle' }
  return result ?? { state: 'loading' }
}
