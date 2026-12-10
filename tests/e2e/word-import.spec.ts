import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { conservativeFrhelperEntry, validateWordRecord, type FrhelperRow, type WordRecord, type ImportReport } from '../../src/learn/words.mjs'

const examples = JSON.parse(readFileSync(new URL('../fixtures/frhelper-review2.json', import.meta.url), 'utf8')) as { row: FrhelperRow; result: object }[]
const at = '2026-10-23T00:00:00Z'
interface ImportHarness { requests: { csv: string; batches?: number[] }[]; send: (event: unknown) => void; finish: () => void }
declare global { interface Window { __wordImportTest: ImportHarness } }
const csv = (rows: FrhelperRow[]) => '#,单词,星标,音标,释义\n' + rows.map((row, index) => [String(index), row.word, row.starred ? '★' : '', row.ipa, row.definition]
  .map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\n')

async function setup(page: Page) {
  const state = { words: [] as WordRecord[] }
  // The browser exercises the real stream decoder; this controlled local stream
  // replaces the AI request, so no private data or credentials are accessed.
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window)
    const encoder = new TextEncoder()
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined
    window.__wordImportTest = { requests: [], send: (event) => stream?.enqueue(encoder.encode(JSON.stringify(event) + '\n')), finish: () => stream?.close() }
    window.fetch = (input, init) => {
      if (input === '/api/learn/words/import-frhelper') {
        if (typeof init?.body !== 'string') throw new Error('测试导入请求应为 JSON 文本。')
        window.__wordImportTest.requests.push(JSON.parse(init.body) as { csv: string; batches?: number[] })
        return Promise.resolve(new Response(new ReadableStream<Uint8Array>({ start(controller) {
          stream = controller
          init?.signal?.addEventListener('abort', () => controller.error(new DOMException('已取消', 'AbortError')), { once: true })
        } }), { headers: { 'Content-Type': 'application/x-ndjson' } }))
      }
      return fetch(input, init)
    }
  })
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/learn/words') return route.fulfill({ json: state.words })
    if (path === '/api/external/frhelper/status') return route.fulfill({ json: { available: false } })
    if (path === '/api/learn/records') return route.fulfill({ json: { directory: '/tmp/import-mock', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] } })
    return route.fulfill({ status: 503, json: { error: '测试未配置此接口。' } })
  })
  return state
}
async function upload(page: Page, text: string) {
  await page.goto('/#/words')
  await page.getByRole('button', { name: '导入词汇', exact: true }).click()
  await page.getByLabel('生词本 CSV').setInputFiles({ name: 'invented.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
  expect(await page.evaluate(() => window.__wordImportTest.requests)).toHaveLength(0)
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__wordImportTest.requests.length)).toBe(1)
}
async function complete(page: Page, report: ImportReport, batch: number) {
  await page.evaluate(({ report, batch }) => {
    window.__wordImportTest.send({ type: 'progress', progress: { batch, totalBatches: report.totalBatches, phase: 'saved', report } })
    window.__wordImportTest.send({ type: 'result', result: report })
    window.__wordImportTest.finish()
  }, { report, batch })
}

