import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { ParcoursDatabase } from '@/db/db'
import { exportBackup, importBackup, validateBackup } from '@/db/backup'
import { createPlan } from '@/db/seed'
import { lessonContentFor, type LessonContent } from '@/data/lessonContent'
import { acceptsLessonStudyState, initialLessonStudyState } from '@/features/units/lessonStudyState'
import { createId } from '@/lib/ids'
import { flushLessonStudyWrites, loadLessonStudy, saveLessonStudy } from './lessonStudyPersistence'

const lesson = lessonContentFor('grammar-week-22')!
const answerId = lesson.activities[1].id
const state = () => ({ ...initialLessonStudyState(lesson), phase: 2, expanded: true, activityIndex: 1,
  sourceStart: 1, selectedId: lesson.sentences[1].id, answers: { [answerId]: 'J’avais oublié l’horaire.' }, checked: { [answerId]: true } })
const withEditedExplanations = (source = lesson) => {
  const changed = structuredClone(source)
  changed.explanations[0].explanation += ' 补充解释。'
  changed.explanations[0].contrast[0].french += ' / Un autre exemple.'
  changed.explanations[0].contrast[0].meaning += ' 补充对照。'
  changed.explanations[0].commonMistake += ' 补充提醒。'
  return changed
}
// Frozen hashes of the four authored lesson revisions at 2fa3721, before the
// optional speaking cues were added. A new content edit must not silently turn
// this upgrade test into a synthetic "old" lesson based on today's answers.
const preSpeakingRevisions = [
  [3, '02f62cfa795ff49ef3db1175ed976d83a1db99c82d9ad31329566e24a5c8782e'],
  [11, '59ccb2acab1261b8b4c4dfe9cd10137f13b33ab7019cbcf5e3458df2bdab7924'],
  [21, 'efc1cd95590580b39d3c753aa35620a5c7637e165c80b44cda48b6eb09a83695'],
  [37, 'c834d0ff1e41b43365dd7933aeebedebce58825ec08167c97905f4693ee48869'],
] as const
const preSpeakingLesson = (week: number) => {
  const original = structuredClone(lessonContentFor(`grammar-week-${week}`)!)
  delete original.transfer.speaking
  return original
}
let database: ParcoursDatabase

beforeEach(async () => {
  database = new ParcoursDatabase(createId('guided-study-test'))
  await createPlan('2026-09-05', database)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await flushLessonStudyWrites(database)
  await database.delete()
})

