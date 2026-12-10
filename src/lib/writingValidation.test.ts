import { describe, expect, it } from 'vitest'
import { writingTargetErrors, writingVersionErrors } from '@/lib/writingValidation'
import type { WritingProject, WritingVersion } from '@/types/domain'

const project: WritingProject = {
  id: 'writing-1', title: 'Mon texte', level: 'A2', genre: 'récit', workType: 'practice',
  targetMin: 20, targetMax: 40, timed: true, status: 'draft',
  createdAt: '2026-07-19T00:00:00.000Z', updatedAt: '2026-07-19T00:00:00.000Z',
}

const body = (word: string) => Array.from({ length: 24 }, () => word).join(' ')
const version = (kind: WritingVersion['kind'], value: string, index: number): WritingVersion => ({
  id: `version-${index}`, projectId: project.id, kind, body: value, note: index ? '明确修改内容' : '',
  wordCount: 24, createdAt: `2026-07-19T0${index}:00:00.000Z`,
})

describe('writing completion validation', () => {
  it('rejects zero and unreasonably small targets', () => {
    expect(writingTargetErrors(0, 10).join(' ')).toMatch(/不能低于 20/)
    expect(writingTargetErrors(20, 19).join(' ')).toMatch(/最多词数/)
  })

  it('rejects an extremely short final body', () => {
    const chain = [version('initial', body('un'), 1), version('revision-content', body('deux'), 2), version('revision-language', body('trois'), 3)]
    const candidate = { ...version('final', 'bonjour', 4), wordCount: 1 }
    expect(writingVersionErrors(project, chain, candidate).join(' ')).toMatch(/20–40.*1 词/)
  })

  it('allows a checked final directly after the preserved initial', () => {
    const candidate = version('final', body('final'), 4)
    expect(writingVersionErrors(project, [version('initial', body('initial'), 1)], { ...candidate, note: '' })).toEqual([])
    expect(writingVersionErrors(project, [], candidate).join(' ')).toMatch(/initial/)
  })

  it('allows the final version to freeze the already revised language draft', () => {
    const latest = version('revision-language', body('Bonjour'), 3)
    const candidate = version('final', `  ${body('bonjour').replaceAll(' ', '  ')}  `, 4)
    const chain = [version('initial', body('un'), 1), version('revision-content', body('deux'), 2), latest]
    expect(writingVersionErrors(project, chain, candidate)).toEqual([])
  })

  it('honors a diagnostic brief that does not require a rewrite', () => {
    const diagnostic = { ...project, weekId: 1 }
    const final = { ...version('final', body('bonjour'), 2), note: '' }
    expect(writingVersionErrors(diagnostic, [], final).join(' ')).toMatch(/initial/)
    expect(writingVersionErrors(diagnostic, [version('initial', body('bonjour'), 1)], final)).toEqual([])
  })

  it('accepts a target-length final with a complete changed chain', () => {
    const chain = [version('initial', body('un'), 1), version('revision-content', body('deux'), 2), version('revision-language', body('trois'), 3)]
    expect(writingVersionErrors(project, chain, version('final', body('quatre'), 4))).toEqual([])
  })
})

it('ignores feedback snapshots as both revision stages and duplicate-body predecessors', () => {
  const initial = version('initial', body('un'), 1)
  const snapshot = { ...version('revision-language', body('deux'), 2), sourceSnapshot: true }
  expect(writingVersionErrors(project, [initial, snapshot], version('revision-content', body('deux'), 3))).toEqual([])
  expect(writingVersionErrors(project, [initial, snapshot], version('final', body('trois'), 4))).toEqual([])
  expect(writingVersionErrors(project, [initial, { ...snapshot, sourceSnapshot: false }], version('revision-content', body('deux'), 3)).join(' ')).toMatch(/实质修改/)
})