test('review 2: independent words, Chinese lemma, fallback and failed-batch retry', async ({ page }) => {
  const state = await setup(page)
  await upload(page, csv(examples.map((entry) => entry.row)))
  const words = examples.map(({ row, result }, index) => validateWordRecord({ ...conservativeFrhelperEntry(row, at), ...result,
    id: `review-${index}`, createdAt: at, updatedAt: at }))
  state.words = words.map((word, index) => index === 2 ? { ...word, meaningZh: '' } : word)
  await complete(page, { added: 5, merged: 0, skipped: 0, fallback: 1, totalBatches: 1, completedBatches: [1], failedBatches: [{ batch: 1, count: 1, reason: '一条整理结果不合格。' }] }, 1)
  await expect(page.locator('.topbar .v8-me-kept')).toHaveText('5 个词条')
  for (const [term, meaning] of [['cours', '课程；水流'], ['étudié', '深思熟虑的；刻意的'], ['bondissant', '意思待补'], ['tandis que', '当……时；然而'], ['本科', '本科 → études de licence']]) {
    await page.getByRole('searchbox', { name: '搜索词汇' }).fill(term)
    await expect(page.locator('.word5-row')).toContainText(meaning)
  }
  await page.getByRole('searchbox', { name: '搜索词汇' }).fill('cours')
  await page.locator('.word5-row').click()
  const detail = page.getByRole('region', { name: '词条详情' })
  await expect(detail.getByText(/也可能是/)).toContainText('也可能是 courir 的变位')
  // A verb table opened from 词汇 stays under 我的 and leads back to 词汇 (?from=words).
  await expect(detail.getByRole('link', { name: 'courir', exact: true })).toHaveAttribute('href', '#/verbs/courir?from=words')
  await page.getByRole('button', { name: '导入词汇', exact: true }).click()
  await page.getByRole('button', { name: '重试失败的批次' }).click()
  await expect.poll(() => page.evaluate(() => window.__wordImportTest.requests.length)).toBe(2)
  expect(await page.evaluate(() => window.__wordImportTest.requests[1].batches)).toEqual([1])
  state.words = words
  await complete(page, { added: 0, merged: 5, skipped: 0, fallback: 0, totalBatches: 1, completedBatches: [1], failedBatches: [] }, 1)
  await expect(page.locator('.topbar .v8-me-kept')).toHaveText('5 个词条')
  await page.getByRole('searchbox', { name: '搜索词汇' }).fill('bondissant')
  await expect(page.locator('.word5-row')).toContainText('跳跃的；充满活力的')
  await expect(page.getByRole('button', { name: '重试失败的批次' })).toHaveCount(0)
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  const result = await new AxeBuilder({ page }).analyze()
  expect(result.violations.filter((issue) => ['serious', 'critical'].includes(issue.impact ?? ''))).toEqual([])
})

test('review 2: batch progress, cancel and continue without duplicating saved rows', async ({ page }) => {
  const state = await setup(page)
  const rows = Array.from({ length: 41 }, (_, index) => ({ word: `mot-${index}`, definition: 'n. m. 测试词', ipa: '', starred: false }))
  const words = rows.map((row, index) => validateWordRecord({ ...conservativeFrhelperEntry(row, at), meaningZh: '测试词', id: `word-${index}`, createdAt: at, updatedAt: at }))
  await upload(page, csv(rows))
  state.words = words.slice(0, 40)
  await page.evaluate(() => {
    const report = { added: 40, merged: 0, skipped: 0, fallback: 0, totalBatches: 2, completedBatches: [1], failedBatches: [] }
    window.__wordImportTest.send({ type: 'progress', progress: { batch: 1, totalBatches: 2, phase: 'saved', report } })
    window.__wordImportTest.send({ type: 'progress', progress: { batch: 2, totalBatches: 2, phase: 'organizing', report } })
  })
  await expect(page.getByRole('status', { name: '导入进度' })).toContainText('第 2 批 / 共 2 批')
  await expect(page.locator('.topbar .v8-me-kept')).toHaveText('40 个词条')
  // The index no longer pages: every saved row of the finished first batch is listed at once.
  await expect(page.getByRole('list', { name: '词条列表' }).getByRole('listitem')).toHaveCount(40)
  await page.getByRole('button', { name: '取消导入' }).click()
  await expect(page.getByRole('status', { name: '导入进度' })).toContainText('已取消')
  await page.getByRole('button', { name: '继续未完成的批次' }).click()
  await expect.poll(() => page.evaluate(() => window.__wordImportTest.requests.length)).toBe(2)
  expect(await page.evaluate(() => window.__wordImportTest.requests[1].batches)).toEqual([2])
  state.words = words
  await complete(page, { added: 1, merged: 0, skipped: 0, fallback: 0, totalBatches: 2, completedBatches: [2], failedBatches: [] }, 2)
  await expect(page.locator('.topbar .v8-me-kept')).toHaveText('41 个词条')
  // One scrolling column holds every entry; no saved row is listed twice.
  const titles = page.getByRole('list', { name: '词条列表' }).locator('.w7-lemma')
  await expect(titles).toHaveCount(41)
  expect(new Set((await titles.allTextContents()).map((title) => title.trim())).size).toBe(41)
  await expect(page.getByRole('button', { name: '继续未完成的批次' })).toHaveCount(0)
})
