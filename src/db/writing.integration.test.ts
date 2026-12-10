import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { exportBackup } from '@/db/backup'
import { ParcoursDatabase } from '@/db/db'
import { createPlan } from '@/db/seed'
import { assignWritingToPortfolio, completeSavedWritingFinal, restoreWritingVersion, saveWritingVersion } from '@/db/writing'
import type { WritingProject, WritingVersion } from '@/types/domain'

const database = new ParcoursDatabase(`parcours-writing-test-${crypto.randomUUID()}`)
const body = Array.from({ length: 260 }, () => 'bonjour').join(' ')
const project: WritingProject = {
  id: 'project-final', title: 'Lettre formelle', level: 'B2', genre: 'lettre', workType: 'formal-letter',
  targetMin: 250, targetMax: 350, timed: false, status: 'final', createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T05:00:00.000Z',
}
const versions: WritingVersion[] = [
  ['initial', '2026-07-18T01:00:00.000Z'],
  ['revision-content', '2026-07-18T02:00:00.000Z'],
  ['revision-language', '2026-07-18T03:00:00.000Z'],
  ['final', '2026-07-18T04:00:00.000Z'],
].map(([kind, createdAt], index) => ({
  id: `version-${index}`, projectId: project.id, kind: kind as WritingVersion['kind'], body,
  note: index ? '修改证据' : '', wordCount: 260, createdAt,
}))

beforeAll(async () => {
  await createPlan('2026-07-18', database)
  await database.writingProjects.add(project)
  await database.writingVersions.bulkAdd(versions)
})

afterAll(async () => {
  database.close()
  await database.delete()
})

describe('atomic writing and portfolio operations', () => {
  it('assigns only an eligible type and word range', async () => {
    await expect(assignWritingToPortfolio(project.id, 'long-form-1', database)).rejects.toThrow(/作品类型|600/)
    await assignWritingToPortfolio(project.id, 'formal-letter-1', database)
    expect(await database.portfolioSlots.get('formal-letter-1')).toMatchObject({ projectId: project.id })
    expect(await database.writingProjects.get(project.id)).toMatchObject({ portfolioSlotId: 'formal-letter-1' })
  })

  it('restoring a portfolio final releases both references in the same transaction', async () => {
    const source = versions[0]
    await restoreWritingVersion(project.id, source, database)
    const restoredProject = await database.writingProjects.get(project.id)
    expect(restoredProject?.status).toBe('draft')
    expect(restoredProject?.portfolioSlotId).toBeUndefined()
    expect(await database.portfolioSlots.where('projectId').equals(project.id).count()).toBe(0)
    const backup = await exportBackup(database)
    expect(backup.data.writingProjects.find(({ id }) => id === project.id)?.status).toBe('draft')
  })

  it('releases an existing slot before a newer final can invalidate the portfolio', async () => {
    const timestamp = new Date(Date.now() + 1_000).toISOString()
    const revisedBody = Array.from({ length: 260 }, () => 'salut').join(' ')
    await saveWritingVersion(project.id, {
      id: 'version-new-valid-final', projectId: project.id, kind: 'final', body: revisedBody,
      note: '重新定稿', wordCount: 260, createdAt: timestamp,
    }, database)
    await assignWritingToPortfolio(project.id, 'formal-letter-1', database)

    await expect(saveWritingVersion(project.id, {
      id: 'version-new-invalid-final', projectId: project.id, kind: 'final', body: 'bonjour',
      note: '新的短定稿', wordCount: 1, createdAt: new Date(Date.now() + 2_000).toISOString(),
    }, database)).rejects.toThrow(/250–350.*1 词/)

    expect(await database.portfolioSlots.where('projectId').equals(project.id).count()).toBe(1)
    const updatedProject = await database.writingProjects.get(project.id)
    expect(updatedProject?.status).toBe('final')
    expect(updatedProject?.portfolioSlotId).toBe('formal-letter-1')
    const backup = await exportBackup(database)
    expect(backup.schemaVersion).toBeGreaterThan(0)
  })

  it('atomically preserves an initial snapshot when freezing the diagnostic draft', async () => {
    const diagnostic: WritingProject = {
      id: 'writing-diagnostic-freeze', weekId: 1, title: 'Pourquoi est-ce que j’apprends le français ?',
      level: 'diagnostic', genre: '诊断性自述', workType: 'practice', targetMin: 50, targetMax: 150,
      timed: false, status: 'draft', createdAt: '2026-08-31T08:00:00.000Z', updatedAt: '2026-08-31T08:00:00.000Z',
    }
    const diagnosticBody = Array.from({ length: 53 }, () => 'mot').join(' ')
    await database.writingProjects.add(diagnostic)

    await saveWritingVersion(diagnostic.id, {
      id: 'writing-diagnostic-final', projectId: diagnostic.id, kind: 'final', body: diagnosticBody,
      note: '', wordCount: 53, createdAt: '2026-08-31T08:10:00.000Z',
    }, database)

    const saved = await database.writingVersions.where('projectId').equals(diagnostic.id).sortBy('createdAt')
    expect(saved.map(({ kind }) => kind)).toEqual(['initial', 'final'])
    expect(saved[0]).toMatchObject({ body: diagnosticBody, wordCount: 53 })
    expect(await database.writingProjects.get(diagnostic.id)).toMatchObject({ status: 'final' })
    const diagnosticBackup = await exportBackup(database)
    expect(diagnosticBackup.schemaVersion).toBeGreaterThan(0)
  })
})

