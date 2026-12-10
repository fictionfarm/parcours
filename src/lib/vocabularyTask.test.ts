import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { vocabularyTaskEvidenceTarget } from '@/legacy/taskNavigation'
import { maybeCompleteVocabularyTask, qualifyingVocabularyEvidenceCount } from '@/legacy/vocabularyEvidenceCount'
import type { VocabularyEntry } from '@/types/domain'

const databases: ParcoursDatabase[] = []

function makeDb() {
  const database = new ParcoursDatabase(`vocabulary-task-${crypto.randomUUID()}`)
  databases.push(database)
  return database
}

async function startTask(database: ParcoursDatabase, id: string, startedAt: string) {
  await database.sessions.add({ id: `session-${id}`, taskId: id, kind: 'reading', startedAt, lastActiveAt: startedAt, activeSeconds: 1, status: 'active' })
}

const entry = (id: string, createdAt: string): VocabularyEntry => ({
  id,
  term: `mot-${id}`,
  lemma: `mot-${id}`,
  meaning: '词',
  partOfSpeech: 'nom',
  genderOrConjugation: 'm.',
  fixedPreposition: '不适用',
  collocations: ['un mot', 'ce mot'],
  wordFamily: 'mot',
  antonymOrConfusable: '不适用',
  personalExample: 'C’est un mot.',
  register: 'neutral',
  topic: 'test',
  level: 'A1',
  source: 'test',
  captureMethod: 'selection',
  isWritingChunk: false,
  epoch: 1,
  epochStartedAt: '2026-07-25',
  checkpointIndex: 0,
  nextReviewDate: '2026-07-26',
  status: 'learning',
  createdAt,
  updatedAt: createdAt,
})

afterEach(async () => {
  await Promise.all(databases.splice(0).map((database) => database.delete()))
})

