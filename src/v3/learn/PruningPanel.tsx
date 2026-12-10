import { useEffect, useRef, useState } from 'react'
import { ACTION_LABELS, activeDecisions, materialName, utilitySourceName, type PruningOverview } from '@/learn/pruning.mjs'
import { pruningApi } from '../api'
import { useRecords } from './recordsContext'
import { localDate } from './schedule'
import './pruning.css'

const displayName = (label: string) => label.replace(/^Parcours (?=语法)/u, 'Benjour ')

export function PruningPanel() {
  const { reload } = useRecords()
  const [overview, setOverview] = useState<PruningOverview>(), [error, setError] = useState('')
  const [busy, setBusy] = useState<string>(), [message, setMessage] = useState(''), [generation, setGeneration] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    void pruningApi.overview(controller.signal).then(setOverview).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '修剪记录读取失败。')
    })
    return () => controller.abort()
  }, [generation])
  const restore = async (id: string) => {
    setBusy(id); setError(''); setMessage('')
    try {
      await pruningApi.undo(id)
      setOverview(await pruningApi.overview())
      reload(); window.dispatchEvent(new Event('parcours:pruning-changed'))
      setMessage('已恢复，原有学习记录已保留。'); heading.current?.focus()
    } catch (reason) { setError(reason instanceof Error ? reason.message : '恢复没有保存成功，请重试。') }
    finally { setBusy(undefined) }
  }
  const active = activeDecisions(overview?.decisions), latest = overview?.latest
  const objectName = (object: Parameters<typeof materialName>[0]) => displayName(materialName(object, overview?.display?.objects ?? {}))
  const sourceName = (source: Parameters<typeof utilitySourceName>[0]) => displayName(utilitySourceName(source, overview?.display?.sources ?? {}))
  const executed = overview?.decisions.filter((d) => d.listId === latest?.id && d.action !== 'undo') ?? []
  const restored = overview?.decisions.filter((d) => d.listId === latest?.id && d.action === 'undo').length ?? 0
  return <section className="pruning5" aria-label="修剪清单与决定">
    <h2 ref={heading} tabIndex={-1}>修剪</h2>
    <p role="status" className="note3">{message}</p>
    {error && <p role="alert" className="error3">{error} <button type="button" className="btn3" onClick={() => { setError(''); setGeneration((n) => n + 1) }}>重新读取</button></p>}
    {overview?.error && <p role="alert" className="error3">{overview.error}</p>}
    {!overview && !error && <p>正在读取修剪记录…</p>}
    {overview && <>
      <p>{latest ? `最近清单：${latest.id} · ${executed.length ? `已执行 ${executed.length} 条${restored ? ` · 已恢复 ${restored} 条` : ''}` : '待审核'}` : '有作答记录后会生成第一份清单。'}</p>
      <h3>已执行的决定</h3>
      {active.length ? <ul className="pruning5-decisions">{[...active].reverse().map((decision) => <li key={decision.id}>
        <p><strong>{ACTION_LABELS[decision.action]}</strong> · {objectName(decision.object)}</p>
        <p className="note3">{sourceName(decision.object.sourceRef ?? decision.object.source)}</p>
        <p>{decision.reason}</p>
        <div className="row3"><time dateTime={decision.at}>{localDate(decision.at)} {new Date(decision.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time>
          <button type="button" className="btn3" disabled={Boolean(busy)} aria-label={`恢复${objectName(decision.object)}`} onClick={() => void restore(decision.id)}>{busy === decision.id ? '正在恢复…' : '恢复'}</button></div>
      </li>)}</ul> : <p className="note3">目前没有生效的决定。</p>}
      <h3>按来源统计</h3>
      {latest?.sources.length ? <table className="pruning5-sources"><caption className="note3">截至 {latest.id}；重试不计入首答，例句为自评。</caption>
        <thead><tr><th scope="col">来源</th><th scope="col">条目</th><th scope="col">首答</th><th scope="col">正确率</th></tr></thead>
        <tbody>{latest.sources.map((source) => <tr key={source.key}><th scope="row">{sourceName(source.source)}</th><td>{source.items}</td><td>{source.firsts}</td><td>{source.accuracy === null ? '无记录' : `${Math.round(source.accuracy * 100)}%`}</td></tr>)}</tbody>
      </table> : <p className="note3">还没有来源统计。</p>}
    </>}
  </section>
}
