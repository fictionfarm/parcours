/**
 * Benjour 本本猪 · 48-second code-driven story.
 * One timeline drives the drawing, the sound effects and the music (100 BPM, 20 bars),
 * so every action lands on the same clock. All values are interpolated with easing or
 * springs from keyframes; nothing is pre-rendered.
 */
export const LOOP = 48
export const BPM = 100
export const BEAT = 60 / BPM

export type EyeMode = 'dot' | 'happy' | 'closed' | 'wide' | 'squint' | 'side'
export type MouthMode = 'line' | 'smile' | 'open' | 'o' | 'chew' | 'tongue' | 'grin' | 'frown' | 'blow' | 'yawn'
export type Prop = 'none' | 'book' | 'croissant' | 'coffee' | 'flag' | 'tower' | 'wine'
export type FxKind = 'mark' | 'think' | 'bulb' | 'crumbs' | 'sparkle' | 'hearts' | 'confetti' | 'gust' | 'puff' | 'notes' | 'clink'
export type Sfx =
  | 'snore' | 'alarm' | 'boing' | 'thump' | 'pop' | 'tink' | 'whoosh' | 'page' | 'question' | 'ding'
  | 'crunch' | 'gulp' | 'sip' | 'squeak' | 'blow' | 'flag' | 'step' | 'wind' | 'rise' | 'wobble'
  | 'clink' | 'sparkle' | 'yawn' | 'fall' | 'shrink'

export interface Fx { t: number; kind: FxKind; dur: number; x?: number; y?: number }
export interface Cue { t: number; sfx: Sfx }

const NUM = {
  x: 0, y: 0, sq: 0.56, rot: 0, turn: -0.25, lookX: 0, lookY: 0,
  // Legacy draw.ts fields stay typed for the retained renderer. Sketch never reads them.
  armA: 1.15, armB: 1.15, beret: 1, bTilt: 0, glassY: 0, blush: 0,
  p1: 0, flip: 0, steam: 0, cover: 0, tower: 0, towerTilt: 0, crumb: 0, zzz: 1, walk: 0, ptilt: 0,
}
const STEP = { eyes: 'closed', mouth: 'line', prop: 'none', backA: '0', backB: '0' }
export type NumChannel = keyof typeof NUM
export type StepChannel = keyof typeof STEP

