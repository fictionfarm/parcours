import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveSession, LIVE_MESSAGES, type LiveSocket, type LiveState, type LiveTicket, type LiveTurn } from './liveSession'
import { floatToPcm16, pcm16ToFloat } from './liveAudio'

// A stand-in for the WebSocket: nothing here goes on the network. Tokens, handles and sentences are invented.
class FakeSocket implements LiveSocket {
  binaryType = ''; readyState = 0; sent: Record<string, unknown>[] = []; closedWith: number | undefined
  onopen: LiveSocket['onopen'] = null; onmessage: LiveSocket['onmessage'] = null; onclose: LiveSocket['onclose'] = null; onerror: LiveSocket['onerror'] = null
  constructor(readonly url: string) {}
  send(data: string) { this.sent.push(JSON.parse(data) as Record<string, unknown>) }
  close(code?: number) { this.readyState = 3; this.closedWith = code }
  open() { this.readyState = 1; this.onopen?.({}) }
  say(message: unknown, binary = false) { const text = JSON.stringify(message); this.onmessage?.({ data: binary ? new TextEncoder().encode(text).buffer : text }) }
  drop(code: number) { this.readyState = 3; this.onclose?.({ code }) }
}
const SETUP = { model: 'models/gemini-4-live', systemInstruction: { parts: [{ text: 'instruction inventée' }] } }
const pcmBase64 = btoa(String.fromCharCode(1, 0, 2, 0))

function harness(ticket?: (handle?: string) => Promise<LiveTicket>) {
  const sockets: FakeSocket[] = [], states: [LiveState, string?][] = [], audio: Uint8Array[] = []
  let turns: LiveTurn[] = [], interruptions = 0
  const tickets = vi.fn(ticket ?? ((handle?: string) => Promise.resolve({ token: handle ? `tok/${handle}` : 'tok/first', url: 'wss://example.invalid/live', setup: { ...SETUP, sessionResumption: handle ? { handle } : {} } })))
  const session = createLiveSession({
    ticket: tickets, socket: (url) => { const socket = new FakeSocket(url); sockets.push(socket); return socket },
    onAudio: (pcm) => audio.push(pcm), onInterrupted: () => { interruptions += 1 }, onState: (state, message) => states.push([state, message]), onTurns: (value) => { turns = value },
    setupTimeoutMs: 1000,
  })
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  const connected = async (index = 0) => { await flush(); const socket = sockets[index]; socket.open(); socket.say({ setupComplete: {} }); return socket }
  return { session, sockets, states, audio, tickets, flush, connected, turns: () => turns, interruptions: () => interruptions, last: () => states.at(-1)! }
}
afterEach(() => { vi.useRealTimers() })

