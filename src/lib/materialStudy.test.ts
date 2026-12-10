import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { ParcoursDatabase } from '@/db/db'
import { createPlan } from '@/db/seed'
import { exportBackup, importBackup, validateBackup } from '@/db/backup'
import type { MaterialLesson } from '@/types/materialLesson'
import { collectMaterialPhrase, flushMaterialStudyWrites, loadMaterialStudy, materialLessonProgress, materialStudyId, queueMaterialStudyPatch, revealMaterialQuestion, saveMaterialAudioProgress, saveMaterialOutput, submitMaterialAnswer } from './materialStudy'

// Original synthetic teaching fixture: no private textbook text.
const lesson: MaterialLesson = {
  id: 'synthetic-story', version: 1, title: '原创过去叙事', level: 'B1', weekIds: [21], minutes: 15, outcome: '分辨背景和事件',
  source: { resourceId: 'original-test', title: '原创测试', edition: '1', localPath: '', sha256: 'a'.repeat(64), license: 'original', attribution: '测试原创', url: 'https://example.org/original' },
  blocks: [{ id: 'scene', page: 1, exercise: '1', provenance: 'authored-from-source', title: '公园', text: 'Il pleuvait. Léa a ouvert son parapluie.' }],
  steps: [{ id: 'read', title: '读', instruction: '阅读', kind: 'read', blockIds: ['scene'] },
    { id: 'questions', title: '答', instruction: '作答', kind: 'questions', blockIds: ['scene'], questions: [
      { id: 'background', blockId: 'scene', provenance: 'authored-from-source', kind: 'choice', prompt: '哪一项描述天气背景？', options: ['Il pleuvait.', 'Léa a ouvert son parapluie.'], answers: ['Il pleuvait.'], explanation: '天气是背景。', evidence: 'Il pleuvait.' },
      { id: 'event', blockId: 'scene', provenance: 'authored-from-source', kind: 'fill', prompt: '仅填助动词：Léa ___ ouvert son parapluie.', answers: ['a'], explanation: 'ouvrir 用 avoir。', evidence: 'a ouvert' },
    ] }, { id: 'output', title: '写', instruction: '写六行', kind: 'output', blockIds: ['scene'] }],
  phrases: [{ id: 'umbrella', blockId: 'scene', term: 'ouvrir son parapluie', meaning: '撑开雨伞', example: 'Je vais ouvrir mon parapluie.', recallPrompt: '如何说撑开雨伞？', register: 'neutral' }],
  output: { prompt: '写六行。', minimumLines: 6, support: '每行一句。' },
}
const body = 'Il pleuvait.\nJe lisais.\nLéa est arrivée.\nElle a souri.\nNous avons parlé.\nElle est partie.'
const audioLesson: MaterialLesson = { ...lesson, id: 'original-audio', audio: { url: '/api/original-audio', title: '原创测试音轨', sha256: 'c'.repeat(64), expectedDurationSeconds: 100, sourcePage: 1, transcriptPage: 2 } }
let database: ParcoursDatabase
beforeEach(async () => {
  database = new ParcoursDatabase(`material-study-${crypto.randomUUID()}`)
  await createPlan('2026-09-05', database)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await flushMaterialStudyWrites()
  await database.delete()
})

