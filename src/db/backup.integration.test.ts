import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { emptyBackupFrom, exportBackup, importBackup, validateBackup } from '@/db/backup'
import { ParcoursDatabase } from '@/db/db'
import { createPlan } from '@/db/seed'
import { flushWritingDraftWrites, registerWritingDraftFlush } from '@/lib/writingDraftFlush'
import type { BackupPayload, PortfolioSlot, VocabularyEntry, WritingProject, WritingVersion } from '@/types/domain'
import { reviewFixture, reviewQuestions } from '../../tests/fixtures/exercisePedagogyReview'
import acceptedB2 from '../../tests/fixtures/b2AcceptedExercise.json'

let validBackup: BackupPayload
const databaseName = `parcours-backup-test-${crypto.randomUUID()}`
const database = new ParcoursDatabase(databaseName)

const LEGACY_DATABASE_SCHEMA = {
  settings: 'id',
  tasks: 'id, weekId, status, scheduledDate, [weekId+category]',
  vocabulary: 'id, term, level, topic, nextReviewDate, status, [status+nextReviewDate]',
  vocabularyReviews: 'id, entryId, attemptedAt, [entryId+epoch]',
  grammar: 'id, grammarKey, level, writingProjectId',
  writingProjects: 'id, weekId, level, status, portfolioSlotId, updatedAt',
  writingVersions: 'id, projectId, kind, createdAt',
  errors: 'id, category, nextRetestDate, status, sourceId, [status+nextRetestDate]',
  errorRetests: 'id, errorId, attemptedAt',
  portfolioSlots: 'id, type, projectId, position',
}

const vocabulary: VocabularyEntry = {
  id: 'vocab-test', term: 'réussir', meaning: '成功', partOfSpeech: 'verbe',
  genderOrConjugation: '不适用', fixedPreposition: 'réussir à',
  collocations: ['réussir un examen', 'réussir à écrire'], wordFamily: 'réussite, réussi',
  antonymOrConfusable: 'échouer', personalExample: 'Je veux réussir le DELF.', register: 'neutral',
  topic: 'études', level: 'B1', source: 'test', isWritingChunk: false, epoch: 1,
  epochStartedAt: '2026-07-18', checkpointIndex: 0, nextReviewDate: '2026-07-19', status: 'learning',
  createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
}

function addPortfolioCandidate(
  payload: BackupPayload,
  slot: PortfolioSlot,
  overrides: Partial<WritingProject> = {},
  wordCount = 260,
): WritingProject {
  const body = Array.from({ length: wordCount }, () => 'bonjour').join(' ')
  const project: WritingProject = {
    id: `portfolio-${slot.id}`, title: '作品', level: 'B2', genre: 'lettre', workType: slot.type,
    targetMin: 250, targetMax: 350, timed: slot.type === 'timed-b2', status: 'final',
    portfolioSlotId: slot.id, createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T05:00:00.000Z',
    ...overrides,
  }
  const versions: WritingVersion[] = [
    ['initial', '2026-07-18T01:00:00.000Z'],
    ['revision-content', '2026-07-18T02:00:00.000Z'],
    ['revision-language', '2026-07-18T03:00:00.000Z'],
    ['final', '2026-07-18T04:00:00.000Z'],
  ].map(([kind, createdAt], index) => ({
    id: `${project.id}-v${index}`, projectId: project.id, kind: kind as WritingVersion['kind'],
    body, note: index ? '修改' : '', wordCount, createdAt,
  }))
  payload.data.writingProjects.push(project)
  payload.data.writingVersions.push(...versions)
  slot.projectId = project.id
  return project
}

beforeAll(async () => {
  await createPlan('2026-07-18', database)
  await database.vocabulary.add(vocabulary)
  await database.localTranscripts.add({
    id: 'edito-workbook-01', episodeId: 'edito-workbook-01', episodeTitle: 'Édito B2 · 音轨 01',
    sourceKind: 'edito-workbook', text: 'Bonjour à toutes et à tous.', language: 'fr',
    segmentsJson: JSON.stringify([{ text: 'Bonjour à toutes et à tous.', t0Ms: 0, t1Ms: 2100 }]),
    modelId: 'whisper-base-q5', modelLabel: 'Whisper Base · Q5', modelVariant: 'whisper-base',
    engineVersion: '0.1.3', backend: 'metal', device: 'Apple GPU', audioSeconds: 2.1, inferenceMs: 480,
    truncated: false, status: 'verified', createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt: '2026-07-18T00:05:00.000Z', verifiedAt: '2026-07-18T00:05:00.000Z',
  })
  validBackup = await exportBackup(database)
})

