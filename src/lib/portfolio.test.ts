import { describe, expect, it } from 'vitest'
import { createPortfolioSlots, isCanonicalPortfolioLayout, portfolioEligibility, writingChainErrors } from '@/lib/portfolio'
import type { WritingProject, WritingVersion } from '@/types/domain'

const project: WritingProject = {
  id: 'p1', title: '正式信', level: 'B2', genre: 'lettre', workType: 'formal-letter',
  targetMin: 250, targetMax: 350, timed: false, status: 'final',
  createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T04:00:00.000Z',
}
const versions: WritingVersion[] = [
  ['initial', '2026-07-18T00:30:00.000Z'],
  ['revision-content', '2026-07-18T01:00:00.000Z'],
  ['revision-language', '2026-07-18T02:00:00.000Z'],
  ['final', '2026-07-18T03:00:00.000Z'],
].map(([kind, createdAt], index) => ({
  id: `v${index}`, projectId: 'p1', kind: kind as WritingVersion['kind'], body: 'mot '.repeat(260),
  note: index ? '修改证据' : '', wordCount: 260, createdAt,
}))

describe('portfolio invariants', () => {
  it('uses the exact eight-slot blueprint', () => expect(isCanonicalPortfolioLayout(createPortfolioSlots())).toBe(true))
  it('accepts a matching complete final', () => expect(portfolioEligibility(project, createPortfolioSlots()[0], versions).eligible).toBe(true))
  it('rejects wrong type and word range', () => {
    const result = portfolioEligibility({ ...project, workType: 'narrative' }, createPortfolioSlots()[0], versions.map((item) => ({ ...item, wordCount: 22 })))
    expect(result.eligible).toBe(false)
    expect(result.reasons.join(' ')).toMatch(/作品类型/)
    expect(result.reasons.join(' ')).toMatch(/250–350/)
  })
  it('requires B2 and timed evidence for the timed slot', () => {
    const timed = createPortfolioSlots()[7]
    expect(portfolioEligibility({ ...project, workType: 'timed-b2' }, timed, versions).reasons.join(' ')).toMatch(/限时 B2/)
  })
  it('rejects reversed or stale final chains', () => {
    const reversed = versions.map((version) => ({ ...version }))
    reversed[1].createdAt = '2026-07-18T02:30:00.000Z'
    reversed[2].createdAt = '2026-07-18T01:30:00.000Z'
    expect(writingChainErrors(project, reversed).join(' ')).toMatch(/revision-language/)
    expect(writingChainErrors({ ...project, status: 'draft' }, versions)).toContain('最新版本是 final 的项目不能标为草稿')
    const restored = [...versions, { ...versions[0], id: 'restored', kind: 'restored' as const, createdAt: '2026-07-18T04:00:00.000Z' }]
    expect(writingChainErrors(project, restored)).toContain('定稿项目的最新版本必须是 final')
  })

  it('accepts an initial and frozen final for a no-rewrite diagnostic brief', () => {
    const diagnostic = { ...project, id: 'diagnostic-writing', weekId: 1, workType: 'practice' as const }
    const diagnosticVersions = [
      { ...versions[0], id: 'diagnostic-initial', projectId: diagnostic.id },
      { ...versions[3], id: 'diagnostic-final', projectId: diagnostic.id },
    ]
    expect(writingChainErrors(diagnostic, diagnosticVersions)).toEqual([])
    expect(writingChainErrors(diagnostic, [diagnosticVersions[1]]).join(' ')).toMatch(/initial/)
  })
})

it('ignores later feedback snapshots without losing a valid final or inventing a missing language revision', () => {
  const snapshot = { ...versions[2], id: 'feedback-source', sourceSnapshot: true, createdAt: '2026-09-05T00:00:00.000Z' }
  expect(portfolioEligibility(project, createPortfolioSlots()[0], [...versions, snapshot]).eligible).toBe(true)
  expect(writingChainErrors(project, [versions[0], versions[1], { ...snapshot, createdAt: versions[2].createdAt }, versions[3]])).toEqual([])
  expect(portfolioEligibility(project, createPortfolioSlots()[0], [versions[0], versions[3]]).eligible).toBe(true)
})
