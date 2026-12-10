import { frenchSpeech } from '../api'

/** At most one upcoming sentence. Blobs never leave this mounted shadowing session. */
export function createNextSpeech(speak = frenchSpeech) {
  let next: { text: string; speed: number; controller: AbortController; audio: Promise<Blob | undefined> } | undefined
  const clear = () => { next?.controller.abort(); next = undefined }
  return {
    clear,
    prefetch(text: string | undefined, speed: number) {
      if (!text || (next?.text === text && next.speed === speed)) return
      clear()
      const controller = new AbortController()
      next = { text, speed, controller, audio: speak(text, speed, controller.signal).catch(() => undefined) }
    },
    load: async (text: string, speed = 1, signal?: AbortSignal): Promise<Blob> => {
      const prepared = next
      next = undefined
      if (prepared?.text === text && prepared.speed === speed) {
        const cancel = () => prepared.controller.abort()
        signal?.addEventListener('abort', cancel, { once: true })
        try {
          if (signal?.aborted) cancel()
          const blob = await prepared.audio
          signal?.throwIfAborted()
          if (blob) return blob
        } finally { signal?.removeEventListener('abort', cancel) }
      } else prepared?.controller.abort()
      signal?.throwIfAborted()
      return speak(text, speed, signal)
    },
  }
}
