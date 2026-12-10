import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { materialApi } from '../api'
import type { MaterialPromptItem } from './types'
import { materialReturnPath } from './returnPath'

export function MaterialPromptLoader({ id, kind, back, children }: {
  id: string; kind: MaterialPromptItem['kind']; back?: string | null; children: (prompt: MaterialPromptItem) => ReactNode
}) {
  const [loaded, setLoaded] = useState<{ prompt?: MaterialPromptItem; error?: string }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void materialApi.prompt(id, controller.signal).then((prompt) => {
      if (controller.signal.aborted) return
      setLoaded(prompt.kind === kind ? { prompt } : { error: '题目类型不符，请回到材料重新出题。' })
    }).catch((reason: unknown) => { if (!controller.signal.aborted) setLoaded({ error: reason instanceof Error ? reason.message : '本机题目读取失败，请回到材料重新出题。' }) })
    return () => controller.abort()
  }, [id, kind, attempt])
  if (loaded?.prompt) return children(loaded.prompt)
  return <div className="page3"><h1>材料{kind === 'writing' ? '写作' : '口语'}</h1>
    {loaded?.error ? <><p className="error3" role="alert">{loaded.error}</p><button type="button" className="btn3" onClick={() => setAttempt((value) => value + 1)}>重试读取本机题目</button></>
      : <p role="status">正在读取本机题目…</p>}
    <p><Link className="btn3 quiet" to={materialReturnPath(back)}>回到材料重新出题</Link></p>
  </div>
}
