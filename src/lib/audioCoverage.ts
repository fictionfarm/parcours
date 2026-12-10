export interface AudioRange {
  start: number
  end: number
}

export interface AudioCoverage {
  duration: number
  ranges: AudioRange[]
  lastTime?: number
}

const MAX_NATURAL_STEP_SECONDS = 2.5
const COMPLETION_RATIO = 0.85

export function createAudioCoverage(duration = 0): AudioCoverage {
  return { duration: Number.isFinite(duration) && duration > 0 ? duration : 0, ranges: [] }
}

export function setAudioDuration(coverage: AudioCoverage, duration: number): AudioCoverage {
  return {
    ...coverage,
    duration: Number.isFinite(duration) && duration > 0 ? duration : coverage.duration,
  }
}

function mergeRanges(ranges: AudioRange[]) {
  const sorted = ranges
    .filter((range) => Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start)
    .sort((left, right) => left.start - right.start)
  const merged: AudioRange[] = []
  for (const range of sorted) {
    const previous = merged.at(-1)
    if (previous && range.start <= previous.end + 0.05) {
      previous.end = Math.max(previous.end, range.end)
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}

export function seedAudioPosition(coverage: AudioCoverage, currentTime: number): AudioCoverage {
  return {
    ...coverage,
    lastTime: Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : undefined,
  }
}

export function resetAudioPosition(coverage: AudioCoverage): AudioCoverage {
  return { ...coverage, lastTime: undefined }
}

export function observeAudioPosition(coverage: AudioCoverage, currentTime: number): AudioCoverage {
  if (!Number.isFinite(currentTime) || currentTime < 0) return coverage
  const previous = coverage.lastTime
  if (previous === undefined) return seedAudioPosition(coverage, currentTime)
  const step = currentTime - previous
  if (step <= 0 || step > MAX_NATURAL_STEP_SECONDS) {
    return seedAudioPosition(coverage, currentTime)
  }
  const end = coverage.duration > 0 ? Math.min(currentTime, coverage.duration) : currentTime
  const start = Math.max(0, Math.min(previous, end))
  return {
    ...coverage,
    ranges: mergeRanges([...coverage.ranges, { start, end }]),
    lastTime: currentTime,
  }
}

export function coveredAudioSeconds(coverage: AudioCoverage) {
  return coverage.ranges.reduce((sum, range) => sum + Math.max(0, range.end - range.start), 0)
}

export function audioCoverageRatio(coverage: AudioCoverage) {
  if (!(coverage.duration > 0)) return 0
  return Math.min(1, coveredAudioSeconds(coverage) / coverage.duration)
}

export function hasCompletedAudioCoverage(coverage: AudioCoverage) {
  return audioCoverageRatio(coverage) >= COMPLETION_RATIO
}
