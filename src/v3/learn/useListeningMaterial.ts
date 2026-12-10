import { useEffect, useState } from 'react'
import { listeningApi } from '../api'
import type { BlindListening } from './listening'

export function useListeningMaterial(enabled: boolean, sourceId?: string, revision = '', activityId?: string, episodeId?: string) {
  const [attempt, setAttempt] = useState(0)
  const key = `${sourceId ?? 'daily'}:${episodeId ?? ''}:${revision}:${attempt}`
  const [loaded, setLoaded] = useState<{ key: string; material?: BlindListening; error?: string }>()
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    // Without a chosen episode the call keeps its three arguments, as before.
    const request = episodeId ? listeningApi.next(sourceId, controller.signal, activityId, episodeId) : listeningApi.next(sourceId, controller.signal, activityId)
    request
      .then((material) => { if (!controller.signal.aborted) { setLoaded({ key, material }); if (activityId) window.dispatchEvent(new Event('parcours:learning-changed')) } })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setLoaded({ key, error: reason instanceof Error ? reason.message : 'RFI 暂时连不上，今天先精读。' }) })
    return () => controller.abort()
  }, [enabled, sourceId, key, activityId, episodeId])
  return { material: enabled && loaded?.key === key ? loaded.material : undefined,
    error: enabled && loaded?.key === key ? loaded.error : undefined, retry: () => setAttempt((value) => value + 1) }
}
