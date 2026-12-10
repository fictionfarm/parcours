/**
 * Original score and Foley for the 48-second story, synthesised with Web Audio at run time.
 * 100 BPM, 20 bars: a music-box intro while he sleeps, a marimba/ukulele band once he wakes,
 * and the music box again as he falls back asleep, so the loop is seamless.
 * No samples, downloads or third-party sounds.
 */
import { BEAT, CUES, LOOP, type Sfx } from './story'

export interface Note { t: number; kind: 'box' | 'mel' | 'pluck' | 'bass' | 'kick' | 'shaker' | 'snap'; midi: number; dur: number; g: number }

const CHORDS: number[][] = [
  [60, 64, 67, 71], [60, 64, 67, 71], [60, 64, 67], [55, 59, 62], [53, 57, 60], [55, 59, 62], [52, 55, 59], [57, 60, 64],
  [53, 57, 60], [55, 59, 62], [60, 64, 67], [57, 60, 64], [50, 53, 57], [55, 59, 62], [52, 55, 59], [57, 61, 64, 67],
  [50, 53, 57], [55, 59, 62], [53, 57, 60, 64], [60, 64, 67, 71],
]
// [beat in bar, midi, length in beats]
const MELODY: [number, number, number][][] = [
  [[0, 76, 1], [1, 79, 1], [2, 83, 2]],
  [[0, 84, 1], [1, 79, 1], [2, 76, 1], [3, 79, 1]],
  [[0, 72, 0.5], [0.5, 76, 0.5], [1, 79, 1], [2.5, 84, 1]],
  [[0, 83, 0.5], [0.5, 79, 0.5], [1, 74, 1], [2, 79, 1.5]],
  [[0, 77, 1], [1, 81, 0.5], [1.5, 79, 0.5], [2, 77, 0.5], [2.5, 76, 1]],
  [[0, 74, 1], [1, 79, 0.5], [1.5, 77, 0.5], [2, 76, 0.5], [2.5, 74, 1]],
  [[0, 76, 0.5], [0.5, 79, 0.5], [1, 83, 1], [2, 81, 0.5], [2.5, 79, 1]],
  [[0, 81, 1.5], [2, 76, 0.5], [2.5, 72, 0.5], [3, 76, 1]],
  [[0, 77, 0.5], [0.5, 77, 0.5], [1, 81, 0.5], [1.5, 84, 1], [3, 81, 0.5], [3.5, 79, 0.5]],
  [[0, 79, 1], [1, 74, 0.5], [1.5, 79, 0.5], [2, 83, 1.5]],
  [[0, 84, 0.5], [0.5, 83, 0.5], [1, 79, 0.5], [1.5, 76, 0.5], [2, 79, 1], [3, 72, 0.5]],
  [[0, 76, 1], [1, 72, 0.5], [1.5, 76, 0.5], [2, 81, 1.5]],
  [[0, 77, 0.5], [0.5, 81, 0.5], [1, 86, 1], [2, 84, 0.5], [2.5, 81, 1]],
  [[0, 83, 0.5], [0.5, 79, 0.5], [1, 74, 0.5], [1.5, 79, 0.5], [2, 83, 1], [3, 86, 0.5]],
  [[0, 83, 1], [1, 79, 0.5], [1.5, 76, 0.5], [2, 79, 1.5]],
  [[0, 81, 0.5], [0.5, 85, 0.5], [1, 88, 1], [2, 85, 0.5], [2.5, 81, 1]],
  [[0, 77, 1], [1, 74, 0.5], [1.5, 77, 0.5], [2, 81, 1], [3, 77, 0.5]],
  [[0, 79, 0.5], [0.5, 83, 0.5], [1, 86, 1], [2.5, 84, 1.5]],
  [[0, 81, 1], [1, 76, 1], [2, 77, 2]],
  [[0, 76, 1], [1, 72, 1], [2, 71, 1], [3, 72, 1]],
]

