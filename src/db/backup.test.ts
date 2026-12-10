import { describe, expect, it } from 'vitest'
import { OFFLINE_GRAMMAR_QUESTIONS } from '@/data/offlineGrammarQuestions'
import { buildPlanTasks } from '@/db/seed'
import { createPortfolioSlots } from '@/lib/portfolio'
import { readBackupFile, validateBackup } from '@/db/backup'
import { reviewFixture, reviewQuestions } from '../../tests/fixtures/exercisePedagogyReview'
import acceptedB2 from '../../tests/fixtures/b2AcceptedExercise.json'

const emptyBackup = {
  schemaVersion: 2,
  exportedAt: '2026-07-18T00:00:00.000Z',
  data: {
    settings: [], tasks: [], vocabulary: [], vocabularyReviews: [], grammar: [],
    writingProjects: [], writingVersions: [], errors: [], errorRetests: [], portfolioSlots: [],
  },
}

describe('backup validation', () => {
  it.each(['none', 'B1-level', 'A2-level', 'B1-rubric', 'level-scope', 'hash-format', 'reference-quote', 'question-id'] as const)('validates the actual accepted B2 set without bypassing its review: %s', (fault) => {
    const timestamp = '2026-09-18T07:04:07.480Z'
    const set = { ...structuredClone(acceptedB2), id: 'native-b2-accepted', unitId: 'grammar-week-37',
      level: 'B2', scope: 'unit', generator: 'codex', model: 'gpt-6-astra', createdAt: timestamp }
    if (fault === 'B1-level') set.level = 'B1'
    if (fault === 'A2-level') set.level = 'A2'
    if (fault === 'B1-rubric') set.pedagogyReview.rubric = 'b1-pc-imp-v1'
    if (fault === 'level-scope') set.scope = 'level'
    if (fault === 'hash-format') set.pedagogyReview.items[0].audit.candidateHash = 'not-a-hash'
    if (fault === 'reference-quote') set.pedagogyReview.items[0].audit.demand.operations[0].answerSpan.quote = 'tampered'
    if (fault === 'question-id') set.questions[0].id = 'unaudited-question'
    const payload = { ...emptyBackup, data: { ...emptyBackup.data,
      settings: [{ id: 'primary', startDate: '2026-09-05', weeklyMinutes: 600, createdAt: timestamp, updatedAt: timestamp }],
      tasks: buildPlanTasks('2026-09-05'), portfolioSlots: createPortfolioSlots(), exerciseSets: [set],
    } }
    if (fault === 'none') {
      const restored = validateBackup(payload).data.exerciseSets[0]
      expect(restored.questions).toEqual(acceptedB2.questions)
      expect(restored.pedagogyReview).toEqual(acceptedB2.pedagogyReview)
    } else expect(() => validateBackup(payload)).toThrow()
  })

  it.each(['none', 'missing', 'duplicate', 'slot', 'quote', 'verdict', 'level', 'B2-rubric', 'B2-level'] as const)('validates optional pedagogy metadata against archived questions: %s', (fault) => {
    const timestamp = '2026-09-06T00:00:00.000Z'
    const questions = reviewQuestions()
    const pedagogyReview = reviewFixture(questions)
    if (fault === 'missing') pedagogyReview.items.pop()
    if (fault === 'duplicate') pedagogyReview.items[1] = structuredClone(pedagogyReview.items[0])
    if (fault === 'slot') pedagogyReview.items[0].slot.requiredType = 'rewrite'
    if (fault === 'quote') pedagogyReview.items[0].audit.demand.operations[0].answerSpan.quote = 'incorrect'
    if (fault === 'verdict') Object.assign(pedagogyReview.items[0].audit, { verdict: 'uncertain' })
    if (fault === 'B2-rubric') pedagogyReview.rubric = 'b2-grammar-v1'
    const payload = { ...emptyBackup, data: { ...emptyBackup.data,
      settings: [{ id: 'primary', startDate: '2026-09-05', weeklyMinutes: 600, createdAt: timestamp, updatedAt: timestamp }],
      tasks: buildPlanTasks('2026-09-05'), portfolioSlots: createPortfolioSlots(),
      exerciseSets: [{ id: 'reviewed', unitId: 'grammar-week-21', title: '过去时', instructions: '作答', level: fault === 'level' ? 'A2' : fault === 'B2-level' ? 'B2' : 'B1',
        scope: 'unit', questions, generator: 'deepseek', createdAt: timestamp, pedagogyReview }],
    } }
    if (fault === 'none') expect(validateBackup(payload).data.exerciseSets[0].pedagogyReview).toEqual(pedagogyReview)
    else expect(() => validateBackup(payload)).toThrow()
  })

  it('preserves Codex preferences and new provenance alongside historical DeepSeek records', () => {
    const timestamp = '2026-09-13T00:00:00.000Z'
    const base = { unitId: 'grammar-week-3', title: '练习', instructions: '作答', level: 'A1', questions: [OFFLINE_GRAMMAR_QUESTIONS[0]], createdAt: timestamp }
    const backup = validateBackup({ ...emptyBackup, data: { ...emptyBackup.data,
      settings: [{ id: 'primary', startDate: '2026-09-05', weeklyMinutes: 600, createdAt: timestamp, updatedAt: timestamp }],
      tasks: buildPlanTasks('2026-09-05'), portfolioSlots: createPortfolioSlots(),
      preferences: [{ id: 'primary', aiModel: 'deepseek-v4-flash', aiReasoningEffort: 'high', updatedAt: timestamp }],
      exerciseSets: [{ ...base, id: 'old-ai', generator: 'deepseek', model: 'deepseek-v4-flash' }, { ...base, id: 'new-ai', generator: 'codex', model: 'gpt-6-astra' }],
    } })
    expect(backup.data.preferences[0]).toMatchObject({ aiModel: 'deepseek-v4-flash', aiReasoningEffort: 'high' })
    expect(backup.data.exerciseSets.map(({ generator, model }) => [generator, model])).toEqual([['deepseek', 'deepseek-v4-flash'], ['codex', 'gpt-6-astra']])
    const invalid = structuredClone(backup)
    Object.assign(invalid.data.preferences[0], { aiReasoningEffort: 'unknown' })
    expect(() => validateBackup(invalid)).toThrow()
  })

  it('preserves optional exercise scope while accepting old exercise archives without it', () => {
    const timestamp = '2026-09-05T00:00:00.000Z'
    const base = { id: 'set-old', unitId: 'grammar-week-3', title: '旧练习', instructions: '作答', level: 'A1', questions: [OFFLINE_GRAMMAR_QUESTIONS[0]], generator: 'local', createdAt: timestamp }
    const backup = validateBackup({ ...emptyBackup, data: { ...emptyBackup.data,
      settings: [{ id: 'primary', startDate: '2026-09-05', weeklyMinutes: 600, currentLevel: 'A1', targetLevel: 'B2', placementMode: 'self-assessed', createdAt: timestamp, updatedAt: timestamp }],
      portfolioSlots: createPortfolioSlots(),
      tasks: buildPlanTasks('2026-09-05'),
      exerciseSets: [base, { ...base, id: 'set-level', scope: 'level', practiceState: 'active', draft: { version: 1, contextKey: 'unit', index: 0, answer: 'pas encore envoyé', outcomes: [], revealed: false, elapsedSeconds: 17, updatedAt: timestamp } }],
    } })
    expect(backup.data.exerciseSets[0].scope).toBeUndefined()
    expect(backup.data.exerciseSets[1].scope).toBe('level')
    expect(backup.data.exerciseSets[1].draft).toMatchObject({ answer: 'pas encore envoyé', elapsedSeconds: 17 })
    const invalid = structuredClone(backup)
    invalid.data.exerciseSets[1].draft!.index = 100
    expect(() => validateBackup(invalid)).toThrow()
    const completed = structuredClone(backup)
    completed.data.exerciseSets[1].practiceState = 'completed'
    completed.data.exerciseSets[1].draft = undefined
    expect(validateBackup(completed).data.exerciseSets[1].practiceState).toBe('completed')
  })

  it('migrates a structurally valid version 2 backup and supplies new tables', () => {
    const backup = validateBackup(emptyBackup)
    expect(backup.schemaVersion).toBe(6)
    expect(backup.data.localTranscripts).toEqual([])
    expect(backup.data.evidenceEvents).toEqual([])
  })
  it('accepts a structurally valid version 1 backup for legacy field migration', () => {
    const backup = validateBackup({ ...emptyBackup, schemaVersion: 1 })
    expect(backup.schemaVersion).toBe(6)
  })
  it('rejects a future schema', () => expect(() => validateBackup({ ...emptyBackup, schemaVersion: 7 })).toThrow(/更新版本/))
  it('rejects broken writing references', () => {
    const broken = structuredClone(emptyBackup)
    broken.data.writingVersions.push({
      id: 'v1', projectId: 'missing', kind: 'initial', body: 'Bonjour', note: '',
      wordCount: 1, createdAt: '2026-07-18T00:00:00.000Z',
    } as never)
    expect(() => validateBackup(broken)).toThrow(/不存在的项目/)
  })
  it('rejects records without a plan authority', () => {
    const broken = structuredClone(emptyBackup)
    broken.data.errors.push({
      id: 'e1', original: 'à le', category: 'preposition', correction: 'au', rule: '缩合',
      newExample: 'Je vais au cinéma.', sourceDetached: false, nextRetestDate: '2026-07-25',
      status: 'pending', createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
    } as never)
    expect(() => validateBackup(broken)).toThrow(/不能包含学习记录/)
  })
  it('rejects invalid calendar dates and timestamps before domain calculations', () => {
    expect(() => validateBackup({ ...emptyBackup, exportedAt: 'not-a-time' })).toThrow()
    const broken = structuredClone(emptyBackup)
    broken.data.settings.push({
      id: 'primary', startDate: '2026-99-99', weeklyMinutes: 600,
      createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
    } as never)
    expect(() => validateBackup(broken)).toThrow(/有效的 YYYY-MM-DD/)
  })
  it('rejects partial malformed JSON shapes without exposing validator internals', () => {
    expect(() => validateBackup({ schemaVersion: 2 })).toThrow(
      '学习档案结构无效。请确认备份来自兼容版本的 Parcours。',
    )
  })
  it('rejects a local transcript whose segment evidence is malformed', () => {
    const broken = structuredClone(emptyBackup) as typeof emptyBackup & { data: typeof emptyBackup.data & { localTranscripts: unknown[] } }
    broken.data.localTranscripts = [{
      id: 'edito-workbook-01', episodeId: 'edito-workbook-01', episodeTitle: '音轨 01',
      sourceKind: 'edito-workbook', text: 'Bonjour.', language: 'fr', segmentsJson: '{}',
      modelId: 'whisper-base-q5', modelLabel: 'Whisper Base', modelVariant: 'base',
      engineVersion: '0.1.3', backend: 'metal', audioSeconds: 3, inferenceMs: 900,
      truncated: false, status: 'machine-draft', createdAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.000Z',
    }]
    expect(() => validateBackup(broken)).toThrow(/分段不是有效 JSON 数组/)
  })
})

describe('reading a chosen backup file', () => {
  const file = (name: string, text: string) => ({ name, text: () => Promise.resolve(text) })
  const wrongFile = '这不是 Parcours 备份文件。请选择导出的 .json 学习档案。'

  it('rejects a book or CSV picked from the shared open panel with a Chinese message', async () => {
    await expect(readBackupFile(file('livre.epub', 'PK'))).rejects.toThrow(wrongFile)
    await expect(readBackupFile(file('mots.csv', 'mot,étoile'))).rejects.toThrow(wrongFile)
  })

  it('replaces the parser error of a broken .json file', async () => {
    await expect(readBackupFile(file('parcours.json', '{not json'))).rejects.toThrow(wrongFile)
  })

  it('parses a .json backup', async () => {
    await expect(readBackupFile(file('Parcours.JSON', JSON.stringify(emptyBackup)))).resolves.toEqual(emptyBackup)
  })
})
