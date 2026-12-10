import type { Player } from './player'

/** Short pronunciation/replay buttons share the shell's element as well. */
export interface SpeechAudio {
  play: () => Promise<void>
  pause: () => void
  onended: (() => void) | null
  onerror: (() => void) | null
}
export function createSpeechAudio(player: Player, src: string, title: string): SpeechAudio {
  const key = `speech-${crypto.randomUUID()}`
  const handle: SpeechAudio = {
    onended: null, onerror: null,
    async play() {
      await player.play({ src, title, key, onEnded: () => handle.onended?.(), onError: () => handle.onerror?.(), onInterrupted: () => handle.onended?.() })
      const state = player.getSnapshot()
      if (state.source?.key !== key) throw new DOMException('Playback replaced', 'AbortError')
      if (state.error) throw new Error(state.error)
    },
    pause: () => player.release(key),
  }
  return handle
}
