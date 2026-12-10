import type { MaterialStudy } from '@/types/materialLesson'
import type { LessonStudyRecord } from '@/types/lessonStudy'
import type { CarryItem, SeanceAudio, SeanceRecord } from '@/types/seance'
import Dexie, { type EntityTable } from 'dexie'
import { createId } from '@/lib/ids'
import type {
  ErrorEntry,
  ErrorRetestAttempt,
  ExerciseAttempt,
  ExerciseSet,
  GrammarRecord,
  AIAnalysis,
  AppPreference,
  LearnerSkillState,
  LearningEvidenceEvent,
  LearningSession,
  LearningTask,
  ListeningScaffoldRecord,
  ListeningAttempt,
  LocalTranscript,
  PlanSettings,
  PortfolioSlot,
  PortfolioSlotType,
  VerbConjugationAttempt,
  VerbEntry,
  VocabularyEntry,
  VocabularyRelation,
  VocabularyReviewAttempt,
  WritingCorrection,
  WritingProject,
  WritingWorkType,
  WritingVersion,
} from '@/types/domain'

type StoredRecord = Record<string, unknown>

const WRITING_WORK_TYPES = new Set<WritingWorkType>([
  'practice',
  'formal-letter',
  'argumentative',
  'arts-review',
  'narrative',
  'long-form',
  'timed-b2',
])

const PORTFOLIO_WORK_TYPES = new Set<PortfolioSlotType>([
  'formal-letter',
  'argumentative',
  'arts-review',
  'narrative',
  'long-form',
  'timed-b2',
])

const LEGACY_WORK_TYPE_ALIASES: Record<string, WritingWorkType> = {
  'free-writing': 'practice',
  exercise: 'practice',
  letter: 'formal-letter',
  'formal-letter': 'formal-letter',
  'argumentative-essay': 'argumentative',
  argumentation: 'argumentative',
  essay: 'argumentative',
  'art-review': 'arts-review',
  review: 'arts-review',
  story: 'narrative',
  longform: 'long-form',
  timed: 'timed-b2',
  'timed-writing': 'timed-b2',
  timedb2: 'timed-b2',
  练习: 'practice',
  正式信: 'formal-letter',
  论证文: 'argumentative',
  电影或艺术评论: 'arts-review',
  叙事文: 'narrative',
  长文: 'long-form',
  限时写作: 'timed-b2',
}

function storedRecord(value: unknown): StoredRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as StoredRecord
    : undefined
}

function canonicalWorkType(value: unknown): WritingWorkType | undefined {
  if (typeof value !== 'string') return undefined
  if (WRITING_WORK_TYPES.has(value as WritingWorkType)) return value as WritingWorkType
  const canonical = value.trim().toLocaleLowerCase().replace(/[_\s]+/g, '-')
  if (WRITING_WORK_TYPES.has(canonical as WritingWorkType)) return canonical as WritingWorkType
  return LEGACY_WORK_TYPE_ALIASES[canonical]
}

function isCurrentWorkType(value: unknown): value is WritingWorkType {
  return typeof value === 'string' && WRITING_WORK_TYPES.has(value as WritingWorkType)
}

function portfolioWorkType(value: unknown): PortfolioSlotType | undefined {
  const normalized = canonicalWorkType(value)
  return normalized && PORTFOLIO_WORK_TYPES.has(normalized as PortfolioSlotType)
    ? normalized as PortfolioSlotType
    : undefined
}

function normalizedTimed(value: unknown, workType: WritingWorkType): boolean {
  if (typeof value === 'boolean') return value
  if (value === 1 || (typeof value === 'string' && value.trim().toLocaleLowerCase() === 'true')) return true
  if (value === 0 || (typeof value === 'string' && value.trim().toLocaleLowerCase() === 'false')) return false
  return workType === 'timed-b2'
}

function projectHasFinalVersion(projectId: string, versions: readonly unknown[]): boolean {
  return versions.some((value) => {
    const version = storedRecord(value)
    return version?.projectId === projectId && version.kind === 'final'
  })
}

/**
 * Normalizes only legacy writing fields. Unknown fields are deliberately kept:
 * old inline bodies and the current draftBody/draftNote/draftUpdatedAt fields
 * must survive both IndexedDB upgrades and backup/sync round-trips.
 */