export type EaseName = 'lin' | 'io' | 'out' | 'in' | 'back' | 'spring' | 'soft'
export const EASE: Record<EaseName, (x: number) => number> = {
  lin: (x) => x,
  io: (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
  out: (x) => 1 - (1 - x) ** 2, // ballistic: quadratic like a real throw
  in: (x) => x * x,
  back: (x) => { const c1 = 1.4, c3 = c1 + 1; return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2 },
  // Damped spring that settles exactly on 1 at x = 1.
  spring: (x) => (x >= 1 ? 1 : 1 - Math.exp(-5.5 * x) * Math.cos(9.5 * x) * (1 - x)),
  soft: (x) => 0.5 - Math.cos(Math.PI * x) / 2,
}

type Key = [number, number, EaseName]

class Story {
  num = {} as Record<NumChannel, Key[]>
  step = {} as Record<StepChannel, [number, string][]>
  fx: Fx[] = []
  cues: Cue[] = []
  constructor() {
    for (const k of Object.keys(NUM) as NumChannel[]) this.num[k] = [[0, NUM[k], 'lin']]
    for (const k of Object.keys(STEP) as StepChannel[]) this.step[k] = [[0, STEP[k]]]
  }
  last(ch: NumChannel) { const k = this.num[ch]; return k[k.length - 1] }
  /** Hold the current value until t0, then move to v by t1. */
  go(ch: NumChannel, t0: number, t1: number, v: number, e: EaseName = 'io') {
    const k = this.num[ch], last = k[k.length - 1]
    if (t0 < last[0] - 1e-9 || t1 < t0) throw new Error(`story: ${ch} key out of order at ${t0}`)
    if (t0 > last[0]) k.push([t0, last[1], 'lin'])
    k.push([t1, v, e])
    return this
  }
  /** Oscillate around the current value and come back to it. */
  shake(ch: NumChannel, t0: number, t1: number, amp: number, n: number) {
    const base = this.last(ch)[1], d = (t1 - t0) / (n + 1)
    for (let i = 0; i < n; i++) this.go(ch, t0 + d * i, t0 + d * (i + 1), base + amp * (i % 2 ? -1 : 1) * (1 - i / (n + 1)), 'soft')
    return this.go(ch, t0 + d * n, t1, base, 'soft')
  }
  set(ch: StepChannel, t: number, v: string) {
    const k = this.step[ch]
    if (t < k[k.length - 1][0]) throw new Error(`story: ${ch} step out of order at ${t}`)
    k.push([t, v]); return this
  }
  hop(t0: number, height: number, dur: number, land: Sfx | undefined = 'thump') {
    const base = this.last('sq')[1]
    this.go('sq', t0 - 0.1, t0, base * 0.86, 'out').go('sq', t0, t0 + 0.14, base * 1.1, 'out')
    this.go('y', t0, t0 + dur / 2, height, 'out').go('y', t0 + dur / 2, t0 + dur, 0, 'in')
    this.go('sq', t0 + dur - 0.06, t0 + dur, base, 'lin').go('sq', t0 + dur, t0 + dur + 0.08, base * 0.9, 'io').go('sq', t0 + dur + 0.08, t0 + dur + 0.38, base, 'spring')
    if (land) this.sfx(t0 + dur, land)
    return this
  }
  effect(t: number, kind: FxKind, dur: number, sfx?: Sfx, at?: { x: number; y: number }) {
    this.fx.push({ t, kind, dur, ...at }); if (sfx) this.sfx(t, sfx); return this
  }
  sfx(t: number, s: Sfx) { this.cues.push({ t, sfx: s }); return this }
}

function author() {
  const s = new Story()
  // 0–4.8: pose 07 sleep, startled jump, delayed ears, and a soft landing.
  for (const t of [0.15, 2.55]) s.sfx(t, 'snore')
  s.go('zzz', 3.4, 3.6, 0, 'lin')
  s.effect(3.6, 'mark', 1.0, 'alarm')
  s.set('eyes', 3.6, 'wide').set('mouth', 3.6, 'o')
  s.go('sq', 3.6, 3.72, 0.46, 'out')
  s.go('turn', 3.6, 4.2, 0, 'out')
  s.go('armA', 3.72, 3.95, 2.7, 'out').go('armB', 3.72, 3.95, 2.7, 'out')
  s.go('sq', 3.72, 4.1, 1.18, 'soft').go('y', 3.72, 4.02, 70, 'out').sfx(3.72, 'boing')
  s.go('y', 4.02, 4.3, 0, 'in').go('sq', 4.25, 4.3, 1, 'lin').sfx(4.3, 'thump')
  s.go('sq', 4.3, 4.4, 0.86, 'io').go('sq', 4.4, 4.75, 1, 'spring')
  s.go('armA', 4.3, 4.7, 0.25, 'spring').go('armB', 4.3, 4.7, 0.25, 'spring')
  s.set('eyes', 4.4, 'dot').set('mouth', 4.4, 'line').set('eyes', 4.8, 'side')
  // 4.8–9.6: glance both ways, rub both eyes, pose 05/09 hands on hips, two hops.
  s.go('lookX', 4.8, 5.05, -6).go('lookX', 5.15, 5.45, 6).go('lookX', 5.65, 5.9, 0)
  s.go('turn', 4.8, 5.1, -0.5).go('turn', 5.25, 5.65, 0.45).go('turn', 5.75, 6.0, 0)
  s.go('armA', 5.9, 6.2, -2.4).go('armB', 5.9, 6.2, -2.4)
  s.set('eyes', 6.1, 'closed').set('mouth', 6.1, 'smile')
  s.sfx(6.15, 'whoosh').sfx(6.55, 'pop')
  s.go('armA', 6.7, 6.95, 0.25).go('armB', 6.7, 6.95, 0.25)
  s.set('eyes', 7.0, 'dot').set('mouth', 7.0, 'line').set('eyes', 7.4, 'happy').set('mouth', 7.4, 'smile')
  s.go('armA', 6.95, 7.25, -0.55, 'back').go('armB', 6.95, 7.25, -0.55, 'back')
  s.go('lookY', 7.0, 7.3, -3).go('rot', 7.0, 7.4, 0.06)
  s.effect(7.25, 'sparkle', 0.9, 'sparkle', { x: 150, y: 150 })
  s.hop(8.4, 16, 0.42, 'step').hop(9.3, 14, 0.3, 'step')
  s.go('rot', 7.6, 9.4, -0.03, 'soft')
  // ── 2 · 9.6–16.8 s  Pulls a book from behind, reads, flips the wrong page, "?", then the bulb.
  s.set('eyes', 9.55, 'dot').set('mouth', 9.55, 'line')
  s.go('turn', 9.6, 10.05, 0.55, 'io').go('rot', 9.6, 10.05, -0.06, 'io')
  s.go('armB', 9.6, 10.05, 0.95, 'io').set('backB', 9.85, '1').sfx(10.0, 'whoosh')
  s.set('prop', 10.05, 'book')
  s.go('armB', 10.1, 10.5, -1.75, 'back').set('backB', 10.2, '0')
  s.go('turn', 10.1, 10.5, 0, 'out').go('rot', 10.1, 10.5, 0, 'out')
  s.set('eyes', 10.45, 'wide')
  s.go('armA', 10.05, 10.25, -1.05, 'back')
  s.go('p1', 10.8, 11.25, 1, 'back').sfx(10.85, 'page')
  s.set('eyes', 11.2, 'dot')
  s.go('lookY', 11.2, 11.5, 5, 'io')
  for (let i = 0; i < 4; i++) s.go('lookX', 11.4 + i * 0.45, 11.8 + i * 0.45, i % 2 ? 4 : -5, 'io')
  s.go('flip', 12.1, 12.5, 1, 'io').sfx(12.12, 'page')
  s.go('flip', 12.5, 12.51, 0, 'lin')
  s.go('flip', 13.0, 13.4, 1, 'io').sfx(13.02, 'page')
  s.go('flip', 13.4, 13.41, 0, 'lin')
  s.go('lookX', 13.4, 13.6, 0, 'io')
  s.effect(13.5, 'think', 1.2, 'question')
  s.set('eyes', 13.5, 'squint').set('mouth', 13.5, 'frown')
  s.go('rot', 13.5, 13.8, 0.11, 'back').go('lookY', 13.5, 13.8, -2, 'io')
  s.go('rot', 14.45, 14.6, 0, 'out')
  s.effect(14.6, 'bulb', 1.1, 'ding')
  s.set('eyes', 14.6, 'wide').set('mouth', 14.6, 'grin')
  s.hop(14.6, 22, 0.4)
  s.set('eyes', 15.2, 'happy')
  s.go('p1', 15.6, 15.95, 0, 'in').sfx(15.9, 'pop')
  s.go('armA', 15.7, 16.0, 0.25, 'io')
  s.go('turn', 16.0, 16.3, 0.45, 'io')
  s.go('armB', 16.0, 16.4, 1.0, 'io').set('backB', 16.2, '1').sfx(16.2, 'whoosh')
  s.set('prop', 16.45, 'none').set('prop', 16.8, 'croissant')
  // ── 3 · 16.8–24 s  Croissant: two crunchy bites, a big crumb falls, a dive, caught in the mouth.
  s.go('turn', 16.8, 17.2, 0, 'out')
  s.go('armB', 16.8, 17.25, -1.9, 'back').set('backB', 16.9, '0')
  s.set('eyes', 17.0, 'happy').set('mouth', 17.0, 'smile')
  s.effect(17.2, 'sparkle', 0.8, undefined, { x: 330, y: 230 })
  s.set('mouth', 17.6, 'open').set('eyes', 17.6, 'closed')
  s.go('rot', 17.55, 17.75, 0.08, 'out').go('armB', 17.55, 17.75, -2.15, 'out')
  s.go('p1', 17.74, 17.75, 1, 'lin').effect(17.75, 'crumbs', 0.9, 'crunch')
  s.set('mouth', 17.78, 'chew')
  s.go('rot', 17.8, 18.1, 0, 'io').go('armB', 17.8, 18.1, -1.9, 'io')
  s.shake('sq', 17.85, 18.7, 0.03, 4)
  s.set('mouth', 18.8, 'open')
  s.go('rot', 18.75, 18.95, 0.08, 'out').go('armB', 18.75, 18.95, -2.15, 'out')
  s.go('p1', 18.94, 18.95, 2, 'lin').effect(18.95, 'crumbs', 0.9, 'crunch')
  s.set('mouth', 18.98, 'chew').set('eyes', 18.98, 'happy')
  s.go('rot', 19.0, 19.3, 0, 'io').go('armB', 19.0, 19.3, -1.9, 'io')
  s.go('crumb', 19.55, 20.65, 1, 'lin').sfx(19.6, 'fall')
  s.set('eyes', 19.6, 'wide').set('mouth', 19.6, 'o').effect(19.65, 'mark', 0.7, 'squeak')
  s.go('lookY', 19.6, 20.2, 7, 'io').go('lookX', 19.6, 20.2, -5, 'io')
  s.go('sq', 19.95, 20.3, 0.72, 'io').go('rot', 19.95, 20.3, -0.26, 'out').go('x', 19.95, 20.35, -24, 'out')
  s.go('armA', 19.95, 20.3, 1.6, 'out')
  s.go('crumb', 20.65, 21.15, 2, 'out').sfx(20.66, 'boing')
  s.go('sq', 20.6, 21.0, 1.04, 'io').go('rot', 20.6, 21.0, 0.04, 'back').go('lookY', 20.6, 21.0, -3, 'io')
  s.set('mouth', 21.12, 'o').sfx(21.15, 'gulp').go('crumb', 21.16, 21.17, 0, 'lin')
  s.go('sq', 21.15, 21.5, 1, 'spring').go('armA', 21.0, 21.4, 0.3, 'io')
  s.set('mouth', 21.4, 'smile').set('eyes', 21.4, 'side').set('eyes', 22.1, 'happy')
  s.effect(21.5, 'hearts', 1.2, 'sparkle')
  s.go('x', 21.4, 22.0, 0, 'io').go('rot', 21.4, 22.0, 0, 'io').go('lookY', 21.4, 22.0, 0, 'io').go('lookX', 21.4, 22.0, 0, 'io')
  s.set('mouth', 22.1, 'open')
  s.go('armB', 22.0, 22.2, -2.2, 'out').go('p1', 22.19, 22.2, 3, 'lin').effect(22.2, 'crumbs', 0.9, 'crunch')
  s.set('mouth', 22.25, 'chew')
  s.go('armB', 22.3, 22.6, -1.9, 'io')
  s.shake('rot', 22.3, 23.0, 0.07, 3)
  s.go('turn', 23.0, 23.3, 0.45, 'io').go('armB', 23.0, 23.4, 1.0, 'io').set('backB', 23.2, '1')
  s.go('p1', 23.3, 23.31, 0, 'lin')
  s.set('prop', 23.45, 'coffee').set('mouth', 23.45, 'smile')
  s.go('armA', 23.4, 23.7, -0.9, 'io').go('armA', 23.7, 24.0, 0.3, 'io')
  // ── 4 · 24–30 s  Coffee: a sip, too hot, tongue out and shaking, blows on it, sips happily.
  s.go('turn', 24.0, 24.4, 0, 'out')
  s.go('armB', 24.0, 24.45, -1.75, 'back').set('backB', 24.1, '0').go('steam', 24.2, 24.8, 1, 'io')
  s.set('eyes', 24.5, 'dot')
  s.go('armB', 24.8, 25.2, -2.45, 'io').go('ptilt', 24.8, 25.2, -0.35, 'io')
  s.set('eyes', 25.1, 'closed').set('mouth', 25.1, 'o').sfx(25.25, 'sip')
  s.set('eyes', 25.6, 'wide').set('mouth', 25.6, 'tongue').effect(25.6, 'mark', 0.8, 'squeak')
  s.go('sq', 25.56, 25.72, 1.18, 'io').go('y', 25.58, 25.75, 14, 'out')
  s.go('y', 25.75, 25.95, 0, 'in').go('sq', 25.72, 26.05, 1, 'spring')
  s.go('armB', 25.75, 26.0, -1.6, 'out').go('ptilt', 25.75, 26.0, 0, 'out')
  s.shake('rot', 25.95, 26.55, 0.1, 5)
  s.set('eyes', 26.7, 'closed').set('mouth', 26.7, 'blow')
  s.effect(26.9, 'puff', 0.8, 'blow').effect(27.45, 'puff', 0.8, 'blow')
  s.go('steam', 26.9, 27.9, 0.35, 'io')
  s.set('eyes', 27.95, 'dot').set('mouth', 27.95, 'line')
  s.go('armB', 28.0, 28.35, -2.45, 'io').go('ptilt', 28.0, 28.35, -0.35, 'io')
  s.set('eyes', 28.25, 'happy').set('mouth', 28.25, 'o').sfx(28.4, 'sip')
  s.go('armB', 28.75, 29.05, -1.7, 'io').go('ptilt', 28.75, 29.05, 0, 'io')
  s.set('mouth', 28.8, 'smile').effect(28.85, 'hearts', 1.0, 'sparkle')
  s.go('turn', 29.1, 29.4, 0.45, 'io').go('armB', 29.1, 29.5, 1.0, 'io').set('backB', 29.3, '1').go('steam', 29.1, 29.4, 0, 'io')
  s.set('prop', 29.6, 'flag')
  // ── 5 · 30–36 s  Flag: whipped out, a little march, a gust wraps it over his face, he shakes free.
  s.go('turn', 30.0, 30.3, 0, 'out')
  s.go('armB', 30.0, 30.4, -2.75, 'back').set('backB', 30.1, '0').sfx(30.2, 'flag')
  s.set('eyes', 30.3, 'happy').set('mouth', 30.3, 'grin')
  s.go('walk', 30.6, 30.8, 1, 'io').effect(30.6, 'notes', 1.8)
  for (let i = 0; i < 6; i++) s.sfx(30.6 + i * BEAT * 0.5 + 0.15, 'step')
  s.go('x', 30.6, 32.4, 34, 'io')
  s.shake('armB', 30.6, 32.4, 0.22, 5)
  s.sfx(31.2, 'flag')
  s.go('walk', 32.2, 32.4, 0, 'io')
  s.effect(32.4, 'gust', 0.9, 'wind')
  s.go('cover', 32.55, 32.85, 1, 'out').sfx(32.6, 'flag')
  s.set('eyes', 32.6, 'wide').set('mouth', 32.6, 'o')
  s.go('x', 32.6, 32.95, 16, 'out').go('rot', 32.6, 32.95, -0.16, 'out')
  s.go('armA', 32.7, 33.0, 2.3, 'out')
  s.shake('rot', 33.0, 34.2, 0.12, 6)
  s.shake('armA', 33.0, 34.2, 0.6, 6)
  s.sfx(33.3, 'squeak')
  s.go('cover', 34.25, 34.5, 0.45, 'io').set('eyes', 34.3, 'side').set('mouth', 34.3, 'frown')
  s.go('lookX', 34.3, 34.5, -4, 'io')
  s.go('cover', 34.8, 35.1, 0, 'back').sfx(34.85, 'flag')
  s.go('armA', 34.8, 35.1, 0.3, 'io').go('rot', 34.8, 35.1, 0, 'io').go('lookX', 34.8, 35.1, 0, 'io')
  s.set('eyes', 35.1, 'squint').set('mouth', 35.1, 'smile')
  s.go('x', 35.1, 35.6, 0, 'io')
  s.go('turn', 35.3, 35.55, 0.45, 'io').go('armB', 35.3, 35.65, 1.0, 'io').set('backB', 35.5, '1')
  s.set('prop', 35.75, 'tower')
  // ── 6 · 36–42 s  A tiny Eiffel tower grows into a giant behind him, tilts, he dodges, pokes it small.
  s.go('turn', 36.0, 36.3, 0, 'out')
  s.go('armB', 36.0, 36.35, -1.9, 'back').set('backB', 36.1, '0')
  s.set('eyes', 36.3, 'wide').set('mouth', 36.3, 'o').effect(36.35, 'sparkle', 0.7, 'sparkle', { x: 330, y: 250 })
  s.go('armB', 36.75, 37.1, 0.55, 'io')
  s.go('tower', 37.1, 37.12, 0.12, 'lin').sfx(37.1, 'pop')
  s.go('armB', 37.15, 37.4, 0.3, 'io')
  s.go('tower', 37.35, 38.2, 1, 'back').sfx(37.35, 'rise')
  s.go('turn', 37.35, 37.9, 0.35, 'io').go('lookY', 37.35, 38.1, -8, 'io').go('lookX', 37.35, 38.1, 4, 'io')
  s.go('sq', 37.35, 37.9, 1.04, 'io')
  s.effect(38.3, 'sparkle', 1.1, 'sparkle', { x: 390, y: 120 })
  s.go('towerTilt', 38.8, 39.4, -0.33, 'io').sfx(38.85, 'wobble')
  s.set('eyes', 39.0, 'wide').effect(39.1, 'mark', 0.7, 'squeak')
  s.go('x', 39.3, 39.6, -24, 'out').go('sq', 39.3, 39.58, 0.76, 'io').go('rot', 39.3, 39.6, -0.28, 'out')
  s.go('towerTilt', 39.65, 40.4, 0, 'soft')
  s.go('sq', 39.75, 40.2, 1, 'spring').go('rot', 39.75, 40.2, 0, 'io').go('x', 39.8, 40.3, 10, 'io')
  s.set('eyes', 40.2, 'squint').set('mouth', 40.2, 'frown')
  s.go('armB', 40.4, 40.65, -1.25, 'back').sfx(40.65, 'pop')
  s.go('tower', 40.7, 41.05, 0, 'in').sfx(40.75, 'shrink').effect(41.0, 'sparkle', 0.8, undefined, { x: 390, y: 400 })
  s.go('armB', 40.8, 41.1, 0.3, 'io').go('x', 41.0, 41.5, 0, 'io')
  s.go('lookY', 40.7, 41.2, 0, 'io').go('lookX', 40.7, 41.2, 0, 'io').go('turn', 40.7, 41.2, 0, 'io')
  s.set('eyes', 41.6, 'happy').set('mouth', 41.6, 'smile')
  s.go('armA', 41.6, 41.9, 1.45, 'back').go('armB', 41.6, 41.9, 1.45, 'back')
  s.set('prop', 41.55, 'none').set('backB',41.28,'1').set('backB',41.6,'0').sfx(41.3, 'whoosh')
  // ── 7 · 42–48 s  Wine: a fancy swirl, a toast to you, confetti; a big yawn and back to sleep.
  s.go('armA', 42.0, 42.3, 0.3, 'io')
  s.go('turn', 42.0, 42.3, 0.45, 'io').go('armB', 42.0, 42.35, 1.0, 'io').set('backB', 42.15, '1')
  s.set('prop', 42.4, 'wine')
  s.go('turn', 42.45, 42.75, 0, 'out').go('armB', 42.45, 42.85, -1.8, 'back').set('backB', 42.55, '0')
  s.set('eyes', 42.9, 'side').set('mouth', 42.9, 'smile')
  s.go('p1', 42.9, 44.1, 6.3, 'io').go('rot', 42.9, 43.3, 0.05, 'io').go('lookX', 42.9, 43.3, 4, 'io')
  s.go('armB', 44.1, 44.45, -2.7, 'back').go('lookX', 44.1, 44.4, 0, 'io').go('rot', 44.1, 44.4, 0, 'io')
  s.set('eyes', 44.4, 'happy').set('mouth', 44.4, 'grin')
  s.effect(44.5, 'clink', 0.8, 'clink').effect(44.55, 'confetti', 2.6)
  s.go('armB', 44.9, 45.2, -2.4, 'io').go('ptilt', 44.9, 45.2, -0.3, 'io')
  s.set('mouth', 45.1, 'o').sfx(45.2, 'sip')
  s.go('armB', 45.55, 45.9, 1.0, 'io').go('ptilt', 45.55, 45.9, 0, 'io').set('backB', 45.75, '1')
  s.go('p1', 45.8, 45.81, 0, 'lin')
  s.set('prop', 45.95, 'none').set('mouth', 45.95, 'smile')
  s.go('armB', 45.95, 46.2, 0.3, 'io').set('backB', 46.1, '0')
  s.set('eyes', 46.25, 'closed').set('mouth', 46.25, 'yawn').sfx(46.3, 'yawn')
  s.go('armA', 46.25, 46.75, 2.6, 'io').go('armB', 46.25, 46.75, 2.6, 'io').go('sq', 46.25, 46.75, 1.12, 'io')
  s.go('lookY', 46.25, 46.75, -3, 'io')
  s.set('mouth', 47.0, 'line')
  s.go('armA', 46.95, 47.7, NUM.armA, 'io').go('armB', 46.95, 47.7, NUM.armB, 'io')
  s.go('sq', 46.95, 47.75, NUM.sq, 'io').go('turn', 47.0, 47.75, NUM.turn, 'io').go('lookY', 47.0, 47.6, 0, 'io')
  s.go('zzz', 47.6, 48, 1, 'lin')
  for (const ch of Object.keys(NUM) as NumChannel[]) {
    const last = s.last(ch)
    if (Math.abs(last[1] - NUM[ch]) > 1e-6) throw new Error(`story: ${ch} does not loop`)
    if (last[0] < LOOP) s.num[ch].push([LOOP, NUM[ch], 'lin'])
  }
  for (const ch of Object.keys(STEP) as StepChannel[]) {
    const k = s.step[ch]
    if (k[k.length - 1][1] !== STEP[ch]) throw new Error(`story: ${ch} does not loop`)
  }
  s.cues.sort((a, b) => a.t - b.t)
  return s
}

const STORY = author()
export const FX = STORY.fx
export const CUES = STORY.cues

export type Pose = Record<NumChannel, number> & { [K in StepChannel]: string } & { t: number; vy: number }

function numAt(keys: Key[], t: number) {
  if (t <= keys[0][0]) return keys[0][1]
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, e] = keys[i]
    if (t <= t1) {
      const [t0, v0] = keys[i - 1]
      const u = t1 === t0 ? 1 : (t - t0) / (t1 - t0)
      return v0 + (v1 - v0) * EASE[e](u)
    }
  }
  return keys[keys.length - 1][1]
}
function stepAt(keys: [number, string][], t: number) {
  let v = keys[0][1]
  for (const [kt, kv] of keys) { if (kt <= t) v = kv; else break }
  return v
}