describe('vocabulary task evidence', () => {
  it('does not complete one course from recalls made later in another course', async () => {
    const database = makeDb()
    for (const week of [21, 22]) {
      const hour = week === 21 ? '09' : '10'
      await database.tasks.add({ id: `task-w${week}-vocabulary`, weekId: week, category: 'vocabulary', title: '词汇', required: true, plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2026-09-10', status: 'in-progress', updatedAt: `2026-09-10T${hour}:00:00.000Z` })
      await database.sessions.add({ id: `course-${week}`, taskId: `task-w${week}-vocabulary`, kind: 'reading', startedAt: `2026-09-10T${hour}:00:00.000Z`, lastActiveAt: `2026-09-10T${hour}:09:59.000Z`, endedAt: `2026-09-10T${hour}:10:00.000Z`, activeSeconds: 600, status: 'completed' })
    }
    await database.vocabularyReviews.bulkAdd(Array.from({ length: 8 }, (_, index) => ({ id: `other-${index}`, entryId: `word-${index}`, recallRate: 1, passed: true, attemptedAt: '2026-09-10T10:05:00.000Z', epoch: 1, checkpointIndex: 0 })))
    expect(await qualifyingVocabularyEvidenceCount('task-w21-vocabulary', database)).toBe(0)
    expect(await maybeCompleteVocabularyTask('task-w21-vocabulary', database)).toBe(false)
    expect(await qualifyingVocabularyEvidenceCount('task-w22-vocabulary', database)).toBe(8)
  })
  it('uses an explicit session binding and keeps ambiguous or free legacy recalls out of course credit', async () => {
    const database = makeDb()
    const taskId = 'task-w21-vocabulary'
    await database.tasks.add({ id: taskId, weekId: 21, category: 'vocabulary', title: '词汇', required: true, plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2026-09-10', status: 'in-progress', updatedAt: '2026-09-10T09:00:00.000Z' })
    for (const [id, task] of [['course', taskId], ['free', undefined]] as const) await database.sessions.add({ id, taskId: task, kind: 'reading', startedAt: '2026-09-10T09:00:00.000Z', lastActiveAt: '2026-09-10T09:10:00.000Z', endedAt: '2026-09-10T09:10:00.000Z', activeSeconds: 600, status: 'completed' })
    for (const [id, sessionId] of [['bound', 'course'], ['unbound', undefined], ['free', 'free'], ['missing', 'missing-session']] as const) await database.vocabularyReviews.add({ id, entryId: id, sessionId, recallRate: 1, passed: true, attemptedAt: '2026-09-10T09:05:00.000Z', epoch: 1, checkpointIndex: 0 })
    expect(await qualifyingVocabularyEvidenceCount(taskId, database)).toBe(1)
    expect(await maybeCompleteVocabularyTask(taskId, database)).toBe(false)
  })
  it('does not treat a later crash-reconciliation time as continuous legacy study', async () => {
    const database = makeDb()
    const taskId = 'task-w21-vocabulary'
    await database.tasks.add({ id: taskId, weekId: 21, category: 'vocabulary', title: '词汇', required: true, plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2026-09-10', status: 'in-progress', updatedAt: '2026-09-10T09:00:00.000Z' })
    await database.sessions.add({ id: 'interrupted', taskId, kind: 'reading', startedAt: '2026-09-10T09:00:00.000Z', lastActiveAt: '2026-09-10T09:10:00.000Z', endedAt: '2026-09-11T09:00:00.000Z', activeSeconds: 600, status: 'abandoned' })
    await database.vocabularyReviews.add({ id: 'later', entryId: 'later-word', recallRate: 1, passed: true, attemptedAt: '2026-09-10T12:00:00.000Z', epoch: 1, checkpointIndex: 0 })
    expect(await qualifyingVocabularyEvidenceCount(taskId, database)).toBe(0)
  })
  it('counts early study from the actual task session, excludes earlier history, and preserves completion on reentry', async () => {
    const database = makeDb()
    const taskId = 'task-w21-vocabulary'
    await database.tasks.add({ id: taskId, weekId: 21, category: 'vocabulary', title: '词汇', required: true, plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2027-01-01', status: 'planned', updatedAt: '2026-09-05T00:00:00.000Z' })
    await database.vocabularyReviews.bulkAdd(Array.from({length:8},(_,i)=>({id:`old-${i}`,entryId:`v${i}`,recallRate:1,passed:true,attemptedAt:'2026-09-04T12:00:00.000Z',epoch:1,checkpointIndex:0})))
    expect(await qualifyingVocabularyEvidenceCount(taskId,database)).toBe(0)
    await startTask(database, taskId, '2026-09-05T10:00:00.000Z')
    expect(await qualifyingVocabularyEvidenceCount(taskId,database)).toBe(0)
    await database.vocabularyReviews.bulkAdd(Array.from({length:8},(_,i)=>({id:`new-${i}`,entryId:`v${i}`,sessionId:`session-${taskId}`,recallRate:1,passed:true,attemptedAt:'2026-09-05T10:01:00.000Z',epoch:1,checkpointIndex:1})))
    expect(await qualifyingVocabularyEvidenceCount(taskId,database)).toBe(8)
    expect(await maybeCompleteVocabularyTask(taskId,database)).toBe(true)
    const completed = await database.tasks.get(taskId)
    await database.sessions.add({id:'reentry',taskId,kind:'reading',startedAt:'2026-09-06T10:00:00.000Z',lastActiveAt:'2026-09-06T10:00:00.000Z',status:'active',activeSeconds:0})
    expect(await qualifyingVocabularyEvidenceCount(taskId,database)).toBe(8)
    expect(await database.tasks.get(taskId)).toMatchObject({status:'completed',completedAt:completed!.completedAt})
  })

  it('completes a regular week after eight distinct successful first recalls', async () => {
    const database = makeDb()
    await startTask(database, 'task-w3-vocabulary', '2026-07-25T00:00:00.000Z')
    await database.tasks.add({
      id: 'task-w3-vocabulary',
      weekId: 3,
      category: 'vocabulary',
      title: '词汇',
      required: true,
      plannedMinutes: 20,
      actualMinutes: 0,
      scheduledDate: '2026-07-25',
      status: 'planned',
      updatedAt: '2026-07-25T00:00:00.000Z',
    })
    await database.vocabulary.bulkAdd(Array.from({ length: 8 }, (_, index) => entry(`v${index}`, `2026-07-25T00:0${index}:00.000Z`)))
    await database.vocabularyReviews.bulkAdd(Array.from({ length: 7 }, (_, index) => ({
      id: `review-${index}`,
      entryId: `v${index}`,
      sessionId: 'session-task-w3-vocabulary',
      recallRate: 1,
      passed: true,
      attemptedAt: `2026-07-25T01:0${index}:00.000Z`,
      epoch: 1,
      checkpointIndex: 0,
    })))

    expect(vocabularyTaskEvidenceTarget(3)).toBe(8)
    expect(await qualifyingVocabularyEvidenceCount('task-w3-vocabulary', database)).toBe(7)
    expect(await maybeCompleteVocabularyTask('task-w3-vocabulary', database)).toBe(false)
    await database.vocabularyReviews.add({
      id: 'review-7', entryId: 'v7', sessionId: 'session-task-w3-vocabulary', recallRate: 1, passed: true,
      attemptedAt: '2026-07-25T01:07:00.000Z', epoch: 1, checkpointIndex: 0,
    })
    expect(await qualifyingVocabularyEvidenceCount('task-w3-vocabulary', database)).toBe(8)
    expect(await maybeCompleteVocabularyTask('task-w3-vocabulary', database)).toBe(true)
    expect(await database.tasks.get('task-w3-vocabulary')).toMatchObject({ status: 'completed' })
    expect(await database.evidenceEvents.where('sourceId').equals('task-w3-vocabulary').count()).toBe(1)
  })

  it('keeps a quick capture pending until it has been recalled successfully', async () => {
    const database = makeDb()
    await startTask(database, 'task-w3-vocabulary', '2026-07-25T00:00:00.000Z')
    await database.tasks.add({
      id: 'task-w3-vocabulary', weekId: 3, category: 'vocabulary', title: '词汇', required: true,
      plannedMinutes: 120, actualMinutes: 0, scheduledDate: '2026-07-25', status: 'planned',
      updatedAt: '2026-07-25T00:00:00.000Z',
    })
    await database.vocabulary.add({
      ...entry('quick', '2026-07-25T08:00:00.000Z'),
      partOfSpeech: '', genderOrConjugation: '', fixedPreposition: '',
      collocations: ['', ''], wordFamily: '', antonymOrConfusable: '', personalExample: '',
    })

    expect(await qualifyingVocabularyEvidenceCount('task-w3-vocabulary', database)).toBe(0)
    await database.vocabularyReviews.add({
      id: 'review-quick', entryId: 'quick', sessionId: 'session-task-w3-vocabulary', recallRate: 1, passed: true,
      attemptedAt: '2026-07-25T09:00:00.000Z', epoch: 1, checkpointIndex: 0,
    })
    expect(await qualifyingVocabularyEvidenceCount('task-w3-vocabulary', database)).toBe(1)
  })

  it('lets a word captured from the input task count after its first recall', async () => {
    const database = makeDb()
    await startTask(database, 'task-w3-vocabulary', '2026-07-25T00:00:00.000Z')
    await database.tasks.add({
      id: 'task-w3-vocabulary', weekId: 3, category: 'vocabulary', title: '词汇', required: true,
      plannedMinutes: 120, actualMinutes: 0, scheduledDate: '2026-07-26', status: 'planned',
      updatedAt: '2026-07-25T00:00:00.000Z',
    })
    await database.vocabulary.add(entry('from-input', '2026-07-25T20:00:00.000Z'))

    expect(await qualifyingVocabularyEvidenceCount('task-w3-vocabulary', database)).toBe(0)
    await database.vocabularyReviews.add({
      id: 'review-from-input', entryId: 'from-input', sessionId: 'session-task-w3-vocabulary', recallRate: 1, passed: true,
      attemptedAt: '2026-07-26T08:00:00.000Z', epoch: 1, checkpointIndex: 0,
    })
    expect(await qualifyingVocabularyEvidenceCount('task-w3-vocabulary', database)).toBe(1)
  })

  it('counts one unit once and lets an unfinished task be completed late', async () => {
    const database = makeDb()
    await startTask(database, 'task-w3-vocabulary', '2026-07-25T00:00:00.000Z')
    await database.tasks.add({
      id: 'task-w3-vocabulary', weekId: 3, category: 'vocabulary', title: '词汇', required: true,
      plannedMinutes: 120, actualMinutes: 0, scheduledDate: '2026-07-25', status: 'planned',
      updatedAt: '2026-07-25T00:00:00.000Z',
    })
    await database.vocabulary.bulkAdd([
      entry('same', '2026-07-25T08:00:00.000Z'),
      entry('future', '2026-08-02T08:00:00.000Z'),
    ])
    await database.vocabularyReviews.bulkAdd([
      { id: 'review-1', entryId: 'same', sessionId: 'session-task-w3-vocabulary', recallRate: 1, passed: true, attemptedAt: '2026-07-26T08:00:00.000Z', epoch: 1, checkpointIndex: 0 },
      { id: 'review-2', entryId: 'same', sessionId: 'session-task-w3-vocabulary', recallRate: 1, passed: true, attemptedAt: '2026-07-28T08:00:00.000Z', epoch: 1, checkpointIndex: 1 },
      { id: 'review-future', entryId: 'future', sessionId: 'session-task-w3-vocabulary', recallRate: 1, passed: true, attemptedAt: '2026-08-02T08:00:00.000Z', epoch: 1, checkpointIndex: 0 },
    ])

    expect(await qualifyingVocabularyEvidenceCount('task-w3-vocabulary', database)).toBe(2)
  })

  it('ignores old captures and failed reviews', async () => {
    const database = makeDb()
    await startTask(database, 'task-w2-vocabulary', '2026-07-25T00:00:00.000Z')
    await database.tasks.add({
      id: 'task-w2-vocabulary',
      weekId: 2,
      category: 'vocabulary',
      title: '词汇',
      required: true,
      plannedMinutes: 20,
      actualMinutes: 0,
      scheduledDate: '2026-07-25',
      status: 'planned',
      updatedAt: '2026-07-25T00:00:00.000Z',
    })
    await database.vocabulary.add(entry('old', '2026-07-24T23:59:00.000Z'))
    await database.vocabularyReviews.add({
      id: 'review-failed',
      entryId: 'old',
      recallRate: 0,
      passed: false,
      attemptedAt: '2026-07-25T01:00:00.000Z',
      epoch: 1,
      checkpointIndex: 0,
    })

    expect(await qualifyingVocabularyEvidenceCount('task-w2-vocabulary', database)).toBe(0)
    expect(await maybeCompleteVocabularyTask('task-w2-vocabulary', database)).toBe(false)
  })

  it('keeps setup-week evidence completable after diagnostic rescheduling without reusing W1 captures in W2', async () => {
    const database = makeDb()
    await startTask(database, 'task-w1-vocabulary', '2026-08-25T07:00:00.000Z')
    await startTask(database, 'task-w2-vocabulary', '2026-08-25T07:00:00.000Z')
    await database.tasks.bulkAdd([
      {
        id: 'task-w1-vocabulary', weekId: 1, category: 'vocabulary', title: '词汇', required: true,
        plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2026-07-01', status: 'completed',
        completedAt: '2026-08-25T08:00:00.000Z', updatedAt: '2026-08-25T08:00:00.000Z',
      },
      {
        id: 'task-w2-vocabulary', weekId: 2, category: 'vocabulary', title: '词汇', required: true,
        plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2026-07-08', status: 'planned',
        updatedAt: '2026-07-08T00:00:00.000Z',
      },
    ])
    await database.vocabulary.bulkAdd([
      entry('w1-late', '2026-08-25T07:59:00.000Z'),
      entry('w2-late', '2026-08-25T08:01:00.000Z'),
    ])

    expect(await qualifyingVocabularyEvidenceCount('task-w1-vocabulary', database)).toBe(2)
    expect(await qualifyingVocabularyEvidenceCount('task-w2-vocabulary', database)).toBe(1)
  })
})