export function migrateLegacyWritingProjects(
  writingProjects: readonly unknown[],
  writingVersions: readonly unknown[],
  portfolioSlots: readonly unknown[],
  schemaVersion?: number,
): unknown[] {
  const slotTypesById = new Map<string, PortfolioSlotType>()
  const slotTypesByProjectId = new Map<string, PortfolioSlotType>()
  for (const value of portfolioSlots) {
    const slot = storedRecord(value)
    if (!slot || typeof slot.id !== 'string') continue
    const type = portfolioWorkType(slot.type)
    if (!type) continue
    slotTypesById.set(slot.id, type)
    if (typeof slot.projectId === 'string') slotTypesByProjectId.set(slot.projectId, type)
  }

  return writingProjects.map((value) => {
    const project = storedRecord(value)
    if (!project || typeof project.id !== 'string') return value

    const currentWorkType = canonicalWorkType(project.workType)
    const legacyWorkType = canonicalWorkType(project.writingType)
    const linkedSlotType = typeof project.portfolioSlotId === 'string'
      ? slotTypesById.get(project.portfolioSlotId)
      : slotTypesByProjectId.get(project.id)
    const workType = currentWorkType ?? legacyWorkType ?? linkedSlotType ?? 'practice'
    const timedSource = project.timed === undefined ? project.isTimed : project.timed
    const needsLegacyDefaults = schemaVersion === 1
      || !isCurrentWorkType(project.workType)
      || typeof project.timed !== 'boolean'

    const migrated: StoredRecord = {
      ...project,
      workType,
      timed: normalizedTimed(timedSource, workType),
    }

    if (project.status !== 'draft' && project.status !== 'final') {
      migrated.status = 'draft'
    } else if (
      project.status === 'final'
      && needsLegacyDefaults
      && !projectHasFinalVersion(project.id, writingVersions)
    ) {
      // A legacy flag without a final version is not evidence of a final draft.
      migrated.status = 'draft'
    }

    const legacyBody = typeof project.body === 'string'
      ? project.body
      : typeof project.content === 'string' ? project.content : undefined
    if (project.draftBody === undefined && legacyBody !== undefined) {
      migrated.draftBody = legacyBody
      if (project.draftUpdatedAt === undefined) {
        migrated.draftUpdatedAt = typeof project.updatedAt === 'string'
          ? project.updatedAt
          : project.createdAt
      }
    }
    if (project.draftNote === undefined && typeof project.note === 'string') {
      migrated.draftNote = project.note
    }

    return migrated
  })
}

export class ParcoursDatabase extends Dexie {
  settings!: EntityTable<PlanSettings, 'id'>
  tasks!: EntityTable<LearningTask, 'id'>
  vocabulary!: EntityTable<VocabularyEntry, 'id'>
  vocabularyReviews!: EntityTable<VocabularyReviewAttempt, 'id'>
  grammar!: EntityTable<GrammarRecord, 'id'>
  writingProjects!: EntityTable<WritingProject, 'id'>
  writingVersions!: EntityTable<WritingVersion, 'id'>
  errors!: EntityTable<ErrorEntry, 'id'>
  errorRetests!: EntityTable<ErrorRetestAttempt, 'id'>
  portfolioSlots!: EntityTable<PortfolioSlot, 'id'>
  sessions!: EntityTable<LearningSession, 'id'>
  exerciseSets!: EntityTable<ExerciseSet, 'id'>
  exerciseAttempts!: EntityTable<ExerciseAttempt, 'id'>
  listeningAttempts!: EntityTable<ListeningAttempt, 'id'>
  localTranscripts!: EntityTable<LocalTranscript, 'id'>
  aiAnalyses!: EntityTable<AIAnalysis, 'id'>
  preferences!: EntityTable<AppPreference, 'id'>
  evidenceEvents!: EntityTable<LearningEvidenceEvent, 'id'>
  skillStates!: EntityTable<LearnerSkillState, 'id'>
  vocabularyRelations!: EntityTable<VocabularyRelation, 'id'>
  verbs!: EntityTable<VerbEntry, 'id'>
  verbAttempts!: EntityTable<VerbConjugationAttempt, 'id'>
  writingCorrections!: EntityTable<WritingCorrection, 'id'>
  listeningScaffolds!: EntityTable<ListeningScaffoldRecord, 'id'>
  materialStudies!: EntityTable<MaterialStudy, 'id'>
  lessonStudies!: EntityTable<LessonStudyRecord, 'id'>
  seances!: EntityTable<SeanceRecord, 'id'>
  carryItems!: EntityTable<CarryItem, 'id'>
  /** Raw recordings: local only, never exported, mirrored or sent anywhere. */
  seanceAudio!: EntityTable<SeanceAudio, 'id'>

