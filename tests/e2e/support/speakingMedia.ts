export interface SpeakingMediaProbe {
  denied: boolean
  pending: boolean
  requests: number
  deniedRequests: number
  snapshot(): { contexts: number; tracks: number; urls: number }
  dispose(): Promise<void>
}

declare global {
  interface Window { __speakingMedia: SpeakingMediaProbe }
}

/** Runs inside the page. Keep native Web Audio; track every resource owned by this test. */
export function installSpeakingMedia() {
  const contexts = new Set<AudioContext>()
  const tracks = new Set<MediaStreamTrack>()
  const urls = new Set<string>()
  const pendingClose = new Set<Promise<void>>()
  const NativeAudioContext = window.AudioContext
  class TrackedAudioContext extends NativeAudioContext {
    constructor(options?: AudioContextOptions) { super(options); contexts.add(this) }
    override close(): Promise<void> {
      const closed = super.close()
      pendingClose.add(closed)
      void closed.finally(() => { if (this.state === 'closed') contexts.delete(this); pendingClose.delete(closed) }).catch(() => undefined)
      return closed
    }
  }
  window.AudioContext = TrackedAudioContext
  const createUrl = URL.createObjectURL.bind(URL)
  const revokeUrl = URL.revokeObjectURL.bind(URL)
  URL.createObjectURL = (blob) => { const url = createUrl(blob); urls.add(url); return url }
  URL.revokeObjectURL = (url) => { urls.delete(url); revokeUrl(url) }
  const probe: SpeakingMediaProbe = {
    denied: false, pending: false, requests: 0, deniedRequests: 0,
    snapshot: () => ({ contexts: contexts.size, tracks: tracks.size, urls: urls.size }),
    async dispose() {
      for (const track of tracks) track.stop()
      for (const context of contexts) if (context.state !== 'closed') void context.close().catch(() => undefined)
      await Promise.allSettled([...pendingClose])
      for (const url of urls) URL.revokeObjectURL(url)
    },
  }
  window.__speakingMedia = probe
  // Explicitly writable: a default non-writable property silently ignored the old denial override.
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, writable: true, value: async () => {
    probe.requests++
    if (probe.denied) { probe.deniedRequests++; throw new DOMException('Denied', 'NotAllowedError') }
    if (probe.pending) return new Promise<MediaStream>(() => { /* permission remains unanswered */ })
    const context = new AudioContext()
    try {
      await context.resume()
      const destination = context.createMediaStreamDestination()
      for (const track of destination.stream.getTracks()) {
        tracks.add(track)
        const stop = track.stop.bind(track)
        track.stop = () => {
          stop(); tracks.delete(track)
          if (context.state !== 'closed') void context.close().catch(() => undefined)
        }
      }
      return destination.stream
    } catch (error) { await context.close(); throw error }
  } })
  HTMLMediaElement.prototype.play = function () { queueMicrotask(() => this.dispatchEvent(new Event('ended'))); return Promise.resolve() }
  HTMLMediaElement.prototype.pause = function () { /* synthetic playback */ }
}
