import type { Page } from '@playwright/test'
import type { LearnRecords } from '../../../src/v3/learn/types'
import type { CoreTask } from '../../../src/learn/coreSession.mjs'
import type { MainlineLevel } from '../../../src/learn/mainline.mjs'
import { fixtureBook } from '../../../src/learn/mainlineFixture'
import { unitProgress } from '../../../src/learn/mainline.mjs'
import { dayOf, makeSession } from '../../../src/learn/coreSession.mjs'
import { GRAMMAR_BANK } from '../../../src/learn/unitExercises.mjs'

/** Authored manifest and an already-selected core; these page regressions do not test selection writes.
 * The phase4-mainline spec separately exercises the real store, playback and persistence end to end.
 */
export async function mockMainline(page: Page, state: object, options: { level?: MainlineLevel; input?: Partial<CoreTask>; output?: 'writing' | 'speaking' } = {}) {
  const records = state as LearnRecords
  for (const field of ['attempts', 'flags', 'fluency', 'reading', 'listening', 'writing', 'speaking', 'textbook', 'mainline'] as const) records[field] ??= []
  const level = options.level ?? 'B1', book = fixtureBook(`latelier-${level.toLowerCase()}`, ['0'])
  const at = new Date().toISOString()
  records.textbook = book.pages.map((p) => ({ type: 'page-view', sourceRef: p.sourceRef, at, sessionId: 'fixture-input' }))
  records.mainline!.push({ type: 'listened', sourceRef: { ...book.sourceRef, media: 'audio-0' }, played: 8, duration: 10, at, sessionId: 'fixture-audio' })
  const current = unitProgress(book, book.units[0], [book], records)
  const selection = makeSession({ current, records, today: dayOf(at), at, candidates: {
    itemIds: GRAMMAR_BANK.filter((item) => item.level === 'A2').slice(0, 10).map((item) => item.id),
    writing: { itemId: 'w-01', title: 'Faut-il apprendre à se passer de son téléphone ?', words: level === 'B2' ? 250 : 160 },
    speaking: { itemId: 's-01', title: 'Téléphones interdits en salle', speakingSeconds: 180 },
    input: options.input ?? { kind: 'unavailable', reason: '自编测试未配置扩展材料。' }, tenses: ['présent'],
  } })!
  if (options.output === 'speaking') selection.tasks[2] = { ...selection.tasks[2], kind: 'speaking', itemId: 's-01', title: 'Téléphones interdits en salle', speakingSeconds: 180 }
  records.mainline!.push(selection)
  await page.route('**/api/books/exercises?*', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/acfle/exercises?*', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/learn/mainline/catalogue', (route) => route.fulfill({ json: [book] }))
  await page.route('**/api/learn/mainline/sync', (route) => route.fulfill({ json: {} }))
  return selection
}
