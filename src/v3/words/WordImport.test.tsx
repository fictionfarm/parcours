import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { validateWordInput, validateWordRecord, type ImportProgress, type ImportReport } from '@/learn/words.mjs'
import { frhelperApi, wordsApi } from '../api'
import { WordsPage } from '../pages/Words'
import examples from '../../../tests/fixtures/frhelper-review2.json'
import type { ImportOptions } from './importStream'
const OriginalResizeObserver = globalThis.ResizeObserver
const at = '2026-10-23T00:00:00Z'
beforeEach(() => {
  globalThis.ResizeObserver = class { constructor(private callback: ResizeObserverCallback) {} observe() { this.callback([{ contentRect: { height: 640 } } as ResizeObserverEntry], this) } unobserve() {} disconnect() {} }
  vi.spyOn(wordsApi, 'list').mockResolvedValue([])
  vi.spyOn(frhelperApi, 'status').mockResolvedValue({ available: false })
})
afterEach(() => { globalThis.ResizeObserver = OriginalResizeObserver; cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const report: ImportReport = { added: 40, merged: 0, skipped: 0, fallback: 0, totalBatches: 2, completedBatches: [1], failedBatches: [] }
const progress: ImportProgress = { batch: 2, totalBatches: 2, phase: 'organizing', report }
async function prepare() {
  const user = userEvent.setup()
  render(<MemoryRouter><WordsPage /></MemoryRouter>)
  await user.click(screen.getByRole('button', { name: '导入词汇' }))
  const file = new File(['test'], 'test.csv', { type: 'text/csv' })
  Object.defineProperty(file, 'text', { value: () => Promise.resolve('test csv') })
  fireEvent.change(screen.getByLabelText('生词本 CSV'), { target: { files: [file] } })
  return user
}

describe('import progress, cancellation and retries', () => {
  it('starts only on the import click, displays the batch, cancels and resumes only unfinished batches', async () => {
    let options!: ImportOptions
    const imported = vi.spyOn(wordsApi, 'importFrhelper').mockImplementation((_csv, next = {}) => {
      options = next
      return new Promise((_resolve, reject) => next.signal?.addEventListener('abort', () => reject(new DOMException('已取消', 'AbortError')), { once: true }))
    })
    const user = await prepare()
    expect(imported).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '导入' }))
    act(() => options.onProgress?.(progress))
    expect(screen.getByRole('status', { name: '导入进度' })).toHaveTextContent('第 2 批 / 共 2 批')
    await user.click(screen.getByRole('button', { name: '关闭导入' }))
    expect(options.signal?.aborted).toBe(false)
    await user.click(screen.getByRole('button', { name: /导入词汇/ }))
    expect(screen.getByText('已选：test.csv')).toBeVisible()
    expect(screen.getByRole('status', { name: '导入进度' })).toHaveTextContent('第 2 批 / 共 2 批')
    await user.click(screen.getByRole('button', { name: '取消导入' }))
    expect(options.signal?.aborted).toBe(true)
    expect(await screen.findByRole('button', { name: '继续未完成的批次' })).toBeEnabled()
    expect(screen.getByRole('status', { name: '导入进度' })).toHaveTextContent('已取消')
    expect(screen.getByRole('status', { name: '导入进度' })).toHaveTextContent('新增 40 个')
    imported.mockResolvedValueOnce({ ...report, added: 1, completedBatches: [2] })
    await user.click(screen.getByRole('button', { name: '继续未完成的批次' }))
    expect(imported).toHaveBeenLastCalledWith('test csv', expect.objectContaining({ batches: [2] }))
    expect(screen.queryByRole('button', { name: '取消导入' })).not.toBeInTheDocument()
  })
  it('reports fallback failures and retries just those batches', async () => {
    const failed = { ...report, added: 80, fallback: 40, completedBatches: [1, 2], failedBatches: [{ batch: 1, count: 40, reason: '暂时连不上 DeepSeek。' }] }
    const imported = vi.spyOn(wordsApi, 'importFrhelper').mockResolvedValueOnce(failed).mockResolvedValueOnce({ ...report, added: 0, merged: 40, completedBatches: [1] })
    const user = await prepare()
    await user.click(screen.getByRole('button', { name: '导入' }))
    expect(await screen.findByText('第 1 批：暂时连不上 DeepSeek。')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '重试失败的批次' }))
    expect(imported).toHaveBeenLastCalledWith('test csv', expect.objectContaining({ batches: [1] }))
    expect(screen.queryByRole('button', { name: '重试失败的批次' })).not.toBeInTheDocument()
  })
  it('aborts the active request when leaving the page', async () => {
    let signal: AbortSignal | undefined
    vi.spyOn(wordsApi, 'importFrhelper').mockImplementation((_csv, options) => {
      signal = options?.signal
      return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('已取消', 'AbortError')), { once: true }))
    })
    const user = await prepare()
    await user.click(screen.getByRole('button', { name: '导入' }))
    cleanup()
    expect(signal?.aborted).toBe(true)
  })
  it('shows an invalid-file error without offering a meaningless batch retry', async () => {
    vi.spyOn(wordsApi, 'importFrhelper').mockRejectedValue(new Error('CSV 需要包含单词、星标、音标、释义四列。'))
    const user = await prepare()
    await user.click(screen.getByRole('button', { name: '导入' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('四列')
    expect(screen.queryByRole('button', { name: '继续未完成的批次' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入' })).toBeEnabled()
  })
  it('rejects a non-CSV file from the shared Mac open panel before reading or sending it', async () => {
    const imported = vi.spyOn(wordsApi, 'importFrhelper')
    const user = userEvent.setup()
    render(<MemoryRouter><WordsPage /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: '导入词汇' }))
    const book = new File(['%PDF-1.7'], 'livre.pdf', { type: 'application/pdf' })
    const read = vi.fn(() => Promise.resolve('%PDF-1.7'))
    Object.defineProperty(book, 'text', { value: read })
    fireEvent.change(screen.getByLabelText('生词本 CSV'), { target: { files: [book] } })
    await user.click(screen.getByRole('button', { name: '导入' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('只支持 CSV 文件（生词本导出的 .csv）。')
    expect(read).not.toHaveBeenCalled()
    expect(imported).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '继续未完成的批次' })).not.toBeInTheDocument()
  })
  it('shows independent meanings, the alternative verb link, Chinese-to-French order and pending meanings', async () => {
    const entries = examples.map(({ row, result }, index) => validateWordRecord({ ...validateWordInput({ ...result, forms: [{ form: row.word, context: '', source: 'frhelper', at }] }),
      id: `w-${index}`, createdAt: at, updatedAt: at }))
    entries[2].meaningZh = ''
    vi.mocked(wordsApi.list).mockResolvedValue(entries)
    const user = userEvent.setup()
    render(<MemoryRouter><WordsPage /></MemoryRouter>)
    const cours = await screen.findByRole('button', { name: /cours.*课程/u })
    expect(cours).toBeVisible()
    expect(screen.getByText(/意思待补/u)).toBeVisible()
    const chinese = screen.getByText('études de licence').closest('button')!
    expect(chinese).toHaveTextContent('本科 → études de licence')
    expect(screen.getByText('études de licence')).toHaveAttribute('lang', 'fr')
    await user.click(cours)
    expect(screen.getByText(/也可能是/)).toHaveTextContent('也可能是 courir 的变位')
    expect(screen.getByRole('link', { name: 'courir' })).toHaveAttribute('href', '/verbs/courir?from=words')
    await user.click(screen.getByText('编辑词条'))
    expect(within(screen.getByRole('region', { name: '词条详情' })).getByRole('textbox', { name: '中文意思' })).toHaveValue('课程；水流')
  })
})