describe('live examiner session', () => {
  it('opens with the token in the address, sends the setup first, and lets the examiner begin', async () => {
    const h = harness()
    h.session.start()
    expect(h.last()).toEqual(['connecting', undefined])
    await h.flush()
    const socket = h.sockets[0]
    expect(socket.url).toBe('wss://example.invalid/live?access_token=tok%2Ffirst')
    expect(socket.binaryType).toBe('arraybuffer')
    h.session.sendAudio(new Int16Array([1, 2])) // Nothing is sent before the setup is acknowledged.
    socket.open()
    expect(socket.sent).toEqual([{ setup: { ...SETUP, sessionResumption: {} } }])
    socket.say({ setupComplete: {} })
    expect(h.last()[0]).toBe('live')
    expect(socket.sent[1]).toEqual({ realtimeInput: { text: 'Bonjour.' } })
    h.session.sendAudio(new Int16Array([1, 2]))
    expect(socket.sent[2]).toEqual({ realtimeInput: { audio: { data: pcmBase64, mimeType: 'audio/pcm;rate=16000' } } })
  })

  it('plays the examiner, keeps both transcriptions in order, and drops queued audio on an interruption', async () => {
    const h = harness()
    h.session.start()
    const socket = await h.connected()
    socket.say({ serverContent: { modelTurn: { parts: [{ inlineData: { data: pcmBase64, mimeType: 'audio/pcm;rate=24000' } }] }, outputTranscription: { text: 'Bonjour, ' } } })
    socket.say({ serverContent: { outputTranscription: { text: 'présentez-vous.' } } }, true) // A binary frame is read too.
    socket.say({ serverContent: { turnComplete: true } })
    expect(h.audio).toHaveLength(1); expect([...h.audio[0]]).toEqual([1, 0, 2, 0])
    socket.say({ serverContent: { inputTranscription: { text: ' Je m’appelle Lin' } } })
    socket.say({ serverContent: { outputTranscription: { text: 'D’accord.' } } })
    // The rest of the learner's sentence arrives after the examiner has begun to answer: it goes before that answer.
    socket.say({ serverContent: { inputTranscription: { text: ' et je vis à Lyon.' } } })
    expect(h.turns()).toEqual([
      { role: 'examiner', text: 'Bonjour, présentez-vous.' },
      { role: 'candidate', text: 'Je m’appelle Lin et je vis à Lyon.' },
      { role: 'examiner', text: 'D’accord.' },
    ])
    socket.say({ serverContent: { interrupted: true } })
    expect(h.interruptions()).toBe(1)
    socket.say({ serverContent: { inputTranscription: { text: 'Pardon, une question.' } } })
    expect(h.turns().at(-1)).toEqual({ role: 'candidate', text: 'Pardon, une question.' })
    expect(h.session.stop()).toEqual(h.turns())
    expect(socket.sent.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } })
    expect(socket.closedWith).toBe(1000)
    expect(h.last()[0]).toBe('ended')
  })

  it('moves to a new connection with the resumption handle when Google announces the end of this one', async () => {
    const h = harness()
    h.session.start()
    const first = await h.connected()
    first.say({ sessionResumptionUpdate: { newHandle: '', resumable: false } })
    first.say({ sessionResumptionUpdate: { newHandle: 'handle-9', resumable: true } })
    first.say({ goAway: { timeLeft: '5s' } })
    expect(first.closedWith).toBe(1000)
    expect(h.last()[0]).toBe('reconnecting')
    expect(h.tickets).toHaveBeenLastCalledWith('handle-9')
    const second = await h.connected(1)
    expect(second.url).toContain('tok%2Fhandle-9')
    expect(second.sent).toEqual([{ setup: { ...SETUP, sessionResumption: { handle: 'handle-9' } } }]) // No second greeting.
    expect(h.last()[0]).toBe('live')
    second.say({ serverContent: { outputTranscription: { text: 'Continuons.' } } })
    expect(h.turns()).toEqual([{ role: 'examiner', text: 'Continuons.' }])
  })

  it('continues once after a dropped connection, then says why instead of trying again', async () => {
    const h = harness()
    h.session.start()
    const first = await h.connected()
    first.say({ sessionResumptionUpdate: { newHandle: 'handle-1', resumable: true } })
    first.drop(1006)
    expect(h.last()[0]).toBe('reconnecting')
    const second = await h.connected(1)
    second.drop(1006)
    expect(h.last()).toEqual(['failed', LIVE_MESSAGES.dropped])
    expect(h.tickets).toHaveBeenCalledTimes(2)
    // A new start is the learner's own decision.
    h.session.start()
    await h.flush()
    expect(h.tickets).toHaveBeenCalledTimes(3)
  })

  it('gives a fixed reason for each way of failing, and never reconnects without a handle', async () => {
    const closing: [number, string][] = [[1008, LIVE_MESSAGES.policy], [1011, LIVE_MESSAGES.busy], [1007, LIVE_MESSAGES.setup], [1006, LIVE_MESSAGES.dropped]]
    for (const [code, message] of closing) {
      const h = harness()
      h.session.start()
      const socket = await h.connected()
      socket.drop(code)
      expect(h.last()).toEqual(['failed', message])
      expect(h.tickets).toHaveBeenCalledOnce()
    }
    const refused = harness()
    refused.session.start(); await refused.flush()
    refused.sockets[0].drop(1008)
    expect(refused.last()).toEqual(['failed', LIVE_MESSAGES.policy])
    const noTicket = harness(() => Promise.reject(new Error('还没有 Gemini 密钥，考官没有接通。')))
    noTicket.session.start(); await noTicket.flush()
    expect(noTicket.last()).toEqual(['failed', '还没有 Gemini 密钥，考官没有接通。'])
    expect(noTicket.sockets).toHaveLength(0)
  })

  it('a session that 120 s of silence closed is not resumed by itself, even with a handle', async () => {
    const h = harness()
    h.session.start()
    const socket = await h.connected()
    socket.say({ sessionResumptionUpdate: { newHandle: 'handle-3', resumable: true } })
    socket.drop(1008)
    expect(h.last()).toEqual(['failed', LIVE_MESSAGES.policy])
    expect(h.tickets).toHaveBeenCalledOnce()
  })

  it('a continuation Google refuses forgets the handle, so the next start is a new oral', async () => {
    const h = harness()
    h.session.start()
    const first = await h.connected()
    first.say({ sessionResumptionUpdate: { newHandle: 'handle-old', resumable: true } })
    first.say({ goAway: {} })
    await h.flush()
    h.sockets[1].drop(1008)
    expect(h.last()).toEqual(['failed', LIVE_MESSAGES.limit])
    h.session.start()
    expect(h.tickets).toHaveBeenLastCalledWith(undefined)
    const third = await h.connected(2)
    expect(third.sent[1]).toEqual({ realtimeInput: { text: 'Bonjour.' } })
  })

  it('gives up when the setup is never acknowledged', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.start()
    await vi.advanceTimersByTimeAsync(0)
    h.sockets[0].open()
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.last()).toEqual(['failed', LIVE_MESSAGES.timeout])
    expect(h.sockets[0].closedWith).toBe(1000)
  })
})

describe('PCM conversion', () => {
  it('turns microphone floats into 16-bit samples and back', () => {
    const pcm = floatToPcm16(new Float32Array([0, 1, -1, 0.5, 2]))
    expect([...pcm]).toEqual([0, 32767, -32768, 16384, 32767])
    const back = pcm16ToFloat(new Uint8Array(pcm.buffer))
    expect(back[1]).toBeCloseTo(1, 3); expect(back[2]).toBe(-1)
    expect(pcm16ToFloat(new Uint8Array([1, 0, 2]))).toHaveLength(1)
  })
})
