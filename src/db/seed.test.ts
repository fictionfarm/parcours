import { describe, expect, it, vi } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { curriculumWeeks } from '@/data/curriculum'
import { LESSON_INPUT_TASK_TITLE } from '@/lib/learningPath'
import {
  buildPlanTasks,
  createPlan,
  ensureDiagnosticTaskSchedule,
  ensureLearnerPath,
  resetLearnerData,
} from '@/db/seed'

async function withDatabase(run: (database: ParcoursDatabase) => Promise<void>): Promise<void> {
  const database = new ParcoursDatabase(`parcours-seed-test-${crypto.randomUUID()}`)
  try {
    await database.open()
    await run(database)
  } finally {
    database.close()
    await database.delete()
  }
}

async function populateEveryTable(database: ParcoursDatabase): Promise<void> {
  const tables = database.tables
  await database.transaction('rw', tables, async () => {
    await Promise.all(tables.map((table) => table.put({ id: `seed-${table.name}` })))
  })
}

async function tableCounts(database: ParcoursDatabase): Promise<Record<string, number>> {
  return Object.fromEntries(await Promise.all(
    database.tables.map(async (table) => [table.name, await table.count()] as const),
  ))
}

describe('plan task seed', () => {
  it('seeds lesson listening for all formal weeks while retaining the two setup descriptions', () => {
    const tasks = buildPlanTasks('2026-09-05')
    const input = tasks.filter((task) => task.category === 'input')
    expect(input.filter((task) => task.weekId >= 3)).toHaveLength(62)
    expect(input.filter((task) => task.weekId >= 3).every((task) => task.title === LESSON_INPUT_TASK_TITLE)).toBe(true)
    expect(input[0].title).toBe(`阅读与听力 · ${curriculumWeeks[0].input}`)
    expect(input[1].title).toBe(`阅读与听力 · ${curriculumWeeks[1].input}`)
  })

  it('migrates only unfinished automatic input titles without changing evidence, user titles or completed history', async () => {
    await withDatabase(async (database) => {
      await createPlan('2026-09-05', database)
      for (const weekId of [3, 4, 5, 64]) await database.tasks.update(`task-w${weekId}-input`, {
        title: `阅读与听力 · ${curriculumWeeks[weekId - 1].input}`,
      })
      await database.tasks.update('task-w3-input', { status: 'in-progress', actualMinutes: 4 })
      await database.tasks.update('task-w4-input', { title: '我的电影听力笔记' })
      await database.tasks.update('task-w5-input', { status: 'completed', actualMinutes: 13, completedAt: '2026-09-05T10:00:00Z' })
      const before = await database.tasks.toArray()
      const source = before.find((task) => task.id === 'task-w3-input')!
      await database.tasks.add({ ...source, id: 'custom-input-task' })

      expect(await ensureLearnerPath(database)).toBe(true)

      for (const weekId of [3, 64]) {
        const original = before.find((task) => task.id === `task-w${weekId}-input`)!
        const migrated = await database.tasks.get(original.id)
        expect(typeof migrated?.updatedAt).toBe('string')
        expect(migrated).toEqual({ ...original, title: LESSON_INPUT_TASK_TITLE, updatedAt: migrated?.updatedAt })
      }
      for (const weekId of [1, 2, 4, 5]) expect(await database.tasks.get(`task-w${weekId}-input`))
        .toEqual(before.find((task) => task.id === `task-w${weekId}-input`))
      expect(await database.tasks.get('custom-input-task')).toEqual({ ...source, id: 'custom-input-task' })
      expect(await ensureLearnerPath(database)).toBe(false)
    })
  })
  it('starts with language practice and keeps optional setup work out of the required path', async () => {
    await withDatabase(async (database) => {
      await createPlan('2026-09-05', database)
      const required = (await database.tasks.toArray()).filter((task) => task.required && task.weekId <= 2)
      expect(required.map((task) => task.id)).toEqual(['task-w1-grammar'])
      expect((await database.tasks.toArray()).filter((task) => task.status === 'completed')).toHaveLength(0)
    })
  })

  it('lets a learner with a known level enter the relevant course without a mandatory diagnosis', async () => {
    await withDatabase(async (database) => {
      await createPlan('2026-09-05', database, { currentLevel: 'B1' })
      expect((await database.settings.get('primary'))?.startDate).toBe('2026-09-05')
      expect((await database.settings.get('primary'))?.placementStartWeek).toBe(21)
      const required = (await database.tasks.toArray()).filter((task) => task.required)
      expect(Math.min(...required.map((task) => task.weekId))).toBe(21)
    })
  })

  it('retires old chores without inventing completion, deleting history or moving dates', async () => {
    await withDatabase(async (database) => {
      await createPlan('2026-08-24', database)
      await database.tasks.update('task-w1-input', { required: true, status: 'completed', actualMinutes: 12, completedAt: '2026-08-24T10:00:00Z' })
      await database.tasks.update('task-w2-input', { required: true })
      const original = await database.tasks.get('task-w1-input')
      expect(await ensureLearnerPath(database)).toBe(true)
      expect(await database.tasks.get('task-w1-input')).toMatchObject({
        status: 'completed', actualMinutes: 12, completedAt: original?.completedAt, scheduledDate: original?.scheduledDate, required: false,
      })
      expect(await database.tasks.get('task-w2-input')).toMatchObject({ required: false, status: 'planned' })
      expect(await database.tasks.count()).toBe(320)
      expect(await ensureLearnerPath(database)).toBe(false)
    })
  })
  it('creates five deterministic tasks for all 64 weeks', () => {
    const tasks = buildPlanTasks('2026-07-18')
    expect(tasks).toHaveLength(320)
    expect(new Set(tasks.map((task) => task.id)).size).toBe(320)
    expect(tasks.filter((task) => task.weekId === 1).reduce((sum, task) => sum + task.plannedMinutes, 0)).toBe(600)
    expect(tasks.find((task) => task.id === 'task-w3-input')?.scheduledDate).toBe('2026-08-01')
    expect(tasks.find((task) => task.id === 'task-w3-vocabulary')?.scheduledDate).toBe('2026-08-02')
  })

  it('repairs the first diagnostic week for existing plans without moving completed work', async () => {
    await withDatabase(async (database) => {
      await createPlan('2026-08-24', database)
      await database.tasks.update('task-w1-input', {
        scheduledDate: '2026-08-26',
      })
      await database.tasks.update('task-w1-vocabulary', {
        scheduledDate: '2026-08-24',
        status: 'completed',
        completedAt: '2026-08-24T10:00:00.000Z',
      })

      expect(await ensureDiagnosticTaskSchedule(database)).toBe(true)
      expect((await database.tasks.get('task-w1-input'))?.scheduledDate).toBe(
        '2026-08-24',
      )
      expect(
        (await database.tasks.get('task-w1-vocabulary'))?.scheduledDate,
      ).toBe('2026-08-24')
      expect(await ensureDiagnosticTaskSchedule(database)).toBe(false)
    })
  })

  it('resets every current table after all tables have learner data', async () => {
    await withDatabase(async (database) => {
      await populateEveryTable(database)
      const populatedCounts = await tableCounts(database)
      expect(Object.keys(populatedCounts)).toHaveLength(29)
      expect(populatedCounts).toHaveProperty('materialStudies', 1)
      expect(populatedCounts).toHaveProperty('lessonStudies', 1)
      expect(Object.values(populatedCounts).every((count) => count === 1)).toBe(true)

      await resetLearnerData(database)

      const resetCounts = await tableCounts(database)
      expect(Object.keys(resetCounts)).toHaveLength(29)
      expect(resetCounts).toHaveProperty('materialStudies', 0)
      expect(resetCounts).toHaveProperty('lessonStudies', 0)
      expect(Object.values(resetCounts).every((count) => count === 0)).toBe(true)
    })
  })

  it('rolls back every clear when one table fails during reset', async () => {
    await withDatabase(async (database) => {
      await populateEveryTable(database)
      const failingTable = database.tables.find((table) => table.name === 'writingCorrections')
      if (!failingTable) throw new Error('测试表 writingCorrections 不存在')
      const originalClear = failingTable.clear.bind(failingTable)
      const clearSpy = vi.spyOn(failingTable, 'clear').mockImplementationOnce(
        () => originalClear().then(() => {
          throw new Error('forced reset failure')
        }),
      )

      try {
        await expect(resetLearnerData(database)).rejects.toThrow(/forced reset failure/)
      } finally {
        clearSpy.mockRestore()
      }

      const rolledBackCounts = await tableCounts(database)
      expect(Object.keys(rolledBackCounts)).toHaveLength(29)
      expect(rolledBackCounts).toHaveProperty('materialStudies', 1)
      expect(rolledBackCounts).toHaveProperty('lessonStudies', 1)
      expect(Object.values(rolledBackCounts).every((count) => count === 1)).toBe(true)
    })
  })
})
