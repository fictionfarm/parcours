import { describe, expect, it } from 'vitest'
import { CUES, LOOP, poseAt } from './story'
import { score } from './music'

const NUMERIC = ['x', 'y', 'sq', 'rot', 'turn', 'armA', 'armB', 'beret', 'cover', 'tower'] as const

describe('Benjour story timeline', () => {
  it('loops seamlessly', () => {
    const a = poseAt(0), b = poseAt(LOOP - 1e-4)
    for (const ch of NUMERIC) expect(Math.abs(a[ch] - b[ch])).toBeLessThan(1e-3)
    expect([b.eyes, b.mouth, b.prop]).toEqual([a.eyes, a.mouth, a.prop])
  })

  it('never jumps in size or position between frames at 60 fps', () => {
    let prev = poseAt(0)
    for (let i = 1; i <= LOOP * 60; i++) {
      const p = poseAt(i / 60)
      // Body size changes only through eased squash & stretch: under 7% of full height per frame.
      expect(Math.abs(p.sq - prev.sq)).toBeLessThan(0.07)
      expect(Math.abs(p.x - prev.x)).toBeLessThan(8)
      expect(Math.abs(p.y - prev.y)).toBeLessThan(10)
      prev = p
    }
  })

  it('keeps every sound cue and note inside one loop', () => {
    expect(CUES.length).toBeGreaterThan(40)
    for (const c of CUES) { expect(c.t).toBeGreaterThanOrEqual(0); expect(c.t).toBeLessThan(LOOP) }
    const notes = score()
    expect(notes.length).toBeGreaterThan(300)
    for (const n of notes) expect(n.t).toBeLessThan(LOOP)
  })
})
