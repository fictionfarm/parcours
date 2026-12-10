import { describe, expect, it } from 'vitest'
import { displayExerciseOptions } from '@/legacy/practiceOptions'

describe('practice option presentation', () => {
  it('keeps every answer and distractor intact without mutating the audited source', () => {
    const original = Object.freeze(['je souscris à', 'je souscris de', 'je souscris pour', 'je souscris avec'])
    const displayed = displayExerciseOptions(original, 'saved-set', 'question')
    expect([...displayed].sort()).toEqual([...original].sort())
    expect(original[0]).toBe('je souscris à')
    expect(displayed).not.toBe(original)
    expect(displayExerciseOptions(original, 'saved-set', 'question')).toEqual(displayed)
  })
  it('does not expose a generator that always puts the reference answer first', () => {
    const options = ['correct', 'distractor-1', 'distractor-2', 'distractor-3']
    const positions = new Set(Array.from({ length: 40 }, (_, index) => displayExerciseOptions(options, 'saved-set', `q${index}`).indexOf('correct')))
    expect(positions).toEqual(new Set([0, 1, 2, 3]))
  })
  it('handles an empty or single-choice list without inventing content', () => {
    expect(displayExerciseOptions([], 'set', 'q')).toEqual([])
    expect(displayExerciseOptions(['seul'], 'set', 'q')).toEqual(['seul'])
  })
})