describe('durable guided lesson work', () => {
  it('restores the answer, feedback and sentence position after closing the database without completing a course', async () => {
    const before = await exportBackup(database)
    const saved = await saveLessonStudy(lesson, state(), database)
    database.close()
    await database.open()
    expect(await loadLessonStudy(lesson, database)).toEqual(saved)
    const after = await exportBackup(database)
    expect(after.data.lessonStudies).toHaveLength(1)
    expect(after.schemaVersion).toBe(6)
    expect({ ...after.data, lessonStudies: [] }).toEqual(before.data)
  })

  it('keeps an older lesson version while starting a changed lesson without old correctness', async () => {
    const saved = await saveLessonStudy(lesson, state(), database)
    const changed = structuredClone(lesson)
    changed.activities[1].answers = ['Une autre réponse.']
    expect(await loadLessonStudy(changed, database)).toBeUndefined()
    const next = await saveLessonStudy(changed, { ...initialLessonStudyState(changed), phase: 1, expanded: true }, database)
    expect(next.id).not.toBe(saved.id)
    expect(next.answers).toEqual({})
    expect(next.checked).toEqual({})
    expect(await database.lessonStudies.get(saved.id)).toEqual(saved)
    expect(await database.lessonStudies.count()).toBe(2)
  })

  it('reads previous answers and positions after explanation-only edits without changing the archive or activity time', async () => {
    const saved = await saveLessonStudy(lesson, state(), database)
    const changed = withEditedExplanations()
    const before = await exportBackup(database)
    const restored = await loadLessonStudy(changed, database)
    expect(restored).toEqual({ ...saved, revision: JSON.stringify(changed) })
    expect(acceptsLessonStudyState(saved, changed)).toBe(false)
    expect(acceptsLessonStudyState(restored, changed)).toBe(true)
    expect((await exportBackup(database)).data).toEqual(before.data)
    expect(await database.lessonStudies.get(saved.id)).toEqual(saved)
    expect(await database.lessonStudies.count()).toBe(1)

    const edited = { ...restored!, answers: { ...restored!.answers, [answerId]: 'Ma nouvelle réponse.' }, checked: { [answerId]: false } }
    const next = await saveLessonStudy(changed, edited, database)
    expect(next.id).not.toBe(saved.id)
    expect(next.revision).toBe(JSON.stringify(changed))
    expect(next.answers[answerId]).toBe('Ma nouvelle réponse.')
    expect(await database.lessonStudies.get(saved.id)).toEqual(saved)
    expect(await database.lessonStudies.count()).toBe(2)
  })

  it.each(preSpeakingRevisions)('restores the actual course %s revision from 2fa3721 after adding its speaking cue', async (week, expectedHash) => {
    const old = preSpeakingLesson(week)
    const current = lessonContentFor(`grammar-week-${week}`)!
    expect(createHash('sha256').update(JSON.stringify(old)).digest('hex')).toBe(expectedHash)
    expect(current.transfer.speaking).toBeDefined()
    const activity = old.activities[1]
    const saved = await saveLessonStudy(old, { ...initialLessonStudyState(old), phase: 2, expanded: true,
      point: 1, activityIndex: 1, sourceStart: 1, selectedId: old.sentences[1].id,
      answers: { [activity.id]: activity.answers[0] }, checked: { [activity.id]: true } }, database)
    const restored = await loadLessonStudy(current, database)
    expect(restored).toEqual({ ...saved, revision: JSON.stringify(current) })
    expect(await database.lessonStudies.toArray()).toEqual([saved])
    const resaved = await saveLessonStudy(current, restored!, database)
    expect(resaved.id).not.toBe(saved.id)
    expect(resaved.answers).toEqual(saved.answers)
    expect(resaved.checked).toEqual(saved.checked)
    expect(await database.lessonStudies.get(saved.id)).toEqual(saved)
    expect(await loadLessonStudy(current, database)).toEqual(resaved)
  })

  it.each<[string, (value: LessonContent) => void]>([
    ['question prompt', (value) => { value.activities[1].prompt += ' Nouveau sens.' }],
    ['accepted answer', (value) => { value.activities[1].answers = ['Une autre réponse.'] }],
    ['source sentence', (value) => { value.sentences[0].french += ' Une autre phrase.' }],
    ['writing transfer', (value) => { value.transfer.prompt += ' Une autre tâche.' }],
  ])('does not reuse course 21 correctness when speaking is added and %s changes', async (_label, change) => {
    const old = preSpeakingLesson(21)
    const activity = old.activities[1]
    const saved = await saveLessonStudy(old, { ...initialLessonStudyState(old), phase: 2, expanded: true,
      activityIndex: 1, answers: { [activity.id]: activity.answers[0] }, checked: { [activity.id]: true } }, database)
    const changed = structuredClone(lessonContentFor('grammar-week-21')!)
    change(changed)
    expect(await loadLessonStudy(changed, database)).toBeUndefined()
    expect(await database.lessonStudies.toArray()).toEqual([saved])
  })

  it('prefers the exact current revision even when a compatible older revision has a newer activity timestamp', async () => {
    const old = await saveLessonStudy(lesson, state(), database)
    const changed = withEditedExplanations()
    const current = await saveLessonStudy(changed, { ...initialLessonStudyState(changed), phase: 1, expanded: true }, database)
    await database.lessonStudies.update(old.id, { updatedAt: '2099-01-01T00:00:00.000Z' })
    expect(await loadLessonStudy(changed, database)).toEqual(current)
    await database.lessonStudies.update(current.id, { sourceStart: 999 })
    await expect(loadLessonStudy(changed, database)).rejects.toThrow(/原记录仍保留/)
    expect(await database.lessonStudies.count()).toBe(2)
  })

  it.each<[string, (value: LessonContent) => void]>([
    ['source text', (value) => { value.sentences[0].french += ' Une nouvelle phrase.' }],
    ['source order', (value) => { value.sentences.reverse() }],
    ['activity prompt', (value) => { value.activities[1].prompt += ' Nouveau sens.' }],
    ['activity answer', (value) => { value.activities[1].answers = ['Une autre réponse.'] }],
    ['activity options', (value) => { value.activities[0].options!.reverse() }],
    ['activity explanation', (value) => { value.activities[1].explanation += ' Nouveau sens.' }],
    ['activity source binding', (value) => { value.activities[1].sentenceIds = [value.sentences[0].id] }],
    ['activity order', (value) => { value.activities.reverse() }],
    ['transfer prompt', (value) => { value.transfer.prompt += ' Une autre tâche.' }],
    ['transfer checks', (value) => { value.transfer.checks.push('新条件。') }],
    ['course identity', (value) => { value.weekId += 1 }],
    ['course title', (value) => { value.title += ' 新目标' }],
    ['observation', (value) => { value.observation += ' 新观察点。' }],
    ['explanation title', (value) => { value.explanations[0].title += ' 新定位' }],
    ['explanation source binding', (value) => { value.explanations[0].sentenceIds = [value.sentences[1].id] }],
    ['contrast structure', (value) => { value.explanations[0].contrast.pop() }],
  ])('does not reuse earlier correctness after changing %s', async (_label, change) => {
    const saved = await saveLessonStudy(lesson, state(), database)
    const changed = withEditedExplanations()
    change(changed)
    expect(await loadLessonStudy(changed, database)).toBeUndefined()
    expect(await database.lessonStudies.toArray()).toEqual([saved])
  })

  it.each([3, 37])('preserves course %s work after explanation text edits but rejects reordered explanation positions', async (week) => {
    const source = lessonContentFor(`grammar-week-${week}`)!
    const activity = source.activities[1]
    const saved = await saveLessonStudy(source, { ...initialLessonStudyState(source), phase: 2, expanded: true, point: 1,
      activityIndex: 1, answers: { [activity.id]: activity.answers[0] }, checked: { [activity.id]: true } }, database)
    const changed = withEditedExplanations(source)
    expect(await loadLessonStudy(changed, database)).toEqual({ ...saved, revision: JSON.stringify(changed) })
    changed.explanations.reverse()
    expect(await loadLessonStudy(changed, database)).toBeUndefined()
    expect(await database.lessonStudies.toArray()).toEqual([saved])
  })

  it.each(['invalid-json', 'null', 'array', 'missing-explanations', 'invalid-text', 'invalid-contrast', 'extra-field', 'noncanonical-revision', 'state-index', 'state-answer', 'record-version', 'record-week'] as const)('rejects %s in an earlier record without modifying it', async (kind) => {
    const saved = await saveLessonStudy(lesson, state(), database)
    const changed = withEditedExplanations()
    const revision = JSON.parse(saved.revision) as { explanations?: Array<Record<string, unknown>> }
    if (kind === 'missing-explanations') delete revision.explanations
    if (kind === 'invalid-text') revision.explanations![0].explanation = 23
    if (kind === 'invalid-contrast') revision.explanations![0].contrast = [null, lesson.explanations[0].contrast[1]]
    if (kind === 'extra-field') revision.explanations![0].extra = 'not an explanation text field'
    await database.lessonStudies.update(saved.id, {
      revision: kind === 'invalid-json' ? '{' : kind === 'null' ? 'null' : kind === 'array' ? '[]' : kind === 'noncanonical-revision' ? JSON.stringify(revision, null, 2) : JSON.stringify(revision),
      ...(kind === 'state-index' ? { sourceStart: 999 } : {}),
      ...(kind === 'state-answer' ? { answers: {} } : {}),
      ...(kind === 'record-version' ? { version: 2 as never } : {}),
      ...(kind === 'record-week' ? { weekId: lesson.weekId + 1 } : {}),
    })
    const before = await database.lessonStudies.toArray()
    expect(await loadLessonStudy(changed, database)).toBeUndefined()
    expect(await database.lessonStudies.toArray()).toEqual(before)
  })

  it('retains a failed write for retry and commits newer input in order without creating duplicate records', async () => {
    const write = vi.spyOn(database.lessonStudies, 'put').mockRejectedValueOnce(new Error('disk unavailable'))
    await expect(saveLessonStudy(lesson, state(), database)).rejects.toThrow('disk unavailable')
    const latest = { ...state(), answers: { [answerId]: 'Un nouveau brouillon.' }, checked: { [answerId]: false } }
    const saved = await saveLessonStudy(lesson, latest, database)
    expect(write).toHaveBeenCalledTimes(3)
    expect(saved.answers).toEqual(latest.answers)
    expect(saved.checked).toEqual(latest.checked)
    expect(await database.lessonStudies.count()).toBe(1)
  })

  it('refuses an incomplete export or replacement while an entered draft is still unsaved', async () => {
    const empty = await exportBackup(database)
    const write = vi.spyOn(database.lessonStudies, 'put').mockRejectedValue(new Error('storage unavailable'))
    await expect(saveLessonStudy(lesson, state(), database)).rejects.toThrow('storage unavailable')
    await expect(exportBackup(database)).rejects.toThrow('storage unavailable')
    await expect(importBackup(empty, database)).rejects.toThrow('storage unavailable')
    write.mockRestore()
    await flushLessonStudyWrites(database)
    expect((await loadLessonStudy(lesson, database))?.answers).toEqual(state().answers)
    // A replacement must also drain earlier input before clearing the database.
    await importBackup(empty, database)
    await flushLessonStudyWrites(database)
    expect(await database.lessonStudies.count()).toBe(0)
  })

  it('round-trips saved versions through backup and rejects a missing current collection or duplicate lesson version', async () => {
    const saved = await saveLessonStudy(lesson, state(), database)
    const backup = await exportBackup(database)
    const replacement = new ParcoursDatabase(createId('guided-import-test'))
    try {
      await importBackup(backup, replacement)
      expect(await replacement.lessonStudies.toArray()).toEqual([saved])
      const missing = structuredClone(backup) as unknown as { schemaVersion: number; data: Record<string, unknown> }
      delete missing.data.lessonStudies
      expect(() => validateBackup(missing)).toThrow(/缺少引导学习集合/)
      missing.schemaVersion = 5
      expect(validateBackup(missing).data.lessonStudies).toEqual([])
      const duplicate = structuredClone(backup)
      duplicate.data.lessonStudies.push({ ...saved, id: 'different-id' })
      expect(() => validateBackup(duplicate)).toThrow(/重复的引导学习记录/)
      expect(await replacement.lessonStudies.toArray()).toEqual([saved])
    } finally { await replacement.delete() }
  })

  it('rejects stale content, invalid indexes and checked answers without a response before writing', async () => {
    for (const invalid of [{ ...state(), revision: 'old' }, { ...state(), sourceStart: 999 }, { ...state(), answers: {} }]) {
      await expect(saveLessonStudy(lesson, invalid, database)).rejects.toThrow(/与当前课文不一致/)
    }
    expect(await database.lessonStudies.count()).toBe(0)
  })
})
