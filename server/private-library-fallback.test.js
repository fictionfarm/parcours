import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { cahiersArticle } from './private-library.mjs'
import { extractCahiersArticleLayout } from './cahiers-layout.mjs'
import { withReadDeadline } from './readDeadline.mjs'

const fixture = vi.hoisted(() => ({ archive: '' }))
vi.mock('node:fs', async (original) => {
  const actual = await original()
  const isIndex = (path) => String(path).endsWith('/private-data/cahiers-articles.json')
  const overrides = {
    existsSync: (path) => isIndex(path) || actual.existsSync(path),
    statSync: (path, ...rest) => isIndex(path) ? { mtimeMs: 1 } : actual.statSync(path, ...rest),
    readFileSync: (path, ...rest) => isIndex(path) ? fixture.archive : actual.readFileSync(path, ...rest),
  }
  return { ...actual, ...overrides, default: { ...actual.default, ...overrides } }
})
vi.mock('./cahiers-layout.mjs', () => ({ extractCahiersArticleLayout: vi.fn(), renderCahiersPage: vi.fn() }))
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

it('keeps free reading available from the prebuilt index after a PDF timeout and retries PDF extraction later', async () => {
  vi.useFakeTimers()
  const fileName = 'Cahiers Synthetic.pdf'
  const documentId = `cahiers-${createHash('sha1').update(fileName).digest('hex').slice(0, 12)}`
  const article = { id: 'article-11111111111111', title: 'Titre inventé', author: 'Auteur fictif', pages: [1], spreads: [{ page: 1, text: 'Texte préconstruit de lecture libre.' }] }
  fixture.archive = JSON.stringify({ schemaVersion: 2, counts: { articles: 1 }, issues: [{ id: documentId, fileName, number: '1', title: 'Revue fictive', articles: [article] }] })
  vi.mocked(extractCahiersArticleLayout).mockReturnValueOnce(withReadDeadline(new Promise(() => {}), 10_000, 'PDF 打开超时'))
    .mockResolvedValue({ spreads: [{ page: 1, text: 'Texte extrait du PDF après récupération.', standfirst: 'Chapeau détecté.' }] })
  const pending = cahiersArticle(article.id)
  await vi.advanceTimersByTimeAsync(10_001)
  expect((await pending).article.spreads).toEqual(article.spreads)
  // After recovery the layout pass runs again: page furniture comes from the PDF,
  // while the body keeps the indexed reading order.
  expect((await cahiersArticle(article.id)).article.spreads[0]).toMatchObject({ text: 'Texte préconstruit de lecture libre.', standfirst: 'Chapeau détecté.' })
  expect(extractCahiersArticleLayout).toHaveBeenCalledTimes(2)
})