/** Pose at loop time t (seconds, wrapped into [0, LOOP)). */
export function poseAt(time: number): Pose {
  const t = ((time % LOOP) + LOOP) % LOOP
  const pose = { t } as Pose
  for (const ch of Object.keys(STORY.num) as NumChannel[]) pose[ch] = numAt(STORY.num[ch], t)
  for (const ch of Object.keys(STORY.step) as StepChannel[]) pose[ch] = stepAt(STORY.step[ch], t)
  const dt = 1 / 30, prev = ((t - dt) % LOOP + LOOP) % LOOP
  pose.vy = (pose.y - numAt(STORY.num.y, prev)) / dt
  return pose
}

/** Effects active at t, with their age; effects near the loop seam wrap around. */
export function activeFx(time: number) {
  const t = ((time % LOOP) + LOOP) % LOOP
  const out: { fx: Fx; age: number }[] = []
  for (const fx of FX) {
    const age = ((t - fx.t) % LOOP + LOOP) % LOOP
    if (age < fx.dur) out.push({ fx, age })
  }
  return out
}

export const SQUASH_WINDOWS = STORY.num.sq.slice(1).flatMap((key, index) => {
  const previous = STORY.num.sq[index]
  return Math.abs(key[1] - previous[1]) > 1e-9 ? [{ from: previous[0], to: key[0] }] : []
})
export const PROP_BEATS = [
  { prop: 'book', from: 10.05, shown: 10.4, stow: 15.95, to: 16.45 },
  { prop: 'croissant', from: 16.8, shown: 17.25, stow: 23.0, to: 23.45 },
  { prop: 'coffee', from: 23.45, shown: 24.45, stow: 29.05, to: 29.6 },
  { prop: 'flag', from: 29.6, shown: 30.4, stow: 35.3, to: 35.75 },
  { prop: 'tower', from: 35.75, shown: 36.35, stow: 41.28, to: 41.55 },
  { prop: 'wine', from: 42.4, shown: 42.85, stow: 45.5, to: 45.95 },
] as const
