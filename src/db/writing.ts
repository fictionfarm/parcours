import { db, type ParcoursDatabase } from '@/db/db'
import { createId } from '@/lib/ids'
import { portfolioEligibility } from '@/lib/portfolio'
import { writingVersionErrors } from '@/lib/writingValidation'
import { countFrenchWords } from '@/lib/frenchWordCount'
import { recordEvidence } from '@/lib/learningEvidence'
import type { WritingVersion } from '@/types/domain'

export async function saveWritingVersion(
  projectId: string,
  version: WritingVersion,
  database: ParcoursDatabase = db,
): Promise<{ releasedPortfolioSlot: boolean }> {
  if (version.projectId !== projectId) throw new Error('写作版本与项目不匹配')

  return database.transaction('rw', database.writingProjects, database.writingVersions, database.portfolioSlots, async () => {
    const project = await database.writingProjects.get(projectId)
    if (!project) throw new Error('写作项目不存在')

    const existingVersions = await database.writingVersions.where('projectId').equals(projectId).toArray()
    const shouldPreserveInitial =
      version.kind === 'final' &&
      !existingVersions.some((item) => item.kind === 'initial')
    const finalTime = Date.parse(version.createdAt)
    const preservedInitial: WritingVersion | undefined = shouldPreserveInitial
      ? {
          ...version,
          id: createId('writing-version'),
          kind: 'initial',
          note: project.weekId === 1 ? '冻结前自动保留的诊断原稿' : '直接定稿前自动保留的原稿',
          createdAt: Number.isFinite(finalTime)
            ? new Date(finalTime - 1).toISOString()
            : version.createdAt,
        }
      : undefined
    const versionsForValidation = preservedInitial
      ? [...existingVersions, preservedInitial]
      : existingVersions
    const validationErrors = [
      ...(preservedInitial
        ? writingVersionErrors(project, existingVersions, preservedInitial)
        : []),
      ...writingVersionErrors(project, versionsForValidation, version),
    ]
    if (validationErrors.length) throw new Error(validationErrors.join('；'))

    const linkedSlots = await database.portfolioSlots.where('projectId').equals(projectId).toArray()
    const releasedPortfolioSlot = Boolean(project.portfolioSlotId || linkedSlots.length)
    if (linkedSlots.length) {
      await database.portfolioSlots.where('projectId').equals(projectId).modify({ projectId: undefined })
    }

    if (preservedInitial) {
      await database.writingVersions.bulkAdd([preservedInitial, version])
    } else {
      await database.writingVersions.add(version)
    }
    await database.writingProjects.where('id').equals(projectId).modify((stored) => {
      stored.status = version.kind === 'final' ? 'final' : 'draft'
      delete stored.portfolioSlotId
      stored.updatedAt = version.createdAt
    })

    return { releasedPortfolioSlot }
  })
}

