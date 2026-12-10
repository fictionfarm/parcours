import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { stat } from 'node:fs/promises'
import { extractCahiersArticleLayout, renderCahiersPage } from './cahiers-pdf-core.mjs'

vi.mock('node:fs/promises', async (original) => {
  const actual = await original()
  const stat = vi.fn()
  return { ...actual, stat, default: { ...actual, stat } }
})
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ getDocument: vi.fn() }))
vi.mock('@napi-rs/canvas', () => ({ createCanvas: () => ({ toBuffer: () => Buffer.from('rendered') }) }))
beforeEach(() => { vi.useFakeTimers(); vi.mocked(stat).mockResolvedValue({ mtimeMs: 1 }) })
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })
const never = () => new Promise(() => {})
const article = { title: 'Titre inventé', author: '', pages: [1] }
function healthyDocument() {
  const page = {
    view: [0, 0, 561, 760], cleanup: vi.fn(),
    getTextContent: vi.fn().mockResolvedValue({ items: [{ str: 'Nous lisons ce texte ensemble.', width: 180, height: 10, transform: [10, 0, 0, 10, 31, 600] }] }),
    getViewport: () => ({ width: 100, height: 200 }),
    render: vi.fn().mockReturnValue({ promise: Promise.resolve() }),
  }
  const pdf = { numPages: 1, getPage: vi.fn().mockResolvedValue(page) }
  return { page, pdf, task: { promise: Promise.resolve(pdf), destroy: vi.fn().mockResolvedValue(undefined) } }
}

it('bounds a never-settling PDF load, destroys it without waiting, and reloads successfully', async () => {
  const stalled = { promise: never(), destroy: vi.fn().mockReturnValue(never()) }
  const healthy = healthyDocument()
  vi.mocked(getDocument).mockReturnValueOnce(stalled).mockReturnValueOnce(healthy.task)
  const pending = extractCahiersArticleLayout('/fixture/load-timeout.pdf', article)
  const rejection = expect(pending).rejects.toThrow('PDF 打开超时')
  await vi.advanceTimersByTimeAsync(10_001)
  await rejection
  expect(stalled.destroy).toHaveBeenCalledOnce()
  const recovered = await extractCahiersArticleLayout('/fixture/load-timeout.pdf', article)
  expect(recovered.spreads[0].text).toBe('Nous lisons ce texte ensemble.')
  expect(getDocument).toHaveBeenCalledTimes(2)
})

it.each(['getPage', 'getTextContent'])('evicts stalled %s reads shared by multiple readers and retries with a new document', async (method) => {
  const stalled = healthyDocument(), healthy = healthyDocument()
  if (method === 'getPage') stalled.pdf.getPage.mockReturnValue(never())
  else stalled.page.getTextContent.mockReturnValue(never())
  vi.mocked(getDocument).mockReturnValueOnce(stalled.task).mockReturnValueOnce(healthy.task)
  const path = `/fixture/${method}-timeout.pdf`
  const first = extractCahiersArticleLayout(path, article)
  const second = extractCahiersArticleLayout(path, article)
  const rejected = [expect(first).rejects.toThrow('页面文字读取超时'), expect(second).rejects.toThrow('页面文字读取超时')]
  await vi.advanceTimersByTimeAsync(10_001)
  await Promise.all(rejected)
  expect(stalled.task.destroy).toHaveBeenCalledOnce()
  expect(stalled.pdf.getPage).toHaveBeenCalledOnce()
  expect((await extractCahiersArticleLayout(path, article)).spreads[0].text).toContain('Nous lisons')
  expect(getDocument).toHaveBeenCalledTimes(2)
})

it('removes a rejected page promise instead of returning the same failure forever', async () => {
  const failed = healthyDocument(), healthy = healthyDocument()
  failed.page.getTextContent.mockRejectedValue(new Error('source temporarily unavailable'))
  vi.mocked(getDocument).mockReturnValueOnce(failed.task).mockReturnValueOnce(healthy.task)
  await expect(extractCahiersArticleLayout('/fixture/rejected.pdf', article)).rejects.toThrow('temporarily unavailable')
  expect(failed.task.destroy).toHaveBeenCalledOnce()
  expect((await extractCahiersArticleLayout('/fixture/rejected.pdf', article)).spreads[0].text).toContain('Nous lisons')
})

it('bounds a never-settling render and releases its document before retrying', async () => {
  const stalled = healthyDocument(), healthy = healthyDocument()
  stalled.page.render.mockReturnValue({ promise: never() })
  vi.mocked(getDocument).mockReturnValueOnce(stalled.task).mockReturnValueOnce(healthy.task)
  const rejected = expect(renderCahiersPage('/fixture/render-timeout.pdf', 1)).rejects.toThrow('页面绘制超时')
  await vi.advanceTimersByTimeAsync(10_001)
  await rejected
  expect(stalled.task.destroy).toHaveBeenCalledOnce()
  expect(await renderCahiersPage('/fixture/render-timeout.pdf', 1)).toEqual(Buffer.from('rendered'))
})

it('discards an existing document when the file-state read stalls and can reopen after recovery', async () => {
  const previous = healthyDocument(), healthy = healthyDocument()
  vi.mocked(getDocument).mockReturnValueOnce(previous.task).mockReturnValueOnce(healthy.task)
  await extractCahiersArticleLayout('/fixture/stat-timeout.pdf', article)
  vi.mocked(stat).mockReturnValueOnce(never())
  const rejected = expect(extractCahiersArticleLayout('/fixture/stat-timeout.pdf', article)).rejects.toThrow('文件状态读取超时')
  await vi.advanceTimersByTimeAsync(10_001)
  await rejected
  expect(previous.task.destroy).toHaveBeenCalledOnce()
  expect((await extractCahiersArticleLayout('/fixture/stat-timeout.pdf', article)).spreads[0].text).toContain('Nous lisons')
  expect(getDocument).toHaveBeenCalledTimes(2)
})