export function score(): Note[] {
  const notes: Note[] = []
  const bar = BEAT * 4
  CHORDS.forEach((chord, b) => {
    const t0 = b * bar
    const band = b >= 2 && b <= 17
    for (const [beat, midi, len] of MELODY[b]) notes.push({ t: t0 + beat * BEAT, kind: band ? 'mel' : 'box', midi, dur: len * BEAT, g: band ? 0.2 : 0.16 })
    if (!band) {
      // Music box: slow rolled chord.
      chord.forEach((m, i) => notes.push({ t: t0 + i * BEAT * 0.5, kind: 'box', midi: m + 12, dur: BEAT * 2, g: 0.07 }))
      return
    }
    for (let e = 0; e < 8; e++) notes.push({ t: t0 + e * BEAT * 0.5, kind: 'pluck', midi: chord[e % chord.length] + (e % 4 === 3 ? 12 : 0), dur: BEAT * 0.5, g: e % 2 ? 0.06 : 0.085 })
    const root = chord[0] - 24
    notes.push({ t: t0, kind: 'bass', midi: root, dur: BEAT, g: 0.22 }, { t: t0 + 2 * BEAT, kind: 'bass', midi: root + 7, dur: BEAT, g: 0.18 }, { t: t0 + 3.5 * BEAT, kind: 'bass', midi: root + 12, dur: BEAT * 0.5, g: 0.12 })
    notes.push({ t: t0, kind: 'kick', midi: 0, dur: 0, g: 0.26 }, { t: t0 + 2 * BEAT, kind: 'kick', midi: 0, dur: 0, g: 0.2 })
    notes.push({ t: t0 + BEAT, kind: 'snap', midi: 0, dur: 0, g: 0.07 }, { t: t0 + 3 * BEAT, kind: 'snap', midi: 0, dur: 0, g: 0.07 })
    for (let e = 0; e < 4; e++) notes.push({ t: t0 + (e + 0.5) * BEAT, kind: 'shaker', midi: 0, dur: 0, g: 0.035 })
  })
  return notes.sort((a, b) => a.t - b.t)
}

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12)

