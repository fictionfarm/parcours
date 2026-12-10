import type { SourceRef } from '@/learn/sourceRef.mjs'
import type { PageText, Progress, Textbook, TextbookSummary } from './types'
import { assetUrl } from './model'

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  if (!response.ok) {
    const failure = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(failure.error ?? '教材读取失败，请重试。')
  }
  return response.json() as Promise<T>
}
export const textbookApi = {
  list: () => json<TextbookSummary[]>('/api/textbooks'),
  book: (id: string) => json<Textbook>(`/api/textbooks/${encodeURIComponent(id)}/manifest`),
  text: (id: string, key: string) => json<PageText>(assetUrl(id, 'text', key)),
  progress: () => json<Progress>('/api/learn/textbook/progress'),
  view: (sourceRef: SourceRef, sessionId: string, at: string) => json<{ saved: boolean }>('/api/learn/textbook/events', {
    method: 'POST', body: JSON.stringify({ type: 'page-view', sourceRef, sessionId, at }),
  }),
}
