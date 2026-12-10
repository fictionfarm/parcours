import type { PortfolioSlot, PortfolioSlotType, WritingProject, WritingVersion, WritingWorkType } from '@/types/domain'

export const WRITING_WORK_TYPE_LABELS: Record<WritingWorkType, string> = {
  practice: '练习（不进入结业作品集）',
  'formal-letter': '正式信',
  argumentative: '论证文',
  'arts-review': '电影或艺术评论',
  narrative: '叙事文',
  'long-form': '600–1000 词长文',
  'timed-b2': '限时 B2 写作',
}

export const PORTFOLIO_SLOT_BLUEPRINT: readonly PortfolioSlot[] = [
  { id: 'formal-letter-1', type: 'formal-letter', label: '正式信 1', position: 1 },
  { id: 'formal-letter-2', type: 'formal-letter', label: '正式信 2', position: 2 },
  { id: 'argumentative-1', type: 'argumentative', label: '论证文 1', position: 3 },
  { id: 'argumentative-2', type: 'argumentative', label: '论证文 2', position: 4 },
  { id: 'arts-review-1', type: 'arts-review', label: '电影或艺术评论', position: 5 },
  { id: 'narrative-1', type: 'narrative', label: '叙事文', position: 6 },
  { id: 'long-form-1', type: 'long-form', label: '600–1000 词长文', position: 7 },
  { id: 'timed-b2-1', type: 'timed-b2', label: '限时 B2 写作', position: 8 },
] as const

export const PORTFOLIO_WORD_LIMITS: Record<PortfolioSlotType, readonly [number, number]> = {
  'formal-letter': [250, 350],
  argumentative: [250, 350],
  'arts-review': [250, 350],
  narrative: [180, 350],
  'long-form': [600, 1_000],
  'timed-b2': [250, 350],
}

export function createPortfolioSlots(): PortfolioSlot[] {
  return PORTFOLIO_SLOT_BLUEPRINT.map((slot) => ({ ...slot }))
}

export function isCanonicalPortfolioLayout(slots: PortfolioSlot[]): boolean {
  if (slots.length !== PORTFOLIO_SLOT_BLUEPRINT.length) return false
  const byId = new Map(slots.map((slot) => [slot.id, slot]))
  return PORTFOLIO_SLOT_BLUEPRINT.every((expected) => {
    const actual = byId.get(expected.id)
    return actual?.type === expected.type && actual.label === expected.label && actual.position === expected.position
  })
}

function chronologicalVersions(versions: WritingVersion[]): WritingVersion[] {
  return [...versions].sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
}

export function writingChainErrors(project: WritingProject, versions: WritingVersion[]): string[] {
  const ordered = chronologicalVersions(versions.filter((version) => version.projectId === project.id && version.sourceSnapshot !== true))
  const errors: string[] = []
  const required = ['initial', ...(['revision-content', 'revision-language'] as const).filter((kind) => ordered.some((version) => version.kind === kind)), 'final'] as const
  let cursor = -1
  for (const kind of required) {
    const nextIndex = ordered.findIndex((version, index) => index > cursor && version.kind === kind)
    if (nextIndex === -1) {
      if (project.status === 'final') errors.push(`定稿缺少${kind}版本`)
      break
    }
    cursor = nextIndex
  }
  const latest = ordered.at(-1)
  if (project.status === 'final' && latest?.kind !== 'final') errors.push('定稿项目的最新版本必须是 final')
  if (project.status === 'draft' && latest?.kind === 'final') errors.push('最新版本是 final 的项目不能标为草稿')
  if (latest && project.updatedAt < latest.createdAt) errors.push('项目更新时间早于最新版本')
  return errors
}

export interface PortfolioEligibility {
  eligible: boolean
  reasons: string[]
  finalWordCount?: number
}

export function portfolioEligibility(
  project: WritingProject,
  slot: PortfolioSlot,
  versions: WritingVersion[],
): PortfolioEligibility {
  const reasons = writingChainErrors(project, versions)
  const latest = chronologicalVersions(versions.filter((version) => version.projectId === project.id && version.sourceSnapshot !== true)).at(-1)
  if (project.status !== 'final') reasons.push('只有定稿可以进入作品集')
  if (project.workType !== slot.type) reasons.push(`作品类型必须是“${WRITING_WORK_TYPE_LABELS[slot.type]}”`)
  if (!latest || latest.kind !== 'final') reasons.push('缺少当前有效定稿')
  const wordCount = latest?.kind === 'final' ? latest.wordCount : undefined
  const [minimum, maximum] = PORTFOLIO_WORD_LIMITS[slot.type]
  if (wordCount !== undefined && (wordCount < minimum || wordCount > maximum)) {
    reasons.push(`该槽位要求 ${minimum}–${maximum} 词，当前为 ${wordCount} 词`)
  }
  if (slot.type === 'timed-b2' && (!project.timed || project.level !== 'B2')) {
    reasons.push('限时 B2 槽位要求 B2 等级并勾选限时完成')
  }
  return { eligible: reasons.length === 0, reasons: [...new Set(reasons)], finalWordCount: wordCount }
}