describe('durable material learning', () => {
  it('keeps position separate from actual audio coverage and gates completion on listening', async () => {
    await submitMaterialAnswer(audioLesson, 'event', 'a', database)
    await submitMaterialAnswer(audioLesson, 'background', 'Il pleuvait.', database)
    await saveMaterialOutput(audioLesson, body, database)
    const jumped = await saveMaterialAudioProgress(audioLesson, { duration: 100, position: 100, ranges: [] }, database)
    expect(materialLessonProgress(audioLesson, jumped)).toMatchObject({ audioRatio: 0, audioCompleted: false, completed: false, outputSaved: true })
    const partial = await saveMaterialAudioProgress(audioLesson, { duration: 100, position: 84, ranges: [{ start: 0, end: 84 }] }, database)
    expect(materialLessonProgress(audioLesson, partial).completed).toBe(false)
    const listened = await saveMaterialAudioProgress(audioLesson, { duration: 100, position: 85, ranges: [{ start: 83, end: 85 }] }, database)
    expect(materialLessonProgress(audioLesson, listened)).toMatchObject({ audioRatio: 0.85, audioCompleted: true, completed: true })
  })
  it('merges replayed coverage without counting overlaps and preserves the latest paused position', async () => {
    const ranges = [{ start: 0, end: 20 }]
    const first = saveMaterialAudioProgress(audioLesson, { duration: 100.1, position: 20, ranges }, database)
    ranges[0].end = 90
    const second = saveMaterialAudioProgress(audioLesson, { duration: 100, position: 15, ranges: [{ start: 10, end: 30 }, { start: 40, end: 50 }] }, database)
    await Promise.all([first, second, flushMaterialStudyWrites()])
    database.close(); await database.open()
    const restored = await loadMaterialStudy(audioLesson, database)
    expect(restored.audio).toMatchObject({ position: 15, duration: 100, ranges: [{ start: 0, end: 30 }, { start: 40, end: 50 }] })
    expect(materialLessonProgress(audioLesson, restored).audioRatio).toBe(0.4)
  })
  it('does not inherit listening evidence from a replaced audio source', async () => {
    const old = await saveMaterialAudioProgress(audioLesson, { duration: 100, position: 90, ranges: [{ start: 0, end: 90 }] }, database)
    const changed = { ...audioLesson, audio: { ...audioLesson.audio!, sha256: 'd'.repeat(64) } }
    expect(materialLessonProgress(changed, old).audioCompleted).toBe(false)
    const current = await saveMaterialAudioProgress(changed, { duration: 100, position: 10, ranges: [{ start: 0, end: 10 }] }, database)
    expect(current.audio).toMatchObject({ sourceSha256: 'd'.repeat(64), ranges: [{ start: 0, end: 10 }] })
  })
  it('rejects invalid audio observations and cannot change results through a draft patch', async () => {
    for (const input of [
      { duration: 0, position: 0, ranges: [] }, { duration: 500, position: 10, ranges: [] },
      { duration: 100, position: 101, ranges: [] }, { duration: 100, position: 1, ranges: [{ start: 10, end: 9 }] },
      { duration: 100, position: 1, ranges: [{ start: 0, end: 101 }] },
    ]) await expect(saveMaterialAudioProgress(audioLesson, input, database)).rejects.toThrow('来源不一致')
    await expect(queueMaterialStudyPatch(audioLesson, { audio: { completed: true } } as never, database)).rejects.toThrow('不能通过草稿修改学习结果')
    expect(await database.materialStudies.count()).toBe(0)
  })
  it('retries failed playback saves without overwriting later answers or drafts', async () => {
    vi.spyOn(database.materialStudies, 'put').mockRejectedValueOnce(new Error('disk unavailable'))
    await expect(saveMaterialAudioProgress(audioLesson, { duration: 100, position: 12, ranges: [{ start: 0, end: 12 }] }, database)).rejects.toThrow('disk unavailable')
    await queueMaterialStudyPatch(audioLesson, { outputDraft: 'Mon avis.' }, database)
    await submitMaterialAnswer(audioLesson, 'event', 'a', database)
    await flushMaterialStudyWrites()
    expect(await loadMaterialStudy(audioLesson, database)).toMatchObject({ audio: { position: 12 }, outputDraft: 'Mon avis.', answers: { event: 'a' } })
  })
  it('exports audio evidence and rejects overlapping or out-of-bounds coverage on import', async () => {
    await saveMaterialAudioProgress(audioLesson, { duration: 100, position: 15, ranges: [{ start: 0, end: 15 }] }, database)
    const backup = await exportBackup(database)
    expect(validateBackup(backup).data.materialStudies[0].audio).toMatchObject({ position: 15, ranges: [{ start: 0, end: 15 }] })
    for (const ranges of [[{ start: 0, end: 101 }], [{ start: 0, end: 15 }, { start: 10, end: 20 }]]) {
      const corrupt = structuredClone(backup)
      corrupt.data.materialStudies[0].audio!.ranges = ranges
      expect(() => validateBackup(corrupt)).toThrow()
    }
  })
  it('upgrades an existing version 10 database without losing its existing records', async () => {
    const name = `material-upgrade-${crypto.randomUUID()}`
    const old = new Dexie(name)
    old.version(10).stores(Object.fromEntries(database.tables.filter((table) => !['materialStudies', 'lessonStudies', 'seances', 'carryItems', 'seanceAudio'].includes(table.name))
      .map((table) => [table.name, [table.schema.primKey.src, ...table.schema.indexes.map((index) => index.src)].join(', ')])))
    await old.table('settings').put((await database.settings.toArray())[0])
    old.close()
    const upgraded = new ParcoursDatabase(name)
    try {
      await upgraded.open()
      expect(upgraded.verno).toBe(13)
      expect(await upgraded.settings.toArray()).toEqual(await database.settings.toArray())
      expect(await upgraded.materialStudies.count()).toBe(0)
      expect(await upgraded.lessonStudies.count()).toBe(0)
      expect(await upgraded.seances.count()).toBe(0)
      expect(await upgraded.carryItems.count()).toBe(0)
    } finally { await upgraded.delete() }
  })
  it('does not invent a record on read and isolates changed source/version identities', async () => {
    const empty = await loadMaterialStudy(lesson, database)
    expect(empty.attempts).toEqual([])
    expect(await database.materialStudies.count()).toBe(0)
    await queueMaterialStudyPatch(lesson, { outputDraft: '草稿' }, database)
    for (const changed of [{ ...lesson, version: 2 }, { ...lesson, source: { ...lesson.source, sha256: 'b'.repeat(64) } }]) {
      expect(materialStudyId(changed)).not.toBe(empty.id)
      expect((await loadMaterialStudy(changed, database)).outputDraft).toBe('')
      expect(materialLessonProgress(changed, empty).answered).toBe(0)
    }
  })
  it('merges queued answer maps, snapshots input, and flushes immediately before reopen', async () => {
    const answers = { event: 'a' }
    const first = queueMaterialStudyPatch(lesson, { answers, stepId: 'questions', questionId: 'event' }, database)
    answers.event = 'changed outside queue'
    const second = queueMaterialStudyPatch(lesson, { answers: { background: 'Il pleuvait.' }, outputDraft: 'pas envoyé' }, database)
    await flushMaterialStudyWrites()
    await Promise.all([first, second])
    database.close()
    await database.open()
    const restored = await loadMaterialStudy(lesson, database)
    expect(restored).toMatchObject({ stepId: 'questions', questionId: 'event', answers: { event: 'a', background: 'Il pleuvait.' }, outputDraft: 'pas envoyé', attempts: [] })
  })
  it('also settles changes enqueued while a quit flush is in flight', async () => {
    const first = queueMaterialStudyPatch(lesson, { answers: { event: 'a' } }, database)
    const flush = flushMaterialStudyWrites()
    const second = queueMaterialStudyPatch(lesson, { outputDraft: 'last input' }, database)
    await Promise.all([first, flush, second, flushMaterialStudyWrites()])
    expect(await loadMaterialStudy(lesson, database)).toMatchObject({ answers: { event: 'a' }, outputDraft: 'last input' })
  })
  it('does not report an already committed answer as failed when a later write fails', async () => {
    const originalPut = database.materialStudies.put.bind(database.materialStudies)
    vi.spyOn(database.materialStudies, 'put').mockImplementationOnce(originalPut).mockRejectedValueOnce(new Error('later failure'))
    const first = submitMaterialAnswer(lesson, 'event', 'a', database)
    const second = queueMaterialStudyPatch(lesson, { outputDraft: 'later draft' }, database)
    const results = await Promise.allSettled([first, second])
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
    await flushMaterialStudyWrites()
    const study = await loadMaterialStudy(lesson, database)
    expect(study.attempts).toHaveLength(1)
    expect(study.outputDraft).toBe('later draft')
  })
  it('keeps the failed operation for a retry before applying a later patch', async () => {
    vi.spyOn(database.materialStudies, 'put').mockRejectedValueOnce(new Error('disk failure'))
    await expect(queueMaterialStudyPatch(lesson, { answers: { event: 'a' } }, database)).rejects.toThrow('disk failure')
    expect(await database.materialStudies.count()).toBe(0)
    const study = await queueMaterialStudyPatch(lesson, { answers: { background: 'Il pleuvait.' } }, database)
    expect(study.answers).toEqual({ event: 'a', background: 'Il pleuvait.' })
  })
  it('rejects a still-failing quit flush and retries without losing or duplicating an attempt', async () => {
    const put = vi.spyOn(database.materialStudies, 'put').mockRejectedValue(new Error('storage unavailable'))
    await expect(submitMaterialAnswer(lesson, 'event', 'a', database)).rejects.toThrow()
    await expect(flushMaterialStudyWrites()).rejects.toThrow('storage unavailable')
    put.mockRestore()
    await flushMaterialStudyWrites()
    expect((await loadMaterialStudy(lesson, database)).attempts).toHaveLength(1)
  })
  it('blocks backup replacement while an older material draft is still unsaved', async () => {
    const replacement = await exportBackup(database)
    const put = vi.spyOn(database.materialStudies, 'put').mockRejectedValue(new Error('disk unavailable'))
    await expect(queueMaterialStudyPatch(lesson, { outputDraft: 'must not cross the import' }, database)).rejects.toThrow('disk unavailable')
    await expect(importBackup(replacement, database)).rejects.toThrow('disk unavailable')
    put.mockRestore()
    await flushMaterialStudyWrites()
    expect((await loadMaterialStudy(lesson, database)).outputDraft).toBe('must not cross the import')
    await importBackup(replacement, database)
    expect((await loadMaterialStudy(lesson, database)).outputDraft).toBe('')
  })
  it('distinguishes first success from retries and revealed answers without double counting', async () => {
    await submitMaterialAnswer(lesson, 'event', 'a', database)
    await submitMaterialAnswer(lesson, 'event', 'a', database)
    await submitMaterialAnswer(lesson, 'background', 'Léa a ouvert son parapluie.', database)
    const study = await submitMaterialAnswer(lesson, 'background', 'Il pleuvait.', database)
    expect(study.attempts.map(({ correct, assisted }) => [correct, assisted])).toEqual([[true, false], [true, true], [false, false], [true, true]])
    expect(materialLessonProgress(lesson, study)).toEqual({ answered: 2, correctFirstTry: 1, assistedCorrect: 1, total: 2, outputSaved: false, audioRatio: 0, audioCompleted: true, completed: false })
  })
  it('persists a reveal across reopening before a correct answer', async () => {
    await revealMaterialQuestion(lesson, 'event', database)
    database.close()
    await database.open()
    const study = await submitMaterialAnswer(lesson, 'event', 'a', database)
    expect(study.attempts[0]).toMatchObject({ correct: true, assisted: true })
    expect(materialLessonProgress(lesson, study).correctFirstTry).toBe(0)
  })
  it('requires six nonempty saved lines and every question correct, but never marks course tasks', async () => {
    const tasks = await database.tasks.toArray()
    await expect(saveMaterialOutput(lesson, 'un\n\n\n\n\n', database)).rejects.toThrow('6')
    await saveMaterialOutput(lesson, body, database)
    await submitMaterialAnswer(lesson, 'event', 'a', database)
    expect(materialLessonProgress(lesson, await loadMaterialStudy(lesson, database)).completed).toBe(false)
    await submitMaterialAnswer(lesson, 'background', 'Il pleuvait.', database)
    const study = await queueMaterialStudyPatch(lesson, { outputDraft: '未保存的编辑' }, database)
    expect(study.savedOutput?.body).toBe(body)
    expect(materialLessonProgress(lesson, study).completed).toBe(true)
    expect(await database.tasks.toArray()).toEqual(tasks)
    expect(await database.evidenceEvents.count()).toBe(0)
  })
  it('rejects invalid units and attempts to inject results through the draft API', async () => {
    await expect(queueMaterialStudyPatch(lesson, { attempts: [] } as never, database)).rejects.toThrow('草稿')
    await expect(queueMaterialStudyPatch(lesson, { answers: { missing: 'a' } }, database)).rejects.toThrow('没有这道题')
    await expect(submitMaterialAnswer(lesson, 'event', ' ', database)).rejects.toThrow('填写')
    await expect(submitMaterialAnswer(lesson, 'background', '第三个选项', database)).rejects.toThrow('选项')
    expect(await database.materialStudies.count()).toBe(0)
  })
  it('collects into the real initial recall queue, atomically and idempotently', async () => {
    const put = vi.spyOn(database.materialStudies, 'put').mockRejectedValueOnce(new Error('save failed'))
    await expect(collectMaterialPhrase(lesson, 'umbrella', database)).rejects.toThrow()
    expect(await database.vocabulary.count()).toBe(0)
    put.mockRestore()
    await Promise.all([collectMaterialPhrase(lesson, 'umbrella', database), collectMaterialPhrase(lesson, 'umbrella', database)])
    const words = await database.vocabulary.toArray()
    expect(words).toHaveLength(1)
    expect(words[0]).toMatchObject({ term: 'ouvrir son parapluie', initialRecallPending: true, status: 'learning', checkpointIndex: 0, sourceContext: lesson.blocks[0].text, recallPrompt: lesson.phrases[0].recallPrompt, sourceUrl: '/#/resources?reader=original-test&pdfPage=1' })
    expect(await database.vocabularyReviews.count()).toBe(0)
    expect((await loadMaterialStudy(lesson, database)).collectedPhraseIds).toEqual(['umbrella'])
    const secondLesson = { ...lesson, id: 'other-source' }
    await collectMaterialPhrase(secondLesson, 'umbrella', database)
    expect(await database.vocabulary.toArray()).toEqual(words)
  })
  it('keeps the exact dated note reference on its collected card without inventing a PDF page', async () => {
    const notes = structuredClone(lesson)
    notes.source.documentFormat = 'html'
    const block = notes.blocks[0]
    delete block.page
    block.sourceLabel = '2025-02-14 · 公园记录'
    block.textAnchor = 'Il pleuvait. Léa a ouvert son parapluie.'
    await collectMaterialPhrase(notes, 'umbrella', database)
    const entry = (await database.vocabulary.toArray())[0]
    const params = new URLSearchParams(entry.sourceUrl!.split('?')[1])
    expect(params.get('reader')).toBe(notes.source.resourceId)
    expect(params.get('textAnchor')).toBe(block.textAnchor)
    expect(params.has('pdfPage')).toBe(false)
    expect(entry.source).toContain(block.sourceLabel)
    expect(entry.initialRecallPending).toBe(true)
    expect(await database.vocabularyReviews.count()).toBe(0)
  })
  it('restores drafts, attempts, reveals, output and collection through a real backup import', async () => {
    await queueMaterialStudyPatch(lesson, { answers: { event: 'draft' }, stepId: 'output' }, database)
    await revealMaterialQuestion(lesson, 'event', database)
    await submitMaterialAnswer(lesson, 'event', 'a', database)
    await saveMaterialOutput(lesson, body, database)
    await collectMaterialPhrase(lesson, 'umbrella', database)
    const original = await loadMaterialStudy(lesson, database)
    const backup = await exportBackup(database)
    expect(backup.schemaVersion).toBe(6)
    const restored = new ParcoursDatabase(`material-restore-${crypto.randomUUID()}`)
    try {
      await importBackup(JSON.parse(JSON.stringify(backup)), restored)
      expect(await loadMaterialStudy(lesson, restored)).toEqual(original)
      expect(await restored.vocabulary.count()).toBe(1)
    } finally { await restored.delete() }
    const malformed = structuredClone(backup)
    malformed.data.materialStudies[0].sourceSha256 = 'b'.repeat(64)
    await expect(importBackup(malformed, database)).rejects.toThrow('身份')
    expect(await loadMaterialStudy(lesson, database)).toEqual(original)
    const duplicate = structuredClone(backup)
    duplicate.data.materialStudies[0].attempts.push(duplicate.data.materialStudies[0].attempts[0])
    expect(() => validateBackup(duplicate)).toThrow('重复')
    const legacy = structuredClone(backup) as unknown as { schemaVersion: number; data: { materialStudies?: unknown } }
    legacy.schemaVersion = 4
    delete legacy.data.materialStudies
    expect(validateBackup(legacy).data.materialStudies).toEqual([])
    legacy.schemaVersion = 5
    await expect(importBackup(legacy, database)).rejects.toThrow('缺少教材学习集合')
    expect(await loadMaterialStudy(lesson, database)).toEqual(original)
  })
  it('snapshots reading position and keeps it through failed writes, audio, answers and immediate quit/reopen', async () => {
    const readingPosition = { stepId: 'questions', questionId: 'event', blockId: 'scene', page: 2 }
    vi.spyOn(database.materialStudies, 'put').mockRejectedValueOnce(new Error('position disk failure'))
    const failed = queueMaterialStudyPatch(audioLesson, { stepId: 'questions', questionId: 'event', readingPosition, phraseId: 'umbrella' }, database)
    readingPosition.page = 900
    await expect(failed).rejects.toThrow('position disk failure')
    const audio = saveMaterialAudioProgress(audioLesson, { duration: 100, position: 23, ranges: [{ start: 0, end: 23 }] }, database)
    const draft = queueMaterialStudyPatch(audioLesson, { answers: { event: 'a' }, outputDraft: 'Je continue.' }, database)
    await flushMaterialStudyWrites()
    await Promise.all([audio, draft])
    database.close()
    await database.open()
    const restored = await loadMaterialStudy(audioLesson, database)
    expect(restored).toMatchObject({ readingPosition: { stepId: 'questions', questionId: 'event', blockId: 'scene', page: 2 },
      phraseId: 'umbrella', answers: { event: 'a' }, outputDraft: 'Je continue.', audio: { position: 23, ranges: [{ start: 0, end: 23 }] } })
    expect(restored.attempts).toEqual([])
  })

  it('rejects source-external reading references and does not enqueue invalid positions', async () => {
    for (const readingPosition of [
      { stepId: 'missing', blockId: 'scene', page: 0 },
      { stepId: 'read', blockId: 'other-book', page: 0 },
      { stepId: 'read', questionId: 'event', blockId: 'scene', page: 0 },
      { stepId: 'questions', questionId: 'missing', blockId: 'scene', page: 0 },
      { stepId: 'read', blockId: 'scene', page: -1 },
      { stepId: 'read', blockId: 'scene', page: 1.5 },
      { stepId: 'read', blockId: 'scene', page: 0, attempts: [] },
    ]) await expect(queueMaterialStudyPatch(lesson, { readingPosition }, database)).rejects.toThrow(/位置/)
    await expect(queueMaterialStudyPatch(lesson, { phraseId: 'foreign-phrase' }, database)).rejects.toThrow(/词组/)
    await flushMaterialStudyWrites()
    expect(await database.materialStudies.count()).toBe(0)
  })

  it('roundtrips position through schema-5 backup without requiring new fields in old records', async () => {
    await queueMaterialStudyPatch(lesson, { readingPosition: { stepId: 'read', blockId: 'scene', page: 2 }, phraseId: 'umbrella' }, database)
    const backup = await exportBackup(database)
    const target = new ParcoursDatabase(`material-position-restore-${crypto.randomUUID()}`)
    try {
      await importBackup(JSON.parse(JSON.stringify(backup)), target)
      expect(await loadMaterialStudy(lesson, target)).toMatchObject({ readingPosition: { page: 2, blockId: 'scene' }, phraseId: 'umbrella' })
      const legacy = structuredClone(backup)
      delete legacy.data.materialStudies[0].readingPosition
      delete legacy.data.materialStudies[0].phraseId
      await importBackup(legacy, target)
      expect((await loadMaterialStudy(lesson, target)).readingPosition).toBeUndefined()
      for (const page of [-1, 0.2, Infinity]) {
        const invalid = structuredClone(backup)
        invalid.data.materialStudies[0].readingPosition!.page = page
        expect(() => validateBackup(invalid)).toThrow()
      }
    } finally { await target.delete() }
  })

})
