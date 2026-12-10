import { useState } from 'react'
import { settingsApi, type CahiersRefresh } from '@/v3/api'
import { Row } from './settingsRows'

const failure = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback

function refreshNote(result?: CahiersRefresh) {
  if (!result) return undefined
  const articles = result.added.reduce((sum, issue) => sum + issue.articles, 0)
  const added = result.added.length ? `新增 ${result.added.length} 期、${articles} 篇` : '没有新的期刊'
  return result.failed.length ? `${added}；${result.failed.length} 期没有文字层` : added
}

/** Re-reads the magazine folders (the bundled library, Apple Books and the Drive copy) for new issues: minutes of work. */
export function CahiersRow() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CahiersRefresh>()
  const [error, setError] = useState<string>()
  const run = async () => {
    setBusy(true); setError(undefined)
    try { setResult(await settingsApi.refreshCahiers()) } catch (reason) { setError(failure(reason, '电影手册没有整理完。')) } finally { setBusy(false) }
  }
  return <Row name="电影手册" note={busy ? '正在整理，可能要几分钟…' : refreshNote(result)} error={error}>
    <button type="button" className="btn3 quiet" aria-busy={busy} data-motion-done={Boolean(result) && !busy} disabled={busy} onClick={() => void run()}>重新整理</button>
  </Row>
}
