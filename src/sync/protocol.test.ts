import { describe, expect, it } from 'vitest'
import {
  backupFingerprint,
  decideSyncDirection,
  hasLearnerData,
  mergeBackups,
  type SyncEnvelope,
} from '@/sync/protocol'
import type { BackupPayload } from '@/types/domain'

function emptyBackup(): BackupPayload {
  return {
    schemaVersion: 6,
    exportedAt: '2026-07-19T00:00:00.000Z',
    data: {
      settings: [], tasks: [], vocabulary: [], vocabularyReviews: [], grammar: [],
      writingProjects: [], writingVersions: [], errors: [], errorRetests: [], portfolioSlots: [],
      sessions: [], exerciseSets: [], exerciseAttempts: [], listeningAttempts: [],
      localTranscripts: [], aiAnalyses: [], preferences: [], evidenceEvents: [], skillStates: [],
      vocabularyRelations: [], verbs: [], verbAttempts: [], writingCorrections: [], listeningScaffolds: [],
      materialStudies: [],
      lessonStudies: [], seances: [], carryItems: [],
    },
  }
}

function server(payload: BackupPayload, revision = 1, modifiedAt = '2026-07-19T00:00:00.000Z'): SyncEnvelope {
  return { payload, revision, modifiedAt }
}

function planSettings(updatedAt = '2026-07-19T01:00:00.000Z') {
  return {
    id: 'primary' as const,
    startDate: '2026-07-19',
    weeklyMinutes: 600,
    currentLevel: 'diagnostic' as const,
    targetLevel: 'B2' as const,
    placementMode: 'diagnostic' as const,
    placementUpdatedAt: updatedAt,
    createdAt: '2026-07-19T01:00:00.000Z',
    updatedAt,
  }
}

describe('local sync decisions', () => {
  it('compares JSON content independently of native object-key ordering while preserving meaningful array order', () => {
    const first = emptyBackup()
    first.data.preferences = [{ key: 'first', id: 'pref-1', value: 'a', updatedAt: '2026-09-10T09:00:00Z' } as never]
    const reordered = JSON.parse(JSON.stringify(first)) as BackupPayload
    reordered.data.preferences[0] = Object.fromEntries(Object.entries(reordered.data.preferences[0]).reverse()) as never
    expect(backupFingerprint(first)).toBe(backupFingerprint(reordered))
    first.data.preferences.push({ id: 'pref-2', key: 'second', value: 'b', updatedAt: '2026-09-10T09:00:00Z' } as never)
    const differentOrder = structuredClone(first)
    differentOrder.data.preferences.reverse()
    expect(backupFingerprint(first)).not.toBe(backupFingerprint(differentOrder))
  })
  it('treats omitted optional fields like undefined fields in the serialized backup', () => {
    const first = emptyBackup()
    first.data.preferences = [{ id: 'pref-1', value: 'a', optional: undefined } as never]
    const serialized = JSON.parse(JSON.stringify(first)) as BackupPayload
    expect(backupFingerprint(first)).toBe(backupFingerprint(serialized))
  })
  it('does nothing when both snapshots match', () => {
    const local = emptyBackup()
    const remote = server(local)
    const fingerprint = backupFingerprint(local)
    expect(decideSyncDirection({
      localFingerprint: fingerprint,
      localModifiedAt: remote.modifiedAt,
      localHasData: false,
      server: remote,
      serverFingerprint: fingerprint,
      serverHasData: false,
    })).toBe('none')
  })

  it('pushes meaningful browser data over a fresh empty server', () => {
    const local = emptyBackup()
    local.data.settings.push(planSettings())
    const remote = server(emptyBackup())
    expect(hasLearnerData(local)).toBe(true)
    expect(decideSyncDirection({
      localFingerprint: backupFingerprint(local),
      localModifiedAt: '2026-07-19T01:00:00.000Z',
      localHasData: true,
      server: remote,
      serverFingerprint: backupFingerprint(remote.payload),
      serverHasData: false,
    })).toBe('push')
  })

  it('pulls a server change when the local snapshot has not changed', () => {
    const local = emptyBackup()
    const remote = server(emptyBackup(), 3, '2026-07-19T03:00:00.000Z')
    remote.payload.data.settings.push(planSettings('2026-07-19T03:00:00.000Z'))
    expect(decideSyncDirection({
      localFingerprint: backupFingerprint(local),
      localModifiedAt: '2026-07-19T01:00:00.000Z',
      localHasData: false,
      server: remote,
      serverFingerprint: backupFingerprint(remote.payload),
      serverHasData: true,
      lastRevision: 2,
      lastFingerprint: backupFingerprint(local),
    })).toBe('pull')
  })

  it('requires a record-level merge when both sides changed', () => {
    const remote = server(emptyBackup(), 4, '2026-07-19T03:00:00.000Z')
    expect(decideSyncDirection({
      localFingerprint: 'local-new',
      localModifiedAt: '2026-07-19T04:00:00.000Z',
      localHasData: true,
      server: remote,
      serverFingerprint: 'server-new',
      serverHasData: true,
      lastRevision: 3,
      lastFingerprint: 'shared-old',
    })).toBe('merge')
  })

  it('preserves independent records created concurrently', () => {
    const base = emptyBackup()
    const local = structuredClone(base)
    const remote = structuredClone(base)
    local.data.vocabulary.push({
      id: 'v-local', term: 'local', meaning: '本地', partOfSpeech: 'adjectif', genderOrConjugation: '不适用',
      fixedPreposition: '不适用', collocations: ['usage local', 'réseau local'], wordFamily: 'localité',
      antonymOrConfusable: 'global', personalExample: 'Le fichier reste local.', register: 'neutral',
      topic: 'tech', level: 'A2', source: '', isWritingChunk: false, epoch: 1, epochStartedAt: '2026-07-19',
      checkpointIndex: 0, nextReviewDate: '2026-07-20', status: 'learning',
      createdAt: '2026-07-19T01:00:00.000Z', updatedAt: '2026-07-19T01:00:00.000Z',
    })
    remote.data.vocabulary.push({ ...local.data.vocabulary[0], id: 'v-remote', term: 'distant', meaning: '远程' })
    const result = mergeBackups(base, local, remote)
    expect(result.conflicts).toEqual([])
    expect(result.payload.data.vocabulary.map(({ id }) => id)).toEqual(['v-local', 'v-remote'])
  })

  it('uses the changed side when the other still matches the common base', () => {
    const base = emptyBackup()
    base.data.settings.push({ ...planSettings('2026-07-19T00:00:00.000Z'), createdAt: '2026-07-19T00:00:00.000Z' })
    const local = structuredClone(base)
    const remote = structuredClone(base)
    remote.data.settings[0].weeklyMinutes = 720
    remote.data.settings[0].updatedAt = '2026-07-19T02:00:00.000Z'
    const result = mergeBackups(base, local, remote)
    expect(result.conflicts).toEqual([])
    expect(result.payload.data.settings[0]?.weeklyMinutes).toBe(720)
  })

  it('refuses divergent edits to the same record instead of silently overwriting', () => {
    const base = emptyBackup()
    base.data.settings.push({ ...planSettings('2026-07-19T00:00:00.000Z'), createdAt: '2026-07-19T00:00:00.000Z' })
    const local = structuredClone(base)
    const remote = structuredClone(base)
    local.data.settings[0].weeklyMinutes = 660
    remote.data.settings[0].weeklyMinutes = 720
    const result = mergeBackups(base, local, remote)
    expect(result.conflicts).toEqual([{ collection: 'settings', id: 'primary' }])
  })
})
