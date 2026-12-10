import type { WritingProject, WritingVersion, WritingVersionKind } from '@/types/domain'
import { curriculumWeeks } from '@/data/curriculum'

export const MIN_WRITING_TARGET_WORDS = 20

const REQUIRED_PREVIOUS: Partial<Record<WritingVersionKind, WritingVersionKind>> = {
  'revision-content': 'initial',
  'revision-language': 'revision-content',
  final: 'initial',
}

function normalizeBody(body: string) {
  return body.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr')
}

export function writingRequiresRewrite(project: WritingProject): boolean {
  return project.weekId
    ? curriculumWeeks[project.weekId - 1]?.writing.rewriteRequired !== false
    : true
}

export function writingTargetErrors(targetMin: number, targetMax: number): string[] {
  const errors: string[] = []
  if (!Number.isInteger(targetMin) || !Number.isInteger(targetMax)) errors.push('目标词数必须是整数')
  if (targetMin < MIN_WRITING_TARGET_WORDS) errors.push(`最少词数不能低于 ${MIN_WRITING_TARGET_WORDS} 词`)
  if (targetMax < targetMin) errors.push('最多词数不能低于最少词数')
  return errors
}

export function writingVersionErrors(
  project: WritingProject,
  versions: WritingVersion[],
  candidate: WritingVersion,
): string[] {
  const errors = writingTargetErrors(project.targetMin, project.targetMax)
  const ordered = [...versions]
    .filter((version) => version.projectId === project.id && version.sourceSnapshot !== true)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))

  if (candidate.projectId !== project.id) errors.push('写作版本与项目不匹配')
  if (candidate.wordCount < project.targetMin || candidate.wordCount > project.targetMax) {
    errors.push(`正文必须达到项目目标 ${project.targetMin}–${project.targetMax} 词，当前为 ${candidate.wordCount} 词`)
  }

  const previousKind = REQUIRED_PREVIOUS[candidate.kind]
  if (previousKind && !ordered.some((version) => version.kind === previousKind)) {
    errors.push(`保存${candidate.kind}前必须先完成${previousKind}版本`)
  }

  const latest = ordered.at(-1)
  if (candidate.kind !== 'initial' && candidate.kind !== 'final' && latest && normalizeBody(latest.body) === normalizeBody(candidate.body)) {
    errors.push('新版本正文必须包含实质修改，不能与上一版本重复')
  }
  if (candidate.kind !== 'initial' && candidate.kind !== 'final' && candidate.note.trim().length < 4) {
    errors.push('修改依据至少需要 4 个字符')
  }
  return [...new Set(errors)]
}
