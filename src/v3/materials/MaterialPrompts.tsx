import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { generationServiceName, useGenerationService } from '../learn/generationService'
import { CodexRetired } from '../ai/CodexRetired'
import { requestMaterialPrompts } from './questionsStream'
import { materialReturnPath } from './returnPath'
import type { MaterialInput, MaterialPosition, MaterialPrompts, MaterialStage } from './types'

const stages: Record<MaterialStage, string> = { preparing: '准备原文', drafting: '出写作题和口语题', checking: '核对原文依据', filtering: '核对原文依据', saving: '保存题目' }
export function MaterialPromptsPanel({ input, onLocate }: {
  input: MaterialInput; onLocate: (position: MaterialPosition, evidence: string) => void
}) {
  const service = useGenerationService(), drafter = generationServiceName(service), retired = service === 'codex'
  const [result, setResult] = useState<MaterialPrompts>()
  const [loading, setLoading] = useState(true)
  const [stage, setStage] = useState<MaterialStage>()
  const [error, setError] = useState<string>()
  const [cancelled, setCancelled] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const content = useRef<HTMLDivElement>(null)
  const stableInput = JSON.stringify(input)
  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    void requestMaterialPrompts(JSON.parse(stableInput) as MaterialInput, true, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setResult(value) })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '缓存读取失败，请重试。') })
      .finally(() => { if (!controller.signal.aborted) { setLoading(false); request.current = undefined } })
    return () => { controller.abort(); request.current?.abort() }
  }, [stableInput])
  useEffect(() => {
    if (loading || stage || content.current?.closest('[hidden]')) return
    const active = document.activeElement
    if (active && active !== document.body && !active.matches(':disabled')) return
    const target = content.current?.querySelector<HTMLElement>('a, button[data-generate]')
    target?.focus({ preventScroll: true }); target?.scrollIntoView?.({ block: 'nearest' })
  }, [loading, stage, result, error, cancelled])
  const generate = async (refresh = false) => {
    if (retired || request.current) return
    const controller = new AbortController()
    request.current = controller
    setStage('preparing'); setError(undefined); setCancelled(false)
    try {
      const value = await requestMaterialPrompts({ ...input, refresh }, false, controller.signal, ({ stage }) => setStage(stage))
      if (!controller.signal.aborted) setResult(value)
    } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '出题失败，请重试。') }
    finally { if (!controller.signal.aborted) { request.current = undefined; setStage(undefined) } }
  }
  const range = result?.material.range
  return <div ref={content} className="material5-scroll" tabIndex={0} aria-label="写作和口语题内容">
    <p className="note3">{range?.unit === 'paragraph' ? `第 ${range.from}–${range.to} 段` : input.kind === 'rfi' ? '本期官方文稿' : '当前文章'}{result?.material.truncated ? ' · 长文节选' : ''}</p>
    {retired ? <CodexRetired then={result?.status === 'ready' ? '可以换一组' : '可以出题'} />
      : <p className="note3">点击出题才会把这份材料发给 {drafter}。各出一道题，核对原文依据后保存在本机；没有标准答案。</p>}
    {result?.accuracy === 'ocr' && <p className="note3">识别文字，待核对 · 主题依据来自识别稿。</p>}
    <p role="status">{loading ? '正在读取本机题目…' : stage ? `${stages[stage]}…` : cancelled ? '已取消，可以重新出题。' : result?.cached ? '已读取本机缓存。' : ''}</p>
    {(loading || stage) && <button type="button" className="btn3" onClick={() => { request.current?.abort(); request.current = undefined; setLoading(false); setStage(undefined); setCancelled(true) }}>取消出题</button>}
    {error && <p className="error3" role="alert">{error}</p>}
    {!loading && !stage && <>
      {result?.message && <p role="status">{result.message}</p>}
      {result?.prompts?.map((prompt) => <section className="material5-output" key={prompt.id} aria-label={prompt.kind === 'writing' ? '写作题' : '口语题'}>
        <h3>{prompt.kind === 'writing' ? `写作 · ${prompt.words} 词` : '口语'} · {result.level}</h3>
        <p className="material5-consigne" lang="fr">{prompt.questionFr}</p><p>{prompt.explanationZh}</p>
        <ul>{prompt.anglesZh.map((angle) => <li key={angle}>{angle}</li>)}</ul>
        <details><summary>查看主题依据</summary>{prompt.evidence.map((quote, i) => <div key={i}><blockquote lang="fr">{quote}</blockquote>
          <button type="button" className="btn3 quiet" onClick={() => onLocate(prompt.positions[i], quote)}>定位原文依据{i ? ` ${i + 1}` : ''}</button></div>)}</details>
        <p><Link className="btn3" to={`/${prompt.kind === 'writing' ? 'writing' : 'speaking'}?prompt=${encodeURIComponent(prompt.id)}&back=${encodeURIComponent(materialReturnPath(result.returnTo))}`}>{prompt.kind === 'writing' ? '去写这题' : '去说这题'}</Link></p>
      </section>)}
      {retired ? null : result?.status === 'ready' ? <button data-generate type="button" className="btn3 quiet" onClick={() => void generate(true)}>换一组写作和口语题</button>
        : <button data-generate type="button" className="btn3 primary" onClick={() => void generate()}>{error || result?.status === 'insufficient' ? '重试出写作题和口语题' : '出写作题和口语题'}</button>}
    </>}
  </div>
}