it('creates an ordinary restored version without mutating its feedback snapshot source', async () => {
  const snapshotProject = { ...project, id: 'snapshot-restore', status: 'draft' as const }
  const snapshot = { ...versions[2], id: 'source-snapshot', projectId: snapshotProject.id, sourceSnapshot: true }
  await database.writingProjects.add(snapshotProject)
  await database.writingVersions.add(snapshot)
  const restored = await restoreWritingVersion(snapshotProject.id, snapshot, database)
  expect(restored.kind).toBe('restored')
  expect(restored.sourceSnapshot).toBeUndefined()
  expect(restored.id).not.toBe(snapshot.id)
  expect((await database.writingVersions.get(snapshot.id))?.sourceSnapshot).toBe(true)
})

async function makeCompletionFixture() {
  const store = new ParcoursDatabase(`writing-completion-${crypto.randomUUID()}`)
  const taskId = 'task-w37-writing'
  const finalProject = { ...project, id: 'recover-final', weekId: 37 }
  const finalVersions = versions.map((version) => ({ ...version, projectId: finalProject.id }))
  await store.writingProjects.add(finalProject)
  await store.writingVersions.bulkAdd(finalVersions)
  await store.tasks.add({ id: taskId, weekId: 37, category: 'writing', title: '本课写作', required: true,
    plannedMinutes: 15, actualMinutes: 0, scheduledDate: '2026-07-18', status: 'in-progress', updatedAt: project.updatedAt })
  await store.sessions.add({ id: 'real-time', kind: 'writing', taskId, sourceId: finalProject.id,
    startedAt: project.createdAt, lastActiveAt: '2026-07-18T00:02:05.000Z', activeSeconds: 125, status: 'abandoned' })
  return { store, taskId, finalProject, finalVersions }
}

describe('durable writing completion recovery', () => {
  it.each(['writing', 'route'] as const)('keeps the final but rolls back completion when %s evidence fails, then retries idempotently', async (failedDomain) => {
    const { store, taskId, finalProject, finalVersions } = await makeCompletionFixture()
    try {
      const originalAdd = store.evidenceEvents.add.bind(store.evidenceEvents)
      const add = vi.spyOn(store.evidenceEvents, 'add').mockImplementation((event) => {
        if (event.domain === failedDomain) throw new Error('合成存储失败')
        return originalAdd(event)
      })
      await expect(completeSavedWritingFinal(finalProject.id, taskId, store))
        .rejects.toThrow(failedDomain === 'writing' ? /定稿已保存；写作证据保存失败/ : /定稿已保存；课程完成记录保存失败/)
      expect(await store.writingVersions.toArray()).toEqual(finalVersions)
      expect(await store.writingProjects.get(finalProject.id)).toEqual(finalProject)
      expect((await store.tasks.get(taskId))?.status).toBe('in-progress')
      expect(await store.evidenceEvents.count()).toBe(0)
      expect(await store.skillStates.count()).toBe(0)
      add.mockRestore()

      await completeSavedWritingFinal(finalProject.id, taskId, store)
      const completed = await store.tasks.get(taskId)
      const evidence = await store.evidenceEvents.toArray()
      expect(completed).toMatchObject({ status: 'completed', actualMinutes: 2, completedAt: finalVersions.at(-1)!.createdAt })
      expect(evidence).toHaveLength(2)
      expect(evidence.find((event) => event.domain === 'writing')?.sourceId).toBe(finalVersions.at(-1)!.id)
      expect(evidence.find((event) => event.domain === 'route')?.sourceId).toBe(taskId)
      await completeSavedWritingFinal(finalProject.id, taskId, store)
      expect(await store.tasks.get(taskId)).toEqual(completed)
      expect(await store.evidenceEvents.toArray()).toEqual(evidence)
      expect(await store.writingVersions.toArray()).toEqual(finalVersions)
      expect((await store.sessions.toArray()).map((session) => session.activeSeconds)).toEqual([125])
    } finally { vi.restoreAllMocks(); await store.delete() }
  })

  it.each(['changed-task', 'snapshot-only', 'restored-project', 'invalid-final'] as const)('does not claim course completion from %s', async (kind) => {
    const { store, taskId, finalProject, finalVersions } = await makeCompletionFixture()
    try {
      if (kind === 'changed-task') await store.tasks.update(taskId, { weekId: 38 })
      if (kind === 'snapshot-only') await store.writingVersions.update(finalVersions.at(-1)!.id, { sourceSnapshot: true })
      if (kind === 'restored-project') await store.writingProjects.update(finalProject.id, { status: 'draft' })
      if (kind === 'invalid-final') await store.writingVersions.update(finalVersions.at(-1)!.id, { body: 'bonjour' })
      const request = completeSavedWritingFinal(finalProject.id, taskId, store)
      if (kind === 'changed-task' || kind === 'invalid-final') await expect(request).rejects.toThrow(/定稿核验失败/)
      else expect(await request).toBeUndefined()
      expect((await store.tasks.get(taskId))?.status).toBe('in-progress')
      expect(await store.evidenceEvents.count()).toBe(0)
    } finally { await store.delete() }
  })

  it('repairs missing route evidence for an already-completed task without rewriting completion time', async () => {
    const { store, taskId, finalProject } = await makeCompletionFixture()
    try {
      const completedAt = '2026-07-18T04:30:00.000Z'
      await store.tasks.update(taskId, { status: 'completed', completedAt })
      const before = await store.tasks.get(taskId)
      await completeSavedWritingFinal(finalProject.id, taskId, store)
      expect(await store.tasks.get(taskId)).toEqual(before)
      expect((await store.evidenceEvents.where('sourceId').equals(taskId).first())?.occurredAt).toBe(completedAt)
    } finally { await store.delete() }
  })
})
