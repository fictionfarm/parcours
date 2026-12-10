import type { ImportProgress, ImportReport } from '@/learn/words.mjs'

export interface ImportOptions { signal?: AbortSignal; batches?: number[]; onProgress?: (progress: ImportProgress) => void }
type ImportEvent = { type: 'progress'; progress: ImportProgress } | { type: 'result'; result: ImportReport } | { type: 'error'; error: string }

export async function importFrhelper(csv: string, { signal, batches, onProgress }: ImportOptions = {}): Promise<ImportReport> {
  let response: Response
  try {
    response = await fetch('/api/learn/words/import-frhelper', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: JSON.stringify({ csv, batches }),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('本机导入服务没有响应，请重试。', { cause: error })
  }
  signal?.throwIfAborted()
  if (!response.ok) {
    const error = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(error.error ?? '导入没有完成，请重试。')
  }
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const result = await response.json() as ImportReport
    signal?.throwIfAborted()
    window.dispatchEvent(new Event('parcours:words-changed'))
    return result
  }
  if (!response.body) throw new Error('没有收到导入进度，请重试。')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = '', result: ImportReport | undefined
  const accept = (line: string) => {
    if (!line.trim()) return
    const event = JSON.parse(line) as ImportEvent
    if (event.type === 'error') throw new Error(event.error)
    if (event.type === 'progress') {
      onProgress?.(event.progress)
      if (event.progress.phase === 'saved') window.dispatchEvent(new Event('parcours:words-changed'))
    } else if (event.type === 'result') result = event.result
  }
  try {
    while (true) {
      signal?.throwIfAborted()
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done })
      const lines = buffer.split('\n'); buffer = lines.pop() ?? ''
      lines.forEach(accept)
      if (chunk.done) { accept(buffer); break }
    }
    signal?.throwIfAborted()
    if (!result) throw new Error('导入连接中断，已保存的批次会保留，请重试未完成的批次。')
    window.dispatchEvent(new Event('parcours:words-changed'))
    return result
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}
