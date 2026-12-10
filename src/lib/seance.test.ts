import { describe, expect, it } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { exportBackup, importBackup } from '@/db/backup'
import { createPlan } from '@/db/seed'
import { PATH_LESSONS, lessonById } from '@/data/parcoursPath'
import {
  advance, buildTake, buildVariations, checkVariation, confirmedText, keepSentence, purgeExpiredAudio, recordRecall,
  spokenSimilarity, startSeance, stepsFor, storeAudio, takeIsConfirmed,
} from '@/lib/seance'

async function withDatabase(run: (database: ParcoursDatabase) => Promise<void>) {
  const database = new ParcoursDatabase(`parcours-seance-test-${crypto.randomUUID()}`)
  try {
    await database.open()
    await run(database)
  } finally {
    database.close()
    await database.delete()
  }
}

describe('path data', () => {
  it('has unique lessons with original inputs for stage I and Édito inputs for stage II', () => {
    expect(new Set(PATH_LESSONS.map((lesson) => lesson.id)).size).toBe(PATH_LESSONS.length)
    expect(PATH_LESSONS.filter((lesson) => lesson.stage === 1)).toHaveLength(15)
    expect(PATH_LESSONS.filter((lesson) => lesson.stage === 2)).toHaveLength(60)
    expect(PATH_LESSONS.filter((lesson) => lesson.stage === 1).every((lesson) => lesson.input.kind === 'text' && lesson.chunks.length === 3)).toBe(true)
    expect(PATH_LESSONS.every((lesson) => lesson.prompt.fr.length > 20 && lesson.followUps.length >= 2)).toBe(true)
  })
})

describe('séance flow', () => {
  it('starts at the first lesson, resumes an open séance and moves to the next lesson after completion', async () => {
    await withDatabase(async (database) => {
      const first = await startSeance('full', new Date('2026-10-16T08:00:00Z'), database)
      expect(first.lessonId).toBe('p1-01')
      expect(first.step).toBe('input')
      expect(stepsFor(first)).not.toContain('recall')
      expect((await startSeance('short', new Date(), database)).id).toBe(first.id)

      let record = (await database.seances.get(first.id))!
      while (!record.completedAt) {
        await advance(record, {}, database)
        record = (await database.seances.get(first.id))!
      }
      expect((await startSeance('short', new Date(), database)).lessonId).toBe('p1-02')
    })
  })

  it('opens with recall of a sentence kept yesterday', async () => {
    await withDatabase(async (database) => {
      const first = await startSeance('full', new Date('2026-10-15T08:00:00Z'), database)
      await keepSentence(first, 'J’ai dû prévenir l’équipe.', '我不得不通知团队', undefined, database)
      await database.seances.update(first.id, { completedAt: '2026-10-15T09:00:00.000Z' })
      const kept = (await database.carryItems.toArray())[0]
      const next = await startSeance('full', new Date(`${kept.dueOn}T08:00:00`), database)
      expect(next.step).toBe('recall')
      expect(next.recall).toEqual([{ carryId: kept.id, text: 'J’ai dû prévenir l’équipe.', cueZh: '我不得不通知团队' }])
    })
  })
})

describe('recall across days', () => {
  it('archives a sentence only after passes on two different days, and resets on a miss', async () => {
    await withDatabase(async (database) => {
      const record = await startSeance('full', new Date(), database)
      const item = await keepSentence(record, 'on a pu filmer la scène', '我们还是拍成了那场戏', undefined, database)
      expect(await recordRecall(item.id, 'On a pu filmer la scène avant la pluie.', '2026-10-16', database)).toBe('pass')
      expect(await recordRecall(item.id, 'on a pu filmer la scène', '2026-10-16', database)).toBe('pass')
      expect((await database.carryItems.get(item.id))?.passes).toBe(1)
      expect(await recordRecall(item.id, 'on a filmé', '2026-10-18', database)).toBe('miss')
      expect((await database.carryItems.get(item.id))).toMatchObject({ passes: 0, dueOn: '2026-10-19' })
      await recordRecall(item.id, 'on a pu filmer la scène', '2026-10-19', database)
      await recordRecall(item.id, 'on a pu filmer la scène', '2026-10-21', database)
      expect((await database.carryItems.get(item.id))?.archivedAt).toBeTruthy()
    })
  })

  it('compares spoken forms, so inaudible spelling differences still pass', () => {
    expect(spokenSimilarity('elle est sortie de chez elle', 'Elle est sorti de chez elle.')).toBe(1)
    expect(spokenSimilarity('il peut s’adapter', 'il peut s’adapte')).toBeLessThan(1)
  })
})

