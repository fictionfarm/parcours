import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { reconcileInterruptedSessions } from '@/lib/learningSessions'

const databases: ParcoursDatabase[] = []

afterEach(async () => {
  await Promise.all(databases.splice(0).map((database) => database.delete()))
})

describe('interrupted learning sessions', () => {
  it('closes stale active sessions on startup and preserves their recorded task time', async () => {
    const database = new ParcoursDatabase(`session-reconcile-${crypto.randomUUID()}`)
    databases.push(database)
    await database.tasks.add({
      id: 'task-stale', weekId: 3, category: 'grammar', title: '语法', required: true,
      plannedMinutes: 120, actualMinutes: 0, scheduledDate: '2026-07-25', status: 'in-progress',
      updatedAt: '2026-07-25T08:00:00.000Z',
    })
    await database.sessions.add({
      id: 'session-stale', kind: 'practice', taskId: 'task-stale', unitId: 'grammar-week-3',
      startedAt: '2026-07-25T08:00:00.000Z', lastActiveAt: '2026-07-25T08:00:42.000Z',
      activeSeconds: 42, status: 'active',
    })

    await reconcileInterruptedSessions(database, '2026-07-26T09:00:00.000Z')

    expect(await database.sessions.get('session-stale')).toMatchObject({
      status: 'abandoned', endedAt: '2026-07-26T09:00:00.000Z', activeSeconds: 42,
    })
    expect(await database.tasks.get('task-stale')).toMatchObject({ status: 'in-progress', actualMinutes: 1 })
  })
})

it.each([
  { label: 'saved initial version', draft: undefined, version: 'Bonjour, je m’appelle Lin.', projectWeek: 3, expected: 'in-progress' },
  { label: 'substantive draft', draft: 'Je suis étudiant.', version: undefined, projectWeek: 3, expected: 'in-progress' },
  { label: 'empty project', draft: '', version: undefined, projectWeek: 3, expected: 'planned' },
  { label: 'whitespace and punctuation', draft: ' \n … ! ', version: '   ', projectWeek: 3, expected: 'planned' },
  { label: 'writing in another week', draft: 'Une autre histoire.', version: 'Texte sauvegardé.', projectWeek: 4, expected: 'planned' },
])('reconciles a zero-second writing session using $label without inventing time or completion', async ({ draft, version, projectWeek, expected }) => {
  const database = new ParcoursDatabase(`writing-evidence-${crypto.randomUUID()}`)
  databases.push(database)
  const timestamp = '2026-09-05T08:00:00.000Z'
  await database.tasks.add({
    id: 'task-w3-writing', weekId: 3, category: 'writing', title: 'Je me présente', required: true,
    plannedMinutes: 180, actualMinutes: 0, scheduledDate: '2026-09-23', status: 'in-progress', updatedAt: timestamp,
  })
  await database.writingProjects.add({
    id: 'written-project', weekId: projectWeek, title: 'Je me présente', level: 'A1', genre: '自我介绍', workType: 'practice',
    targetMin: 60, targetMax: 80, timed: false, status: 'draft', draftBody: draft, createdAt: timestamp, updatedAt: timestamp,
  })
  if (version !== undefined) await database.writingVersions.add({
    id: 'saved-version', projectId: 'written-project', kind: 'initial', body: version, note: '', wordCount: 5, createdAt: timestamp,
  })
  await database.sessions.add({
    id: 'quick-writing', kind: 'writing', taskId: 'task-w3-writing', sourceId: 'written-project',
    startedAt: timestamp, lastActiveAt: timestamp, activeSeconds: 0, status: 'active',
  })

  await reconcileInterruptedSessions(database, '2026-09-05T08:00:00.400Z')

  expect(await database.tasks.get('task-w3-writing')).toMatchObject({ status: expected, actualMinutes: 0 })
  expect((await database.tasks.get('task-w3-writing'))?.completedAt).toBeUndefined()
  expect(await database.sessions.get('quick-writing')).toMatchObject({ status: 'abandoned', activeSeconds: 0 })
  expect(await database.writingProjects.get('written-project')).toMatchObject({ draftBody: draft })
})