  constructor(name = 'parcours') {
    super(name)
    this.version(1).stores({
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
    })
    this.version(2).stores({
      vocabulary: 'id, term, level, topic, createdAt, nextReviewDate, status, [status+nextReviewDate]',
      errors: 'id, category, createdAt, nextRetestDate, status, sourceId, [status+nextRetestDate]',
    })
    this.version(3).stores({
      sessions: 'id, kind, taskId, unitId, sourceId, startedAt, status, [taskId+status]',
      exerciseSets: 'id, unitId, taskId, createdAt, generator',
      exerciseAttempts: 'id, setId, questionId, sessionId, attemptedAt, [setId+questionId]',
      listeningAttempts: 'id, sessionId, episodeId, createdAt',
      aiAnalyses: 'id, kind, sourceId, createdAt, [kind+sourceId]',
    })
    this.version(4).stores({
      preferences: 'id',
    })
    this.version(5).stores({
      localTranscripts: 'id, episodeId, sourceKind, status, updatedAt, [sourceKind+status]',
    })
    this.version(6).stores({
      evidenceEvents: 'id, kind, domain, componentKey, occurredAt, sourceId, [domain+occurredAt], [sourceTable+sourceId]',
      skillStates: 'id, domain, mastery, errorDebt, nextReviewDate, updatedAt',
      vocabularyRelations: 'id, entryId, relatedEntryId, relatedTerm, type, [entryId+type]',
      verbs: 'id, lemma, level, group, updatedAt',
      verbAttempts: 'id, verbId, tense, attemptedAt, [verbId+tense]',
      writingCorrections: 'id, projectId, versionId, status, createdAt, [projectId+status]',
      listeningScaffolds: 'id, sessionId, episodeId, stage, createdAt, [episodeId+stage]',
    })
    this.version(7).stores({
      grammar: 'id, grammarKey, level, writingProjectId, updatedAt',
    })
    this.version(8).upgrade(async (transaction) => {
      const projects = transaction.table<StoredRecord, string>('writingProjects')
      const [writingProjects, writingVersions, portfolioSlots] = await Promise.all([
        projects.toArray(),
        transaction.table<StoredRecord, string>('writingVersions').toArray(),
        transaction.table<StoredRecord, string>('portfolioSlots').toArray(),
      ])
      await projects.bulkPut(
        migrateLegacyWritingProjects(writingProjects, writingVersions, portfolioSlots) as StoredRecord[],
      )
    })
    this.version(9).upgrade(async (transaction) => {
      const settings = transaction.table<StoredRecord, string>('settings')
      const current = await settings.get('primary')
      if (!current) return
      const now = typeof current.updatedAt === 'string' ? current.updatedAt : new Date().toISOString()
      await settings.put({
        ...current,
        currentLevel: ['diagnostic', 'A1', 'A2', 'B1', 'B2'].includes(String(current.currentLevel))
          ? current.currentLevel
          : 'diagnostic',
        targetLevel: ['A1', 'A2', 'B1', 'B2'].includes(String(current.targetLevel))
          ? current.targetLevel
          : 'B2',
        placementMode: current.placementMode === 'self-assessed' ? 'self-assessed' : 'diagnostic',
        placementUpdatedAt: typeof current.placementUpdatedAt === 'string' ? current.placementUpdatedAt : now,
      })
    })
    this.version(10).upgrade(async (transaction) => {
      const projects = transaction.table<StoredRecord, string>('writingProjects')
      const versions = transaction.table<StoredRecord, string>('writingVersions')
      const [writingProjects, writingVersions] = await Promise.all([
        projects.toArray(),
        versions.toArray(),
      ])
      for (const project of writingProjects) {
        if (project.weekId !== 1 || project.status !== 'final' || typeof project.id !== 'string') continue
        const projectVersions = writingVersions.filter((version) => version.projectId === project.id)
        if (projectVersions.some((version) => version.kind === 'initial')) continue
        const final = projectVersions
          .filter((version) => version.kind === 'final')
          .sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)))
          .at(0)
        if (
          !final ||
          typeof final.body !== 'string' ||
          typeof final.wordCount !== 'number' ||
          typeof final.createdAt !== 'string'
        ) continue
        const finalTime = Date.parse(final.createdAt)
        await versions.add({
          ...final,
          id: createId('writing-version'),
          kind: 'initial',
          note: '冻结前自动保留的诊断原稿',
          createdAt: Number.isFinite(finalTime)
            ? new Date(finalTime - 1).toISOString()
            : final.createdAt,
        })
      }
    })
    this.version(11).stores({ materialStudies: 'id, lessonId, updatedAt' })
    this.version(12).stores({ lessonStudies: 'id, unitId, weekId, updatedAt, &[unitId+revision]' })
    this.version(13).stores({
      seances: 'id, lessonId, startedAt, updatedAt, completedAt',
      carryItems: 'id, dueOn, sourceSeanceId, archivedAt',
      seanceAudio: 'id, seanceId, createdAt',
    })
  }
}

export const db = new ParcoursDatabase()