export class PigAudio {
  readonly ctx: AudioContext
  private master: GainNode
  private music: GainNode
  private sfx: GainNode
  private noise: AudioBuffer
  private notes = score()
  /** Absolute story time already scheduled. */
  private until = 0

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    const comp = this.ctx.createDynamicsCompressor()
    comp.threshold.value = -16; comp.ratio.value = 3
    this.master = this.ctx.createGain(); this.master.gain.value = 0
    this.music = this.ctx.createGain(); this.music.gain.value = 0.55
    this.sfx = this.ctx.createGain(); this.sfx.gain.value = 0.9
    this.music.connect(this.master); this.sfx.connect(this.master); this.master.connect(comp); comp.connect(this.ctx.destination)
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate)
    const d = this.noise.getChannelData(0)
    let seed = 7
    for (let i = 0; i < d.length; i++) { seed = (seed * 16807) % 2147483647; d[i] = (seed / 2147483647) * 2 - 1 }
  }

  setVolume(on: boolean) {
    const now = this.ctx.currentTime
    this.master.gain.cancelScheduledValues(now)
    this.master.gain.setTargetAtTime(on ? 0.5 : 0, now, 0.08)
  }

  /** Restart scheduling from story time `from` (absolute seconds since the loop began). */
  seek(from: number) { this.until = from }

  /**
   * Schedule everything between the last scheduled time and `ahead` story seconds.
   * `toCtx` maps absolute story time to AudioContext time.
   */
  schedule(storyNow: number, ahead: number, toCtx: (story: number) => number) {
    const end = storyNow + ahead
    if (this.until < storyNow - 0.05) this.until = storyNow
    if (end <= this.until) return
    const from = this.until
    const loops = [Math.floor(from / LOOP), Math.floor(end / LOOP)]
    for (let n = loops[0]; n <= loops[1]; n++) {
      const base = n * LOOP
      for (const note of this.notes) { const at = base + note.t; if (at >= from && at < end) this.play(note, toCtx(at)) }
      for (const cue of CUES) { const at = base + cue.t; if (at >= from && at < end) this.effect(cue.sfx, toCtx(at)) }
    }
    this.until = end
  }

  close() { void this.ctx.close() }

  /* ── voices ── */
  private env(t: number, g: number, a: number, d: number, out: AudioNode) {
    const v = this.ctx.createGain()
    v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + a); v.gain.exponentialRampToValueAtTime(0.0001, t + a + d)
    v.connect(out); return v
  }
  private osc(t: number, type: OscillatorType, f: number, g: number, a: number, d: number, out: AudioNode, slide?: [number, number]) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t)
    if (slide) o.frequency.exponentialRampToValueAtTime(slide[0], t + slide[1])
    o.connect(this.env(t, g, a, d, out)); o.start(t); o.stop(t + a + d + 0.05); return o
  }
  private hiss(t: number, dur: number, g: number, type: BiquadFilterType, f: number, q = 1, fTo?: number, out: AudioNode = this.sfx) {
    const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.loop = true
    const filter = this.ctx.createBiquadFilter(); filter.type = type; filter.frequency.setValueAtTime(f, t); filter.Q.value = q
    if (fTo) filter.frequency.exponentialRampToValueAtTime(fTo, t + dur)
    const v = this.ctx.createGain(); v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + Math.min(0.02, dur / 3)); v.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    s.connect(filter); filter.connect(v); v.connect(out); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05)
  }

  private play(n: Note, t: number) {
    const out = this.music
    switch (n.kind) {
      case 'box': { const f = hz(n.midi); this.osc(t, 'sine', f, n.g, 0.004, 1.4, out); this.osc(t, 'sine', f * 2, n.g * 0.3, 0.004, 0.5, out); this.osc(t, 'sine', f * 5.4, n.g * 0.06, 0.002, 0.15, out); break }
      case 'mel': { const f = hz(n.midi); this.osc(t, 'sine', f, n.g, 0.005, Math.max(0.35, n.dur * 0.9), out); this.osc(t, 'sine', f * 4, n.g * 0.18, 0.002, 0.08, out); this.osc(t, 'triangle', f, n.g * 0.3, 0.005, 0.3, out); break }
      case 'pluck': {
        const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(2600, t); lp.frequency.exponentialRampToValueAtTime(500, t + 0.25); lp.connect(out)
        this.osc(t, 'triangle', hz(n.midi), n.g, 0.003, 0.28, lp); break
      }
      case 'bass': {
        const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520; lp.connect(out)
        this.osc(t, 'triangle', hz(n.midi), n.g, 0.006, 0.38, lp); this.osc(t, 'sine', hz(n.midi), n.g * 0.6, 0.006, 0.4, lp); break
      }
      case 'kick': this.osc(t, 'sine', 140, n.g, 0.002, 0.18, out, [45, 0.12]); break
      case 'snap': this.hiss(t, 0.07, n.g, 'bandpass', 1900, 1.2, undefined, out); break
      case 'shaker': this.hiss(t, 0.045, n.g, 'highpass', 6500, 0.7, undefined, out); break
    }
  }

  private effect(name: Sfx, t: number) {
    const o = this.sfx
    switch (name) {
      case 'snore': this.hiss(t, 1.0, 0.07, 'lowpass', 380, 3, 1100); this.osc(t, 'triangle', 85, 0.06, 0.4, 0.6, o, [70, 1]); break
      case 'alarm': for (const [i, m] of [88, 91, 88, 91].entries()) this.osc(t + i * 0.07, 'square', hz(m), 0.035, 0.003, 0.06, o); break
      case 'boing': this.osc(t, 'sine', 210, 0.2, 0.005, 0.32, o, [720, 0.16]); this.osc(t + 0.16, 'sine', 720, 0.08, 0.005, 0.16, o, [500, 0.15]); break
      case 'thump': this.osc(t, 'sine', 170, 0.28, 0.002, 0.16, o, [55, 0.12]); this.hiss(t, 0.05, 0.05, 'lowpass', 800); break
      case 'pop': this.osc(t, 'sine', 480, 0.18, 0.002, 0.08, o, [1300, 0.06]); break
      case 'tink': this.osc(t, 'sine', 2637, 0.09, 0.002, 0.25, o); this.osc(t, 'sine', 3951, 0.05, 0.002, 0.18, o); break
      case 'whoosh': this.hiss(t, 0.28, 0.12, 'bandpass', 500, 1.4, 2800); break
      case 'page': for (const d of [0, 0.05, 0.11]) this.hiss(t + d, 0.07, 0.08, 'bandpass', 3200, 1.5, 1800); break
      case 'question': this.osc(t, 'sine', 420, 0.14, 0.01, 0.2, o, [520, 0.2]); this.osc(t + 0.2, 'sine', 520, 0.14, 0.01, 0.25, o, [760, 0.25]); break
      case 'ding': for (const [i, m] of [84, 88, 91, 96].entries()) this.osc(t + i * 0.06, 'sine', hz(m), 0.1, 0.003, 0.6, o); break
      case 'crunch': for (let i = 0; i < 6; i++) this.hiss(t + i * 0.028 + (i % 2) * 0.01, 0.04, 0.16, 'bandpass', 2400 + i * 300, 2.2); break
      case 'gulp': this.osc(t, 'sine', 320, 0.22, 0.004, 0.14, o, [110, 0.12]); break
      case 'sip': this.hiss(t, 0.32, 0.07, 'bandpass', 1100, 3, 2600); break
      case 'squeak': this.osc(t, 'sine', 1150, 0.11, 0.008, 0.22, o, [2300, 0.09]); this.osc(t + 0.1, 'sine', 2300, 0.08, 0.005, 0.12, o, [1600, 0.1]); break
      case 'blow': this.hiss(t, 0.5, 0.09, 'lowpass', 1300, 0.8, 500); break
      case 'flag': { for (let i = 0; i < 5; i++) this.hiss(t + i * 0.055, 0.06, 0.07, 'bandpass', 650, 0.9); break }
      case 'step': this.osc(t, 'sine', 210, 0.12, 0.002, 0.08, o, [95, 0.07]); break
      case 'wind': this.hiss(t, 0.95, 0.09, 'bandpass', 380, 1.2, 1300); break
      case 'rise': for (const [i, m] of [72, 76, 79, 84, 88, 91, 96].entries()) this.osc(t + i * 0.09, 'sine', hz(m), 0.1, 0.004, 0.35, o); break
      case 'wobble': { const lfo = this.ctx.createOscillator(), depth = this.ctx.createGain(); lfo.frequency.value = 9; depth.gain.value = 40; lfo.connect(depth); const s = this.osc(t, 'triangle', 300, 0.08, 0.02, 0.5, o, [240, 0.5]); depth.connect(s.frequency); lfo.start(t); lfo.stop(t + 0.6); break }
      case 'shrink': this.osc(t, 'sine', 1400, 0.12, 0.004, 0.3, o, [300, 0.28]); break
      case 'clink': for (const f of [2637, 3951, 5274]) this.osc(t, 'sine', f, 0.06, 0.002, 0.7, o); this.osc(t + 0.09, 'sine', 3136, 0.05, 0.002, 0.6, o); break
      case 'sparkle': for (let i = 0; i < 4; i++) this.osc(t + i * 0.07, 'sine', hz(91 + [0, 4, 7, 12][i]), 0.05, 0.002, 0.3, o); break
      case 'yawn': {
        const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(900, t); lp.frequency.linearRampToValueAtTime(1800, t + 0.3); lp.frequency.linearRampToValueAtTime(600, t + 0.8); lp.connect(o)
        this.osc(t, 'triangle', 560, 0.14, 0.08, 0.75, lp, [250, 0.8]); break
      }
      case 'fall': this.osc(t, 'sine', 1500, 0.08, 0.01, 0.9, o, [380, 0.95]); break
    }
  }
}
