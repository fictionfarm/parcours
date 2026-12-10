import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/db/db'
import { restoreMaterialPosition } from '@/legacy/materialPosition'
import * as persistence from '@/lib/materialStudy'
import { legacyMaterialFixture as lesson } from '@/test/legacyMaterialFixture'

const body = 'Il pleuvait.\nJe lisais.\nLéa est arrivée.\nElle a souri.\nNous avons parlé.\nElle est partie.'
beforeEach(async () => { await persistence.flushMaterialStudyWrites(); await Promise.all(db.tables.map((table) => table.clear())) })
afterEach(async () => { vi.restoreAllMocks(); await persistence.flushMaterialStudyWrites() })
const reopen = async () => { await persistence.flushMaterialStudyWrites(); db.close(); await db.open(); return persistence.loadMaterialStudy(lesson) }

it('restores an old B1 draft and keeps source help across reopenings', async () => {
  await persistence.queueMaterialStudyPatch(lesson, { stepId: 'questions', questionId: 'event', answers: { event: 'avait' }, outputDraft: 'Mon ancien brouillon.' })
  expect((await reopen()).answers.event).toBe('avait')
  await persistence.revealMaterialQuestion(lesson, 'event')
  await reopen()
  await persistence.submitMaterialAnswer(lesson, 'event', 'a')
  const saved = await reopen()
  expect(saved.outputDraft).toBe('Mon ancien brouillon.')
  expect(saved.attempts[0]).toMatchObject({ assisted: true, correct: true })
  expect(await db.materialStudies.count()).toBe(1)
})

it('retains a note reference and the same unsubmitted answer', async () => {
  const position = { stepId: 'questions', questionId: 'background', blockId: 'scene', page: 0 }
  await persistence.queueMaterialStudyPatch(lesson, { stepId: 'questions', questionId: 'background', answers: { background: 'Il pleuvait.' }, readingPosition: position })
  const saved = await reopen()
  expect(saved.answers.background).toBe('Il pleuvait.')
  expect(saved.readingPosition).toEqual(position)
  expect(saved.attempts).toEqual([])
})

it('preserves the answer and source position without creating completion', async () => {
  await persistence.queueMaterialStudyPatch(lesson, { answers: { background: 'Il pleuvait.' } })
  await persistence.queueMaterialStudyPatch(lesson, { readingPosition: { stepId: 'read', blockId: 'reference', page: 0 } })
  const saved = await reopen()
  expect(saved.answers.background).toBe('Il pleuvait.')
  expect(saved.attempts).toEqual([])
  expect(persistence.materialLessonProgress(lesson, saved).completed).toBe(false)
})

it('keeps the question source while consulting a reference and marks the subsequent answer assisted', async () => {
  await persistence.queueMaterialStudyPatch(lesson, { stepId: 'questions', questionId: 'event', readingPosition: { stepId: 'questions', questionId: 'event', blockId: 'reference', page: 0 } })
  await persistence.revealMaterialQuestion(lesson, 'event')
  await persistence.submitMaterialAnswer(lesson, 'event', 'a')
  expect(await reopen()).toMatchObject({ questionId: 'event', answers: { event: 'a' }, attempts: [expect.objectContaining({ assisted: true, correct: true })] })
})

it('records a wrong answer, permits a source-guided retry, and does not equate navigation with passing', async () => {
  await persistence.submitMaterialAnswer(lesson, 'event', 'avait')
  await persistence.revealMaterialQuestion(lesson, 'event')
  await persistence.submitMaterialAnswer(lesson, 'event', 'a')
  await persistence.queueMaterialStudyPatch(lesson, { stepId: 'output' })
  const saved = await reopen()
  expect(saved.attempts).toEqual([expect.objectContaining({ answer: 'avait', correct: false }), expect.objectContaining({ answer: 'a', correct: true, assisted: true })])
  expect(persistence.materialLessonProgress(lesson, saved).completed).toBe(false)
})

