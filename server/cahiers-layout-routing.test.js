import { afterEach, expect, it, vi } from 'vitest'
import { requestCahiersPdf } from './cahiers-pdf-process.mjs'
import { extractCahiersArticleLayout, readCahiersPdfIdentity, renderCahiersPage } from './cahiers-layout.mjs'

vi.mock('./cahiers-pdf-process.mjs', () => ({ requestCahiersPdf: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it.each(['NODE_ENV', 'PARCOURS_MAC_APP'])('isolates all background PDF reads when %s selects the native runtime', async (environment) => {
  vi.stubEnv(environment, environment === 'NODE_ENV' ? 'production' : '1')
  const path = '/fixture/authored.pdf', article = { pages: [1], title: 'Invented', author: '', spreads: [{ text: 'Must not be sent as an instruction' }] }
  vi.mocked(requestCahiersPdf).mockResolvedValueOnce({ sha256: 'fixture' }).mockResolvedValueOnce({ spreads: [] }).mockResolvedValueOnce(Buffer.from('image'))
  expect(await readCahiersPdfIdentity(path)).toEqual({ sha256: 'fixture' })
  expect(await extractCahiersArticleLayout(path, article)).toEqual({ spreads: [] })
  expect(await renderCahiersPage(path, 1, 320)).toEqual(Buffer.from('image'))
  expect(requestCahiersPdf.mock.calls).toEqual([
    ['identity', { path }],
    ['extract', { path, article: { pages: [1], title: 'Invented', author: '', section: undefined } }],
    ['render', { path, pageNumber: 1, targetWidth: 320 }],
  ])
})
