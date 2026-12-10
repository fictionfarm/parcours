import { afterEach, expect, it } from 'vitest'
import { db } from '@/db/db'
import { restoreReadingScreen } from '@/legacy/readingBookmark'
import { createPlan } from '@/db/seed'
import { exportBackup, importBackup } from '@/db/backup'

afterEach(async () => { await db.delete(); await db.open() })

it('restores the saved page and completed article markers from the old archive', async () => {
  await createPlan('2026-09-05')
  const preference = (await db.preferences.get('primary'))!
  await db.preferences.put({ ...preference, id: 'primary', updatedAt: new Date().toISOString(), cahiersCurrentArticleId: 'authored-article', cahiersCurrentSpread: 1, cahiersCompletedArticleIds: ['previous'] })
  const backup = await exportBackup()
  await importBackup(backup)
  db.close(); await db.open()
  const saved = await db.preferences.get('primary')
  expect(restoreReadingScreen('authored-article', saved)).toBe(1)
  expect(restoreReadingScreen('different-article', saved)).toBe(0)
  expect(saved).toMatchObject({ cahiersCurrentArticleId: 'authored-article', cahiersCurrentSpread: 1, cahiersCompletedArticleIds: ['previous'] })
})