/** Repair completion from a durable final, without creating another version or adding study time. */
export async function completeSavedWritingFinal(
  projectId: string,
  taskId?: string,
  database: ParcoursDatabase = db,
): Promise<{ versionId: string; taskCompleted: boolean } | undefined> {
  let stage = '定稿核验'
  try {
    return await database.transaction('rw', [database.writingProjects, database.writingVersions, database.tasks,
      database.sessions, database.evidenceEvents, database.skillStates], async () => {
      const project = await database.writingProjects.get(projectId)
      if (!project || project.status !== 'final') return undefined
      const versions = (await database.writingVersions.where('projectId').equals(projectId).toArray())
        .filter((version) => !version.sourceSnapshot)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      const final = versions.at(-1)
      if (!final || final.kind !== 'final') return undefined
      const errors = writingVersionErrors(project, versions.filter((version) => version.id !== final.id),
        { ...final, wordCount: countFrenchWords(final.body) })
      if (errors.length || !Number.isFinite(Date.parse(final.createdAt))) throw new Error(errors.join('；') || '定稿时间无效')
      const task = taskId ? await database.tasks.get(taskId) : undefined
      if (taskId && (!task || task.category !== 'writing' || task.weekId !== project.weekId))
        throw new Error('定稿与课程写作任务不匹配')
      if (task?.status === 'skipped') return undefined

      stage = '写作证据保存'
      await recordEvidence({
        kind: 'writing-revision', domain: 'writing', componentKey: `project-${project.id}`, contribution: 1.1,
        occurredAt: final.createdAt, sourceTable: 'writingVersions', sourceId: final.id,
        summary: `保存写作定稿：${project.title}`, metadata: { wordCount: countFrenchWords(final.body) },
      }, database)
      if (!task) return { versionId: final.id, taskCompleted: false }

      stage = '课程完成记录保存'
      const completedAt = task.completedAt ?? final.createdAt
      if (task.status !== 'completed') {
        const sessions = await database.sessions.where('taskId').equals(task.id).toArray()
        const seconds = sessions.reduce((sum, session) => sum + Math.max(0, session.activeSeconds), 0)
        await database.tasks.update(task.id, {
          status: 'completed', completedAt, actualMinutes: Math.min(1_440, Math.round(seconds / 60)),
          updatedAt: new Date().toISOString(),
        })
      }
      // Also repairs an older partial save where status committed before its route evidence.
      await recordEvidence({
        kind: 'task-completed', domain: 'route', componentKey: `week-${task.weekId}-${task.category}`,
        contribution: 1, occurredAt: completedAt, sourceTable: 'tasks', sourceId: task.id,
        summary: `完成任务：${task.title}`,
      }, database)
      return { versionId: final.id, taskCompleted: true }
    })
  } catch (error) {
    throw new Error(`定稿已保存；${stage}失败，完成记录尚未全部提交。可重试完成记录或重新进入本页，原版本无需重存。${error instanceof Error ? error.message : ''}`, { cause: error })
  }
}

export async function restoreWritingVersion(
  projectId: string,
  source: WritingVersion,
  database: ParcoursDatabase = db,
): Promise<WritingVersion> {
  const timestamp = new Date().toISOString()
  const restored: WritingVersion = {
    ...source,
    id: createId('writing-version'),
    projectId,
    kind: 'restored',
    sourceSnapshot: undefined,
    note: `恢复自 ${source.createdAt}`,
    createdAt: timestamp,
  }
  await database.transaction('rw', database.writingProjects, database.writingVersions, database.portfolioSlots, async () => {
    const project = await database.writingProjects.get(projectId)
    if (!project) throw new Error('写作项目不存在')
    await database.writingVersions.add(restored)
    await database.portfolioSlots.where('projectId').equals(projectId).modify({ projectId: undefined })
    await database.writingProjects.update(projectId, {
      status: 'draft',
      portfolioSlotId: undefined,
      updatedAt: timestamp,
    })
  })
  return restored
}

export async function assignWritingToPortfolio(
  projectId: string,
  slotId: string | undefined,
  database: ParcoursDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.portfolioSlots, database.writingProjects, database.writingVersions, async () => {
    const project = await database.writingProjects.get(projectId)
    if (!project) throw new Error('写作项目不存在')
    if (slotId) {
      const slot = await database.portfolioSlots.get(slotId)
      if (!slot) throw new Error('作品集槽位不存在')
      if (slot.projectId && slot.projectId !== projectId) throw new Error('这个作品集槽位已被占用')
      const versions = await database.writingVersions.where('projectId').equals(projectId).toArray()
      const eligibility = portfolioEligibility(project, slot, versions)
      if (!eligibility.eligible) throw new Error(eligibility.reasons.join('；'))
    }
    await database.portfolioSlots.where('projectId').equals(projectId).modify({ projectId: undefined })
    if (slotId) await database.portfolioSlots.update(slotId, { projectId })
    const timestamp = new Date().toISOString()
    await database.writingProjects.update(projectId, {
      portfolioSlotId: slotId,
      updatedAt: timestamp > project.updatedAt ? timestamp : project.updatedAt,
    })
  })
}