describe('takes, confirmation and variations', () => {
  it('flags normalised forms and uses the learner’s choice as the confirmed text', () => {
    const take = buildTake({
      role: 'answer', question: 'Q', durationMs: 5000, voicedMs: 4000, pauseCount: 1, pauseRatio: 0.2,
      segments: [{ text: 'Les machines ne peuvent pas remplacer un réalisateur.', t0Ms: 0, t1Ms: 4000 }],
    })
    expect(take.suspects).toMatchObject([{ heard: 'remplacer', alternative: 'remplace' }])
    expect(takeIsConfirmed(take)).toBe(false)
    take.suspects[0].choice = 'alternative'
    expect(confirmedText(take, 0)).toBe('Les machines ne peuvent pas remplace un réalisateur.')
    take.segments[0].confirmed = confirmedText(take, 0)
    expect(takeIsConfirmed(take)).toBe(true)
  })

  it('draws variation items from confirmed errors, capped by mode', async () => {
    await withDatabase(async (database) => {
      const record = await startSeance('short', new Date(), database)
      const lesson = lessonById(record.lessonId)!
      record.corrections = [{ id: 'c1', takeId: 't', segmentIndex: 0, original: 'remplace', revised: 'remplacer', kind: 'error', ruleId: 'inf-after-verb', source: 'rule' }]
      const items = buildVariations(record, lesson)
      expect(items).toHaveLength(2)
      expect(items.every((item) => item.ruleId === 'inf-after-verb')).toBe(true)
      // The lesson's own situation comes first, with a sentence-specific explanation.
      expect(items[0].answer).toBe('appeler')
      expect(items[0].why).toContain('devoir')
      expect(checkVariation(items[0], ' Appeler ')).toBe(true)
      expect(items[1].answer).toBe('remplacer')
      expect(checkVariation({ ...items[0], answer: 'qu’', accept: ['qu\''] }, "qu'")).toBe(true)
    })
  })
})

describe('recordings stay local', () => {
  it('purges recordings after 30 days unless marked to keep, and survives an archive restore', async () => {
    await withDatabase(async (database) => {
      await createPlan('2026-09-01', database)
      const record = await startSeance('full', new Date(), database)
      const oldId = await storeAudio(record.id, new Blob(['a']), database)
      const keptId = await storeAudio(record.id, new Blob(['b']), database)
      const freshId = await storeAudio(record.id, new Blob(['c']), database)
      await database.seanceAudio.update(oldId, { createdAt: '2026-08-01T00:00:00.000Z' })
      await database.seanceAudio.update(keptId, { createdAt: '2026-08-01T00:00:00.000Z', keep: true })
      expect(await purgeExpiredAudio(new Date('2026-10-15T00:00:00Z'), database)).toBe(1)
      expect((await database.seanceAudio.toCollection().primaryKeys()).sort()).toEqual([freshId, keptId].sort())

      const backup = await exportBackup(database)
      expect(backup.data.seances).toHaveLength(1)
      expect(JSON.stringify(backup)).not.toContain('seanceAudio')
      await importBackup(backup, database)
      expect(await database.seances.count()).toBe(1)
      expect(await database.seanceAudio.count()).toBe(2)
    })
  })
})

describe('mishearing hints', async () => {
  const { mishearingHints } = await import('@/lib/seance')
  it('turns her transcript corrections into pronunciation clues', () => {
    expect(mishearingHints(
      'Parlez dans des parts importantes dans votre vue. Pourquoi vous êtes partagé',
      'Parlez d’un départ important dans votre vie. Pourquoi vous êtes partie',
    )).toEqual([
      { said: 'd’un départ important', heard: 'dans des parts importantes' },
      { said: 'vie', heard: 'vue' },
      { said: 'partie', heard: 'partagé' },
    ])
  })
  it('ignores punctuation-only and case-only differences', () => {
    expect(mishearingHints('Bonjour, je suis là.', 'bonjour je suis là')).toEqual([])
  })
})