afterAll(async () => {
  database.close()
  await database.delete()
})

describe('transactional backup round-trip', () => {
  it('round-trips optional guided verb evidence alongside legacy attempts without inflating mastery', async () => {
    const { ensureCoreVerbs, recordVerbAttempt } = await import('@/lib/verbs')
    await importBackup(validBackup, database)
    await ensureCoreVerbs(database)
    const verb = (await database.verbs.get('verb-etre'))!
    const guided = await recordVerbAttempt({ verb, tense: 'présent', person: 'je', answer: 'suis', assisted: true }, database)
    const legacy = { ...guided, id: 'legacy-verb', person: 'nous', answer: 'sommes', expected: 'sommes' }
    delete legacy.assisted
    await database.verbAttempts.add(legacy)
    const payload = await exportBackup(database)
    await importBackup(payload, database)
    expect(await database.verbAttempts.get(guided.id)).toMatchObject({ correct: true, assisted: true })
    expect((await database.verbAttempts.get(legacy.id))?.assisted).toBeUndefined()
    expect((await database.evidenceEvents.toArray()).some((event) => event.sourceTable === 'verbAttempts' && event.sourceId === guided.id)).toBe(false)
  })
  it('leaves the current archive intact when an editor draft cannot be saved', async () => {
    const isolated = new ParcoursDatabase(`writing-import-failure-${crypto.randomUUID()}`)
    let shouldFail = true
    try {
      await importBackup(validBackup, isolated)
      const unregister = registerWritingDraftFlush(() => shouldFail
        ? Promise.reject(new Error('draft storage unavailable'))
        : Promise.resolve())
      try {
        await expect(importBackup(emptyBackupFrom(validBackup), isolated)).rejects.toThrow('draft storage unavailable')
        expect(await isolated.vocabulary.get(vocabulary.id)).toMatchObject({ meaning: '成功' })
      } finally {
        shouldFail = false
        unregister()
        await flushWritingDraftWrites()
      }
    } finally {
      isolated.close()
      await isolated.delete()
    }
  })

  it('includes an editor write that is still pending when export begins', async () => {
    const isolated = new ParcoursDatabase(`writing-export-race-${crypto.randomUUID()}`)
    let unblock!: () => void
    const gate = new Promise<void>((resolve) => { unblock = resolve })
    try {
      await importBackup(validBackup, isolated)
      let pending = true
      const writer = vi.fn(async () => {
        if (!pending) return
        await gate
        await isolated.vocabulary.update(vocabulary.id, { meaning: '导出前最后输入' })
        pending = false
      })
      const unregister = registerWritingDraftFlush(writer)
      try {
        const exporting = exportBackup(isolated)
        await vi.waitFor(() => expect(writer).toHaveBeenCalled())
        unblock()
        const snapshot = await exporting
        expect(snapshot.data.vocabulary.find(({ id }) => id === vocabulary.id)?.meaning).toBe('导出前最后输入')
      } finally {
        unblock()
        unregister()
      }
    } finally {
      isolated.close()
      await isolated.delete()
    }
  })

  it('settles a delayed editor write before replacing records with the same ID', async () => {
    const isolated = new ParcoursDatabase(`writing-import-race-${crypto.randomUUID()}`)
    let unblock!: () => void
    const gate = new Promise<void>((resolve) => { unblock = resolve })
    try {
      await importBackup(validBackup, isolated)
      const replacement = structuredClone(validBackup)
      replacement.data.vocabulary[0].meaning = '替换档案的新含义'
      let pending = true
      const writer = vi.fn(async () => {
        if (!pending) return
        await gate
        await isolated.vocabulary.update(vocabulary.id, { meaning: '旧档案待写内容' })
        pending = false
      })
      const unregister = registerWritingDraftFlush(writer)
      try {
        const replacing = importBackup(replacement, isolated)
        await vi.waitFor(() => expect(writer).toHaveBeenCalled())
        expect((await isolated.vocabulary.get(vocabulary.id))?.meaning).toBe('成功')
        unblock()
        await replacing
        expect((await isolated.vocabulary.get(vocabulary.id))?.meaning).toBe('替换档案的新含义')
      } finally {
        unblock()
        unregister()
      }
    } finally {
      isolated.close()
      await isolated.delete()
    }
  })

  it('exports and restores the real accepted 25-question B2 set with all audit hashes and saved answers intact', async () => {
    const isolated = new ParcoursDatabase(`b2-accepted-roundtrip-${crypto.randomUUID()}`)
    try {
      const timestamp = '2026-09-18T07:04:07.480Z'
      const responses = Object.fromEntries(acceptedB2.questions.slice(0, 9).map((q) => [q.id, { answer: q.answer, status: 'correct' }]))
      const set = { ...structuredClone(acceptedB2), id: 'native-b2-accepted', unitId: 'grammar-week-37', level: 'B2', scope: 'unit',
        generator: 'codex', model: 'gpt-6-astra', createdAt: timestamp, practiceState: 'active',
        draft: { version: 2, contextKey: '["grammar-week-37",null,[]]', index: 9, answer: '', revealed: false,
          elapsedSeconds: 120, updatedAt: timestamp, summary: false, responses } }
      const payload = validateBackup({ ...validBackup, data: { ...validBackup.data, exerciseSets: [set] } })
      await importBackup(payload, isolated)
      isolated.close()
      await isolated.open()
      const exported = await exportBackup(isolated)
      const actual = exported.data.exerciseSets[0]
      expect(actual.questions).toEqual(acceptedB2.questions)
      expect(actual.pedagogyReview).toEqual(acceptedB2.pedagogyReview)
      expect(actual.pedagogyReview?.items.map((item) => item.audit.candidateHash)).toEqual(acceptedB2.pedagogyReview.items.map((item) => item.audit.candidateHash))
      expect(actual.draft).toMatchObject({ version: 2, index: 9, responses })
      await importBackup(exported, isolated)
      expect((await exportBackup(isolated)).data.exerciseSets).toEqual(exported.data.exerciseSets)
    } finally {
      isolated.close()
      await isolated.delete()
    }
  })

  it('round-trips new writing suggestion types without relabeling legacy feedback', async () => {
    const isolated = new ParcoursDatabase(`writing-kinds-roundtrip-${crypto.randomUUID()}`)
    try {
      const payload = structuredClone(validBackup)
      const project = addPortfolioCandidate(payload, payload.data.portfolioSlots[0])
      const base = { projectId: project.id, startOffset: 0, endOffset: 2, original: 'je', replacement: "j'",
        explanationZh: '元音前需要省音。', status: 'pending' as const, createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z' }
      payload.data.writingCorrections = [
        { ...base, id: 'legacy-writing-error', category: 'orthography' },
        { ...base, id: 'new-writing-error', kind: 'language-error', category: 'orthography' },
        { ...base, id: 'new-writing-expression', kind: 'expression-suggestion', original: 'très utile', replacement: 'utile', endOffset: 10, explanationZh: '可选表达，原句正确。' },
      ]
      await importBackup(payload, isolated)
      isolated.close()
      await isolated.open()
      const restored = await exportBackup(isolated)
      expect(restored.data.writingCorrections.sort((a, b) => a.id.localeCompare(b.id)))
        .toEqual(payload.data.writingCorrections.sort((a, b) => a.id.localeCompare(b.id)))
      const invalid = structuredClone(payload)
      invalid.data.writingCorrections[0] = { ...base, id: 'error-without-category', kind: 'language-error' }
      expect(() => validateBackup(invalid)).toThrow()
    } finally {
      isolated.close()
      await isolated.delete()
    }
  })

  it('restores the full final-candidate audit and leaves legacy exercise sets unaudited', async () => {
    const isolated = new ParcoursDatabase(`pedagogy-roundtrip-${crypto.randomUUID()}`)
    try {
      const payload = structuredClone(validBackup)
      const questions = reviewQuestions()
      const pedagogyReview = reviewFixture(questions)
      const base = { id: 'reviewed', unitId: 'grammar-week-21', title: '过去时', instructions: '作答', level: 'B1' as const,
        scope: 'unit' as const, questions, generator: 'deepseek' as const, createdAt: '2026-09-06T00:00:00.000Z' }
      payload.data.exerciseSets = [{ ...base, pedagogyReview }, { ...base, id: 'legacy' }]
      await importBackup(payload, isolated)
      isolated.close()
      await isolated.open()
      const restored = await exportBackup(isolated)
      expect(restored.data.exerciseSets.find((set) => set.id === 'reviewed')?.pedagogyReview).toEqual(pedagogyReview)
      expect(restored.data.exerciseSets.find((set) => set.id === 'legacy')?.pedagogyReview).toBeUndefined()
    } finally {
      isolated.close()
      await isolated.delete()
    }
  })

  it('keeps a valid saved vocabulary draft even before weekly evidence is complete', () => {
    const partial = structuredClone(validBackup)
    partial.data.vocabulary = [{
      ...vocabulary,
      id: 'vocab-partial',
      term: 'hésiter',
      meaning: '犹豫',
      partOfSpeech: '',
      genderOrConjugation: '',
      fixedPreposition: '',
      collocations: ['', ''],
      wordFamily: '',
      antonymOrConfusable: '',
    }]

    expect(validateBackup(partial).data.vocabulary[0]).toMatchObject({
      id: 'vocab-partial',
      partOfSpeech: '',
    })
  })

  it('derives a valid empty schema without carrying any learner record into reset', () => {
    const empty = emptyBackupFrom(validBackup, '2026-07-18T12:00:00.000Z')
    expect(empty.schemaVersion).toBe(6)
    expect(empty.exportedAt).toBe('2026-07-18T12:00:00.000Z')
    expect(Object.keys(empty.data)).toHaveLength(28)
    expect(Object.values(empty.data).every((collection) => collection.length === 0)).toBe(true)
  })

  it('exports and restores every table without partial loss', async () => {
    await database.vocabulary.clear()
    expect(await database.vocabulary.count()).toBe(0)
    await importBackup(validBackup, database)
    expect(await database.tasks.count()).toBe(320)
    expect(await database.portfolioSlots.count()).toBe(8)
    expect(await database.vocabulary.get(vocabulary.id)).toMatchObject({ term: 'réussir', checkpointIndex: 0 })
    expect(await database.localTranscripts.get('edito-workbook-01')).toMatchObject({
      status: 'verified', modelId: 'whisper-base-q5', text: 'Bonjour à toutes et à tous.',
    })
  })

  it('exports one consistent snapshot while a linked write transaction competes', async () => {
    const linked = { ...vocabulary, id: 'vocab-linked', term: 'approfondir' }
    const writer = database.transaction('rw', database.vocabulary, database.vocabularyReviews, async () => {
      await database.vocabulary.put(linked)
      await database.vocabularyReviews.put({
        id: 'review-linked', entryId: linked.id, epoch: 1, checkpointIndex: 0,
        attemptedAt: '2026-07-18T12:00:00.000Z', recallRate: 1, passed: true,
      })
    })
    const [snapshot] = await Promise.all([exportBackup(database), writer])
    const hasEntry = snapshot.data.vocabulary.some(({ id }) => id === linked.id)
    const hasReview = snapshot.data.vocabularyReviews.some(({ id }) => id === 'review-linked')
    expect(hasEntry).toBe(hasReview)
  })

  it('migrates legacy writing fields on import and on the current sync export path', async () => {
    const legacyPayload = structuredClone(validBackup)
    legacyPayload.schemaVersion = 1
    legacyPayload.data.writingProjects.push({
      id: 'legacy-inline-draft', title: 'Ancien brouillon', level: 'A2', genre: 'journal',
      targetMin: 20, targetMax: 120, body: 'Je garde ce brouillon ancien.', note: 'note ancienne',
      createdAt: '2026-07-18T06:00:00.000Z', updatedAt: '2026-07-18T06:30:00.000Z',
    } as never)
    legacyPayload.data.writingProjects.push({
      id: 'legacy-unproven-final', title: 'Ancien texte non vérifié', level: 'B1', genre: 'essai',
      targetMin: 20, targetMax: 160, body: 'Ce texte ne devient pas une version finale.',
      status: 'final', createdAt: '2026-07-18T06:40:00.000Z', updatedAt: '2026-07-18T06:50:00.000Z',
    } as never)

    const migrationDatabase = new ParcoursDatabase(`parcours-writing-migration-${crypto.randomUUID()}`)
    try {
      await importBackup(legacyPayload, migrationDatabase)
      expect(await migrationDatabase.writingProjects.get('legacy-inline-draft')).toMatchObject({
        workType: 'practice',
        timed: false,
        status: 'draft',
        draftBody: 'Je garde ce brouillon ancien.',
        draftNote: 'note ancienne',
        draftUpdatedAt: '2026-07-18T06:30:00.000Z',
      })
      expect(await migrationDatabase.writingVersions.where('projectId').equals('legacy-inline-draft').count()).toBe(0)
      expect(await migrationDatabase.writingProjects.get('legacy-unproven-final')).toMatchObject({
        workType: 'practice',
        timed: false,
        status: 'draft',
        draftBody: 'Ce texte ne devient pas une version finale.',
      })
      expect(await migrationDatabase.writingVersions.where('projectId').equals('legacy-unproven-final').count()).toBe(0)

      await migrationDatabase.writingProjects.put({
        id: 'legacy-sync-push', title: 'Brouillon synchronisé', level: 'B1', genre: 'lettre',
        workType: 'formal_letter', targetMin: 20, targetMax: 140, timed: 'false', status: 'draft',
        draftBody: 'Ce texte doit rester exactement ici.', draftNote: 'à revoir',
        draftUpdatedAt: '2026-07-18T07:30:00.000Z',
        createdAt: '2026-07-18T07:00:00.000Z', updatedAt: '2026-07-18T07:30:00.000Z',
      } as never)
      const syncPayload = await exportBackup(migrationDatabase)
      expect(syncPayload.data.writingProjects.find(({ id }) => id === 'legacy-sync-push')).toMatchObject({
        workType: 'formal-letter',
        timed: false,
        status: 'draft',
        draftBody: 'Ce texte doit rester exactement ici.',
        draftNote: 'à revoir',
        draftUpdatedAt: '2026-07-18T07:30:00.000Z',
      })
    } finally {
      migrationDatabase.close()
      await migrationDatabase.delete()
    }
  })

  it('upgrades an IndexedDB version 1 writing profile without losing body evidence', async () => {
    const name = `parcours-writing-v1-${crypto.randomUUID()}`
    const legacyDatabase = new Dexie(name)
    legacyDatabase.version(1).stores(LEGACY_DATABASE_SCHEMA)
    await legacyDatabase.open()
    await legacyDatabase.table('writingProjects').put({
      id: 'legacy-db-draft', title: 'Texte ancien', level: 'A2', genre: 'récit',
      targetMin: 20, targetMax: 100, body: 'Le corps du texte reste présent.',
      createdAt: '2026-07-18T08:00:00.000Z', updatedAt: '2026-07-18T08:30:00.000Z',
    })
    await legacyDatabase.table('writingVersions').put({
      id: 'legacy-db-version', projectId: 'legacy-db-draft', kind: 'initial',
      body: 'Une version déjà enregistrée.', note: '', wordCount: 4,
      createdAt: '2026-07-18T08:15:00.000Z',
    })
    legacyDatabase.close()

    const upgradedDatabase = new ParcoursDatabase(name)
    try {
      await upgradedDatabase.open()
      expect(await upgradedDatabase.writingProjects.get('legacy-db-draft')).toMatchObject({
        workType: 'practice',
        timed: false,
        status: 'draft',
        draftBody: 'Le corps du texte reste présent.',
        draftUpdatedAt: '2026-07-18T08:30:00.000Z',
      })
      expect(await upgradedDatabase.writingVersions.get('legacy-db-version')).toMatchObject({
        body: 'Une version déjà enregistrée.',
        kind: 'initial',
      })
      expect(await upgradedDatabase.writingVersions.where('projectId').equals('legacy-db-draft').count()).toBe(1)
    } finally {
      upgradedDatabase.close()
      await upgradedDatabase.delete()
    }
  })

  it('repairs a diagnostic final written before the initial-snapshot invariant', async () => {
    const name = `parcours-writing-diagnostic-v9-${crypto.randomUUID()}`
    const legacyDatabase = new Dexie(name)
    legacyDatabase.version(9).stores({
      writingProjects: 'id, weekId, level, status, portfolioSlotId, updatedAt',
      writingVersions: 'id, projectId, kind, createdAt',
    })
    await legacyDatabase.open()
    await legacyDatabase.table('writingProjects').put({
      id: 'legacy-diagnostic-final', weekId: 1, title: 'Diagnostic', level: 'diagnostic', genre: '诊断性自述',
      workType: 'practice', targetMin: 50, targetMax: 150, timed: false, status: 'final',
      createdAt: '2026-08-31T08:00:00.000Z', updatedAt: '2026-08-31T08:10:00.000Z',
    })
    await legacyDatabase.table('writingVersions').put({
      id: 'legacy-diagnostic-final-version', projectId: 'legacy-diagnostic-final', kind: 'final',
      body: Array.from({ length: 53 }, () => 'mot').join(' '), note: '', wordCount: 53,
      createdAt: '2026-08-31T08:10:00.000Z',
    })
    legacyDatabase.close()

    const upgradedDatabase = new ParcoursDatabase(name)
    try {
      await upgradedDatabase.open()
      const upgradedVersions = await upgradedDatabase.writingVersions
        .where('projectId').equals('legacy-diagnostic-final').sortBy('createdAt')
      expect(upgradedVersions.map(({ kind }) => kind)).toEqual(['initial', 'final'])
      expect(upgradedVersions[0].body).toBe(upgradedVersions[1].body)
    } finally {
      upgradedDatabase.close()
      await upgradedDatabase.delete()
    }
  })

  it('uses an existing portfolio link as evidence for legacy work type and timing', () => {
    const payload = structuredClone(validBackup)
    payload.schemaVersion = 1
    const project = addPortfolioCandidate(payload, payload.data.portfolioSlots[7])
    delete (project as Partial<WritingProject>).workType
    delete (project as Partial<WritingProject>).timed

    const migrated = validateBackup(payload)
    const migratedProject = migrated.data.writingProjects.find(({ id }) => id === project.id)
    expect(migratedProject).toMatchObject({
      workType: 'timed-b2',
      timed: true,
      status: 'final',
      portfolioSlotId: 'timed-b2-1',
    })
    expect(migrated.data.writingVersions.filter(({ projectId }) => projectId === project.id)).toHaveLength(4)
  })

  it('rejects duplicate IDs before writing', () => {
    const payload = structuredClone(validBackup)
    payload.data.tasks[1].id = payload.data.tasks[0].id
    expect(() => validateBackup(payload)).toThrow(/重复 ID/)
  })

  it('accepts legacy error retests without an answer while preserving new typed answers', () => {
    const payload = structuredClone(validBackup)
    payload.data.errors.push({
      id: 'legacy-retest-error', original: 'Je va.', category: 'tense', correction: 'Je vais.',
      rule: 'aller 的 je 变位是 vais。', newExample: 'Je vais au travail.', sourceDetached: false,
      nextRetestDate: '', status: 'passed', createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-19T00:00:00.000Z',
    })
    payload.data.errorRetests.push({
      id: 'legacy-retest', errorId: 'legacy-retest-error',
      attemptedAt: '2026-07-19T00:00:00.000Z', passed: true,
    })
    payload.data.errorRetests.push({
      id: 'typed-retest', errorId: 'legacy-retest-error', answer: 'Je vais.',
      attemptedAt: '2026-07-20T00:00:00.000Z', passed: true,
    })

    const parsed = validateBackup(payload)
    expect(parsed.data.errorRetests.find(({ id }) => id === 'legacy-retest')?.answer).toBeUndefined()
    expect(parsed.data.errorRetests.find(({ id }) => id === 'typed-retest')?.answer).toBe('Je vais.')
  })

  it('round-trips orthography errors created by writing correction', () => {
    const payload = structuredClone(validBackup)
    const project = addPortfolioCandidate(payload, payload.data.portfolioSlots[0])
    const version = payload.data.writingVersions.find(({ projectId }) => projectId === project.id)
    payload.data.errors.push({
      id: 'orthography-error', original: 'je écris', category: 'orthography', correction: "j'écris",
      rule: '元音前需要省音。', newExample: "J'écris chaque jour.", sourceType: 'writing', sourceId: project.id,
      sourceDetached: false, nextRetestDate: '2026-07-19', status: 'pending',
      createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
    })
    payload.data.writingCorrections.push({
      id: 'orthography-correction', projectId: project.id, versionId: version?.id,
      startOffset: 0, endOffset: 2, original: 'je', replacement: "j'", explanationZh: '元音前需要省音。',
      category: 'orthography', status: 'pending', createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
    })

    const parsed = validateBackup(payload)
    expect(parsed.data.errors.at(-1)?.category).toBe('orthography')
    expect(parsed.data.writingCorrections.at(-1)?.category).toBe('orthography')
  })

  it('leaves current data untouched when an import fails validation', async () => {
    const before = await database.tasks.count()
    const payload = structuredClone(validBackup)
    payload.data.tasks.pop()
    await expect(importBackup(payload, database)).rejects.toThrow(/64 周 × 5 类任务/)
    expect(await database.tasks.count()).toBe(before)
  })

  it('rejects a completed task without completion evidence', () => {
    const payload = structuredClone(validBackup)
    payload.data.tasks[0].status = 'completed'
    payload.data.tasks[0].completedAt = undefined
    expect(() => validateBackup(payload)).toThrow(/缺少完成时间/)
  })

  it('validates optional per-day session activity without rejecting legacy sessions', () => {
    const payload = structuredClone(validBackup)
    payload.data.sessions = [{
      id: 'session-daily', kind: 'reading',
      startedAt: '2026-08-29T15:59:00.000Z', lastActiveAt: '2026-08-29T16:01:00.000Z',
      activeSeconds: 120, activeSecondsByDate: { '2026-08-29': 60, '2026-08-30': 60 },
      status: 'completed', endedAt: '2026-08-29T16:01:00.000Z',
    }]
    expect(validateBackup(payload).data.sessions[0].activeSecondsByDate).toEqual({
      '2026-08-29': 60, '2026-08-30': 60,
    })

    delete payload.data.sessions[0].activeSecondsByDate
    expect(validateBackup(payload).data.sessions[0].activeSecondsByDate).toBeUndefined()

    payload.data.sessions[0].activeSecondsByDate = { '2026-08-30': 119 }
    expect(() => validateBackup(payload)).toThrow(/每日活动时长与总时长不一致/)
  })

  it('rejects an incomplete plan task matrix', () => {
    const payload = structuredClone(validBackup)
    payload.data.tasks.pop()
    expect(() => validateBackup(payload)).toThrow(/64 周 × 5 类任务/)
  })

  it('rejects a final writing without the required four-step chain', () => {
    const payload = structuredClone(validBackup)
    const project: WritingProject = {
      id: 'writing-final', title: '观点文', level: 'B2', genre: 'essai', workType: 'argumentative', targetMin: 250,
      targetMax: 350, timed: false, status: 'final', createdAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.000Z',
    }
    payload.data.writingProjects.push(project)
    expect(() => validateBackup(payload)).toThrow(/版本链无效/)
  })

  it('rejects a draft assigned to a portfolio slot', () => {
    const payload = structuredClone(validBackup)
    const slot = payload.data.portfolioSlots[0]
    const project: WritingProject = {
      id: 'writing-draft', title: '草稿', level: 'B2', genre: 'lettre', workType: 'formal-letter', targetMin: 250,
      targetMax: 350, timed: false, status: 'draft', portfolioSlotId: slot.id,
      createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
    }
    payload.data.writingProjects.push(project)
    slot.projectId = project.id
    expect(() => validateBackup(payload)).toThrow(/只有定稿/)
  })

  it('rejects impossible review state', () => {
    const payload = structuredClone(validBackup)
    payload.data.vocabulary[0].status = 'mature'
    expect(() => validateBackup(payload)).toThrow(/不应保留下次复习日/)
  })

  it('rejects a vocabulary record missing a base capture field', () => {
    const payload = structuredClone(validBackup)
    payload.data.vocabulary[0].meaning = ''
    expect(() => validateBackup(payload)).toThrow(/学习档案结构无效/)
  })

  it('allows the optional vocabulary example to be added later', () => {
    const payload = structuredClone(validBackup)
    payload.data.vocabulary[0].personalExample = ''
    expect(validateBackup(payload).data.vocabulary[0].personalExample).toBe('')
  })

  it('rejects impossible grammar scores, blank evidence, and future retests', () => {
    const payload = structuredClone(validBackup)
    payload.data.grammar.push({
      id: 'grammar-invalid', grammarKey: 'g', title: '语法', level: 'B1', rule: '规则', contrast: '对比',
      controlledCorrect: 25, controlledTotal: 20, transformations: ['   '], personalExamples: [],
      writingUsageCount: 0, writingVerified: false, rationale: '', firstCompletedAt: '2099-01-01',
      retestAt: '2099-01-15', retestScore: 0.9, updatedAt: '2026-07-18T00:00:00.000Z',
    })
    expect(() => validateBackup(payload)).toThrow(/语法证据无效/)
  })

  it('validates grammar and writing error references with complete source pairing', () => {
    const grammarMissing = structuredClone(validBackup)
    grammarMissing.data.errors.push({
      id: 'e-grammar', original: 'x', category: 'mood', correction: 'y', rule: 'r', newExample: 'z',
      sourceType: 'grammar', sourceId: 'missing', sourceDetached: false, nextRetestDate: '2026-07-19',
      status: 'pending', createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
    })
    expect(() => validateBackup(grammarMissing)).toThrow(/不存在的语法/)

    const unpaired = structuredClone(validBackup)
    unpaired.data.errors.push({
      id: 'e-unpaired', original: 'x', category: 'mood', correction: 'y', rule: 'r', newExample: 'z',
      sourceType: 'writing', sourceDetached: false, nextRetestDate: '2026-07-19', status: 'pending',
      createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
    })
    expect(() => validateBackup(unpaired)).toThrow(/成对存在/)
  })

  it('requires the canonical eight-slot layout', () => {
    const payload = structuredClone(validBackup)
    payload.data.portfolioSlots[0].label = '任意槽位'
    expect(() => validateBackup(payload)).toThrow(/规范位置/)
  })

  it('rejects a final whose type or word count does not fit its slot', () => {
    const wrongType = structuredClone(validBackup)
    addPortfolioCandidate(wrongType, wrongType.data.portfolioSlots[0], { workType: 'narrative' })
    expect(() => validateBackup(wrongType)).toThrow(/不符合作品集槽位/)

    const tooShort = structuredClone(validBackup)
    addPortfolioCandidate(tooShort, tooShort.data.portfolioSlots[0], {}, 22)
    expect(() => validateBackup(tooShort)).toThrow(/250–350/)
  })

  it('requires timed B2 evidence for the timed portfolio slot', () => {
    const payload = structuredClone(validBackup)
    addPortfolioCandidate(payload, payload.data.portfolioSlots[7], { timed: false })
    expect(() => validateBackup(payload)).toThrow(/限时 B2/)
  })

  it('rejects a four-step chain whose timestamps reverse the revision order', () => {
    const payload = structuredClone(validBackup)
    const project = addPortfolioCandidate(payload, payload.data.portfolioSlots[0])
    const content = payload.data.writingVersions.find((version) => version.projectId === project.id && version.kind === 'revision-content')
    const language = payload.data.writingVersions.find((version) => version.projectId === project.id && version.kind === 'revision-language')
    if (!content || !language) throw new Error('测试版本缺失')
    content.createdAt = '2026-07-18T03:30:00.000Z'
    language.createdAt = '2026-07-18T02:30:00.000Z'
    expect(() => validateBackup(payload)).toThrow(/revision-language/)
  })
})
