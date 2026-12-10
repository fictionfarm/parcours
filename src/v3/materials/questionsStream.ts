import type { MaterialInput, MaterialQuestions, MaterialPrompts, MaterialStage } from './types'
type MaterialProgress = { stage: MaterialStage }

type QuestionEvent<T> = { type: 'progress'; progress: MaterialProgress } | { type: 'result'; result: T } | { type: 'error'; error: string }
export async function requestMaterialQuestions(material: MaterialInput, cacheOnly = false, signal?: AbortSignal,
  onProgress?: (progress: MaterialProgress) => void): Promise<MaterialQuestions> {
  return requestMaterialResult('/api/material-questions', material, cacheOnly, signal, onProgress)
}
export async function requestMaterialPrompts(material: MaterialInput, cacheOnly = false, signal?: AbortSignal,
  onProgress?: (progress: MaterialProgress) => void): Promise<MaterialPrompts> {
  return requestMaterialResult('/api/material-prompts', material, cacheOnly, signal, onProgress)
}
export async function requestMaterialResult<T>(path: string, material: MaterialInput | { taskId: string; refresh?: boolean; materialIndex?: number }, cacheOnly: boolean, signal?: AbortSignal,
  onProgress?: (progress: MaterialProgress) => void): Promise<T> {
  let response: Response
  try {
    response = await fetch(cacheOnly ? `${path}/cache` : path, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify(material),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('本机服务没有响应，请稍后再试。', { cause: error })
  }
  signal?.throwIfAborted()
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(payload.error ?? `请求失败（${response.status}）。`)
  }
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const result = await response.json() as T
    signal?.throwIfAborted()
    return result
  }
  if (!response.body) throw new Error('没有收到题目，请重试出题。')
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = '', result: T | undefined
  const accept = (line: string) => {
    if (!line.trim()) return
    const event = JSON.parse(line) as QuestionEvent<T>
    if (event.type === 'error') throw new Error(event.error)
    if (event.type === 'progress') onProgress?.(event.progress)
    else if (event.type === 'result') result = event.result
  }
  try {
    while (true) {
      signal?.throwIfAborted()
      const chunk = await reader.read()
      signal?.throwIfAborted()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done })
      const lines = buffer.split('\n'); buffer = lines.pop() ?? ''
      lines.forEach(accept)
      if (chunk.done) { accept(buffer); break }
    }
    signal?.throwIfAborted()
    if (!result) throw new Error('出题连接中断，题目没有准备完整，请重试出题。')
    return result
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}