it('requires six nonempty lines and keeps newer typing when an older output save resolves', async () => {
  await expect(persistence.saveMaterialOutput(lesson, 'Une ligne.')).rejects.toThrow()
  await Promise.all([persistence.saveMaterialOutput(lesson, body), persistence.queueMaterialStudyPatch(lesson, { outputDraft: body + '\nUne suite.' })])
  const saved = await reopen()
  expect(saved.savedOutput?.body).toBe(body)
  expect(saved.outputDraft).toBe(body + '\nUne suite.')
  expect(saved.savedOutput?.body).not.toBe(saved.outputDraft)
})

it('retains unsaved input when persistence fails and retries the queued draft', async () => {
  const write = vi.spyOn(db.materialStudies, 'put').mockRejectedValue(new Error('unavailable'))
  await expect(persistence.queueMaterialStudyPatch(lesson, { answers: { event: 'a' }, outputDraft: 'Mon brouillon.' })).rejects.toThrow('unavailable')
  expect(await db.materialStudies.count()).toBe(0)
  write.mockRestore()
  const saved = await reopen()
  expect(saved).toMatchObject({ answers: { event: 'a' }, outputDraft: 'Mon brouillon.' })
})

it('restores the saved question and draft, and collection makes one real vocabulary entry', async () => {
  await persistence.queueMaterialStudyPatch(lesson, { stepId: 'questions', questionId: 'event', answers: { event: 'a' }, outputDraft: 'Un brouillon.' })
  await persistence.collectMaterialPhrase(lesson, 'umbrella')
  const saved = await reopen()
  expect(saved).toMatchObject({ questionId: 'event', answers: { event: 'a' }, outputDraft: 'Un brouillon.', collectedPhraseIds: ['umbrella'] })
  expect(await db.vocabulary.count()).toBe(1)
  await persistence.collectMaterialPhrase(lesson, 'umbrella')
  expect(await db.vocabulary.count()).toBe(1)
})

it('persists audio separately from expression drafts and leaves incomplete listening unfinished', async () => {
  const withAudio = { ...lesson, audio: { url: '/api/authored', title: '原创音频', sha256: 'b'.repeat(64), expectedDurationSeconds: 100, sourcePage: 1, transcriptPage: 2 } }
  await persistence.queueMaterialStudyPatch(withAudio, { outputDraft: 'Ma réponse.' })
  await persistence.saveMaterialAudioProgress(withAudio, { duration: 100, position: 1, ranges: [{ start: 0, end: 1 }] })
  const saved = await reopen()
  expect(saved.outputDraft).toBe('Ma réponse.')
  expect(saved.audio).toMatchObject({ position: 1, ranges: [{ start: 0, end: 1 }] })
  expect(persistence.materialLessonProgress(withAudio, saved).audioCompleted).toBe(false)
})

it('restores block two page three after leaving immediately', async () => {
  const position = { stepId: 'read', blockId: 'reference', page: 2 }
  const pending = persistence.queueMaterialStudyPatch(lesson, { readingPosition: position })
  await persistence.flushMaterialStudyWrites(); await pending
  const saved = await reopen()
  expect(saved.readingPosition).toEqual(position)
  expect(restoreMaterialPosition(lesson, saved).readingPosition).toEqual(position)
})

it('restores phrase two and its collected status instead of returning to phrase one', async () => {
  await persistence.queueMaterialStudyPatch(lesson, { stepId: 'collect', phraseId: 'rain' })
  await persistence.collectMaterialPhrase(lesson, 'rain')
  const saved = await reopen()
  expect(saved).toMatchObject({ phraseId: 'rain', collectedPhraseIds: ['rain'] })
  expect(restoreMaterialPosition(lesson, saved).phraseId).toBe('rain')
  expect(await db.vocabulary.count()).toBe(1)
})

it('keeps page three in the failed position-save queue and retries it durably', async () => {
  const position = { stepId: 'read', blockId: 'reference', page: 2 }
  const write = vi.spyOn(db.materialStudies, 'put').mockRejectedValue(new Error('unavailable'))
  await expect(persistence.queueMaterialStudyPatch(lesson, { readingPosition: position })).rejects.toThrow('unavailable')
  write.mockRestore()
  const saved = await reopen()
  expect(saved.readingPosition).toEqual(position)
  expect(restoreMaterialPosition(lesson, saved).readingPosition).toEqual(position)
})
