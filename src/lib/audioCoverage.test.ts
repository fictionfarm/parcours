import { describe, expect, it } from 'vitest'
import {
  audioCoverageRatio,
  createAudioCoverage,
  hasCompletedAudioCoverage,
  observeAudioPosition,
  resetAudioPosition,
  seedAudioPosition,
} from '@/lib/audioCoverage'

describe('audio playback coverage', () => {
  it('accepts continuous playback covering at least 85 percent', () => {
    let coverage = seedAudioPosition(createAudioCoverage(100), 0)
    for (let second = 1; second <= 86; second += 1) {
      coverage = observeAudioPosition(coverage, second)
    }
    expect(audioCoverageRatio(coverage)).toBeCloseTo(0.86)
    expect(hasCompletedAudioCoverage(coverage)).toBe(true)
  })

  it('does not treat seeking to the end as listening', () => {
    let coverage = seedAudioPosition(createAudioCoverage(100), 0)
    coverage = observeAudioPosition(coverage, 1)
    coverage = resetAudioPosition(coverage)
    coverage = seedAudioPosition(coverage, 99)
    coverage = observeAudioPosition(coverage, 100)
    expect(audioCoverageRatio(coverage)).toBeCloseTo(0.02)
    expect(hasCompletedAudioCoverage(coverage)).toBe(false)
  })

  it('does not count large forward jumps emitted without a seek event', () => {
    let coverage = seedAudioPosition(createAudioCoverage(120), 0)
    coverage = observeAudioPosition(coverage, 60)
    coverage = observeAudioPosition(coverage, 61)
    expect(audioCoverageRatio(coverage)).toBeCloseTo(1 / 120)
    expect(hasCompletedAudioCoverage(coverage)).toBe(false)
  })
})
