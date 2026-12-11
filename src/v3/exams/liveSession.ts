// One conversation with the live examiner (Google Live API, server/liveExaminer.mjs) over a WebSocket.
// Transport only: the server fixes the model, the examiner's instruction and every setting in a single-use token;
// this file never sees the learner's key. Message shapes follow the docs read 2026-12-11 (api-reference/live):
// raw JSON is camelCase, the first message is `setup`, audio goes up as `realtimeInput.audio` (base64 16-bit PCM,
// 16 kHz) and comes down in `serverContent.modelTurn.parts[].inlineData` (24 kHz PCM).
//
// No fallback: when Google cannot be reached or ends the session, the state becomes `failed` with a fixed
// Chinese reason. Continuing the same session on Google (GoAway about every 10 minutes, one dropped connection)
// is not a fallback and is done here with the resumption handle.

export interface LiveTicket { token: string; url: string; setup: Record<string, unknown> }
export interface LiveTurn { role: 'examiner' | 'candidate'; text: string }
export type LiveState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'ended' | 'failed'

/** The part of WebSocket used here, so tests can stand in for it. */
export interface LiveSocket {
  binaryType: string
  readyState: number
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: ((event: { code?: number }) => void) | null
  onerror: ((event: unknown) => void) | null
  send(data: string): void
  close(code?: number): void
}

export interface LiveSessionOptions {
  /** Asks the server for a single-use token; `handle` continues the session a previous connection left. */
  ticket: (handle?: string) => Promise<LiveTicket>
  socket?: (url: string) => LiveSocket
  /** 24 kHz 16-bit PCM from the examiner. */
  onAudio: (pcm: Uint8Array) => void
  /** The learner spoke over the examiner: audio still queued must be dropped. */
  onInterrupted: () => void
  onState: (state: LiveState, message?: string) => void
  onTurns: (turns: LiveTurn[]) => void
  setupTimeoutMs?: number
}

export interface LiveSession {
  start(): void
  /** 16 kHz 16-bit PCM from the microphone; dropped while no connection is live. */
  sendAudio(pcm: Int16Array): void
  /** Ends the conversation and returns both sides as transcribed. */
  stop(): LiveTurn[]
  turns(): LiveTurn[]
}

export const LIVE_MESSAGES = {
  ticket: '考官没有接通，请稍后重试。',
  timeout: '连接 Google 超时，考官没有接通。可以重新连接。',
  refused: 'Google 没有接受这次考官会话，考官没有接通。可以重新连接。',
  setup: 'Google 不接受这次考官会话的设置，考官已断开。',
  policy: '考官连接被 Google 关闭：可能是超过 120 秒没有收到声音、凭证过期，或账户不能使用实时模型。可以重新连接。',
  busy: 'Google 实时服务暂时繁忙，或会话到了时限，考官已断开。可以重新连接。',
  limit: '考官会话到了时限，这一段没能续上。可以重新连接，考官会从头开始。',
  dropped: '和考官的连接断了，请检查网络后重新连接。',
} as const

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}
function fromBase64(text: string): Uint8Array | undefined {
  try {
    const binary = atob(text.replace(/\s+/gu, ''))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch { return undefined }
}
const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const clean = (turns: LiveTurn[]) => turns.map((turn) => ({ role: turn.role, text: turn.text.replace(/\s+/gu, ' ').trim() })).filter((turn) => turn.text)

export function createLiveSession(options: LiveSessionOptions): LiveSession {
  const open = options.socket ?? ((url: string) => new WebSocket(url) as unknown as LiveSocket)
  const turns: LiveTurn[] = []
  let socket: LiveSocket | undefined
  let state: LiveState = 'idle'
  let handle: string | undefined
  let generation = 0
  /** The examiner has been asked to open the oral; a continued session is not greeted again. */
  let greeted = false
  /** Google announced the end of this connection (GoAway). */
  let leaving = false
  /** Automatic reconnections since the examiner was last heard. */
  let retries = 0
  /** The examiner's current turn is still being spoken (no turnComplete or interruption yet). */
  let speaking = false

  const set = (next: LiveState, message?: string) => { state = next; options.onState(next, message) }
  const publish = () => options.onTurns(clean(turns))
  const fail = (message: string) => { generation += 1; socket = undefined; set('failed', message) }

  function examinerSaid(text: string) {
    const last = turns.at(-1)
    if (last?.role === 'examiner') last.text += text
    else turns.push({ role: 'examiner', text })
    speaking = true
    publish()
  }
  // The learner's words are transcribed apart from the audio and can arrive after the examiner has begun to answer:
  // such late words belong before that answer, not after it.
  function candidateSaid(text: string) {
    const last = turns.at(-1)
    if (last?.role === 'candidate') last.text += text
    else if (last && speaking) {
      const before = turns.at(-2)
      if (before?.role === 'candidate') before.text += text
      else turns.splice(turns.length - 1, 0, { role: 'candidate', text })
    } else turns.push({ role: 'candidate', text })
    publish()
  }

  function receive(ws: LiveSocket, message: Record<string, unknown>, ready: () => void) {
    if (message.setupComplete !== undefined) {
      ready()
      set('live')
      if (!greeted) {
        greeted = true
        // As the get-started guide does: a first text makes the examiner open the oral. It is not part of the transcript.
        ws.send(JSON.stringify({ realtimeInput: { text: 'Bonjour.' } }))
      }
    }
    const update = record(message.sessionResumptionUpdate)
    if (update && update.resumable === true && typeof update.newHandle === 'string' && update.newHandle) handle = update.newHandle
    if (message.goAway !== undefined) {
      leaving = true
      // With a handle the session moves to a new connection now; without one it waits for the close (a handle may still come).
      if (handle) { retire(ws); void connect(true) }
    }
    const content = record(message.serverContent)
    if (!content) return
    retries = 0
    if (content.interrupted === true) { speaking = false; options.onInterrupted() }
    const parts = record(content.modelTurn)?.parts
    for (const part of Array.isArray(parts) ? parts : []) {
      const inline = record(record(part)?.inlineData)
      if (!inline || typeof inline.data !== 'string' || (typeof inline.mimeType === 'string' && !inline.mimeType.startsWith('audio/pcm'))) continue
      const pcm = fromBase64(inline.data)
      if (pcm?.length) options.onAudio(pcm)
    }
    const heard = record(content.inputTranscription)?.text, said = record(content.outputTranscription)?.text
    if (typeof heard === 'string' && heard) candidateSaid(heard)
    if (typeof said === 'string' && said) examinerSaid(said)
    if (content.turnComplete === true) speaking = false
  }

  /** Lets go of a connection without treating its close as a failure. */
  function retire(ws: LiveSocket) {
    if (socket === ws) socket = undefined
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
    try { ws.close(1000) } catch { /* Already closed. */ }
  }

  function closed(code: number | undefined, wasReady: boolean, resuming: boolean) {
    if (!wasReady) {
      // A continuation that Google refused is not tried again with the same handle: the next start is a new oral.
      if (resuming) { handle = undefined; greeted = false; speaking = false }
      fail(resuming ? LIVE_MESSAGES.limit : code === 1007 ? LIVE_MESSAGES.setup : code === 1008 ? LIVE_MESSAGES.policy : LIVE_MESSAGES.refused)
      return
    }
    if (handle && code !== 1007 && (leaving || (code !== 1008 && retries < 1))) {
      if (!leaving) retries += 1
      void connect(true)
      return
    }
    fail(leaving ? LIVE_MESSAGES.limit : code === 1007 ? LIVE_MESSAGES.setup : code === 1008 ? LIVE_MESSAGES.policy : code === 1011 ? LIVE_MESSAGES.busy : LIVE_MESSAGES.dropped)
  }

  async function connect(resuming: boolean) {
    const mine = ++generation
    leaving = false
    set(resuming ? 'reconnecting' : 'connecting')
    let ticket: LiveTicket
    try { ticket = await options.ticket(resuming ? handle : undefined) } catch (error) {
      if (mine !== generation) return
      // The server's reasons are already fixed Chinese sentences (no key, quota, setting turned off…).
      fail(error instanceof Error && error.message ? error.message : LIVE_MESSAGES.ticket)
      return
    }
    if (mine !== generation) return
    let ws: LiveSocket
    try { ws = open(`${ticket.url}?access_token=${encodeURIComponent(ticket.token)}`) } catch { fail(LIVE_MESSAGES.dropped); return }
    socket = ws
    ws.binaryType = 'arraybuffer'
    let ready = false
    const timer = setTimeout(() => { if (socket === ws && !ready) { retire(ws); fail(LIVE_MESSAGES.timeout) } }, options.setupTimeoutMs ?? 15_000)
    ws.onopen = () => { ws.send(JSON.stringify({ setup: ticket.setup })) }
    ws.onmessage = (event) => {
      if (socket !== ws) return
      // The docs' own examples read both text and binary frames.
      let message: Record<string, unknown> | undefined
      try {
        const data = event.data
        const text = typeof data === 'string' ? data : data && typeof data === 'object' && 'byteLength' in data ? new TextDecoder().decode(data as ArrayBuffer) : ''
        message = record(JSON.parse(text))
      } catch { message = undefined }
      if (message) receive(ws, message, () => { ready = true; clearTimeout(timer) })
    }
    ws.onerror = () => { /* A close event follows and carries the reason. */ }
    ws.onclose = (event) => {
      clearTimeout(timer)
      if (socket !== ws) return
      socket = undefined
      closed(event.code, ready, resuming)
    }
  }

  return {
    start() {
      if (state === 'connecting' || state === 'live' || state === 'reconnecting' || state === 'ended') return
      retries = 0
      void connect(Boolean(handle))
    },
    sendAudio(pcm) {
      if (state !== 'live' || !socket || socket.readyState !== 1 || !pcm.length) return
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      socket.send(JSON.stringify({ realtimeInput: { audio: { data: toBase64(bytes), mimeType: 'audio/pcm;rate=16000' } } }))
    },
    stop() {
      generation += 1
      const ws = socket
      if (ws) {
        try { if (ws.readyState === 1) ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } })) } catch { /* Closing anyway. */ }
        retire(ws)
      }
      if (state !== 'ended') set('ended')
      return clean(turns)
    },
    turns: () => clean(turns),
  }
}
