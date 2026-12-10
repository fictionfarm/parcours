import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CodexRetiredError, explainParagraph, type ExplanationProvider, type ParagraphExplanation } from '../api'
import { useRecords } from '../learn/recordsContext'
import { generationServiceName, useGenerationService } from '../learn/generationService'
import { CodexRetired } from '../ai/CodexRetired'
import type { SourceRef } from '@/learn/sourceRef.mjs'
import type { Example } from '@/learn/examples.mjs'
import { useExamples } from '../examples/hooks'
import { DottedText, DottedWords } from './DottedWords'

const ExplanationContext = createContext<{
  open?: string
  toggle: (id: string, trigger: HTMLButtonElement) => void
  title: string
  sourceRef?: SourceRef
  examples: Example[]
} | undefined>(undefined)

/** One open paragraph in a reader; Esc returns to its disclosure button. */
export function ParagraphExplanations({ title, children, sourceRef }: { title: string; children: ReactNode; sourceRef?: SourceRef }) {
  const [current, setCurrent] = useState<{ id: string; trigger: HTMLButtonElement }>()
  const { state } = useExamples(Boolean(sourceRef))
  useEffect(() => {
    if (!current) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setCurrent(undefined)
      current.trigger.focus()
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [current])
  return <ExplanationContext.Provider value={{ title, sourceRef, examples: state?.examples ?? [], open: current?.id,
    toggle: (id, trigger) => setCurrent((value) => value?.id === id ? undefined : { id, trigger }),
  }}><DottedWords>{children}</DottedWords></ExplanationContext.Provider>
}

export function ReadingParagraph({ text, number, className }: { text: string; number: number; className?: string }) {
  const context = useContext(ExplanationContext)!
  const { flagItem } = useRecords()
  const id = useId()
  const open = context.open === id
  const [answer, setAnswer] = useState<ParagraphExplanation>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [provider, setProvider] = useState<ExplanationProvider>('deepseek')
  const [redo, setRedo] = useState(false)
  // Set when this paragraph would be redone by Codex, no longer offered: nothing is sent until another service is chosen.
  const [retired, setRetired] = useState(false)
  const chosen = useGenerationService()
  const [note, setNote] = useState('')
  const [marked, setMarked] = useState(false)
  const [markError, setMarkError] = useState<string>()
  const [marking, setMarking] = useState(false)
  const markPending = useRef(false)
  const request = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => request.current?.abort(), [])
  const load = async () => {
    if (request.current && !request.current.signal.aborted) return
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError(undefined)
    setRetired(false)
    setMarked(false)
    try {
      const result = await explainParagraph(text, context.title, controller.signal, (value, again) => { setProvider(value); setRedo(again ?? value !== 'deepseek') })
      if (!controller.signal.aborted) { setAnswer(result); setProvider(result.provider); setRedo(result.redo ?? result.provider !== 'deepseek') }
    } catch (reason) {
      if (reason instanceof CodexRetiredError) setRetired(true)
      else if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '讲解失败，请重试。')
    } finally {
      if (!controller.signal.aborted) { setLoading(false); request.current = undefined }
    }
  }
  const mark = async () => {
    if (!answer || markPending.current) return
    markPending.current = true
    setMarking(true)
    setMarkError(undefined)
    try {
      await flagItem({ itemId: `explain:${answer.cacheKey}`, ...(note.trim() ? { note: note.trim() } : {}) })
      setAnswer(undefined)
      setProvider(chosen)
      setRedo(true)
      setMarked(true)
      setNote('')
    } catch (reason) { setMarkError(reason instanceof Error ? reason.message : '讲解标记没有保存上，请重试。') }
    finally { markPending.current = false; setMarking(false) }
  }
  return <div className="reading3-paragraph" data-paragraph={number - 1} data-reading-number={number} tabIndex={-1} role="group" aria-label={`第 ${number} 段`}>
    <p lang="fr" tabIndex={0} className={className}><DottedText text={text} sourceRef={context.sourceRef ? { ...context.sourceRef, paragraph: number - 1 } : undefined} examples={context.examples} /></p>
    <div className="explanation3" lang="zh">
      <button type="button" className="btn3 quiet" data-number={number} aria-label={`讲解第 ${number} 段`} aria-expanded={open} aria-controls={id}
        onClick={(event) => {
          context.toggle(id, event.currentTarget)
          if (!open && !answer && !error) void load()
        }}>讲解</button>
      <div id={id} hidden={!open} className="explanation3-body">
        {loading && <p role="status">{redo ? `${generationServiceName(provider)} 正在重新讲解…` : '正在讲解这一段…'}</p>}
        {marked && <p role="status">{chosen === 'codex' ? '已标记。' : '已标记，下次展开会重新讲解。'}</p>}
        {(retired || (marked && chosen === 'codex')) && <CodexRetired then="收起再展开就会重新讲解" />}
        {error && <div role="alert"><p className="error3">{error}</p><button type="button" className="btn3" onClick={() => void load()}>重试讲解</button></div>}
        {answer && <>
          <p className="explanation3-label">中文意思</p>
          <p>{answer.meaningZh}</p>
          {answer.notes.length > 0 && <>
            <p className="explanation3-label">语法</p>
            <ul>{answer.notes.map((note, index) => <li key={index}><p lang="fr">{note.fr}</p><p>{note.zh}</p></li>)}</ul>
          </>}
          <p className="explanation3-source">{answer.redo ?? answer.provider !== 'deepseek' ? `${generationServiceName(answer.provider)} 重新讲解` : 'DeepSeek 讲解'} · 讲解由 AI 生成，可能有错。</p>
          <form className="explanation3-flag" onSubmit={(event) => { event.preventDefault(); void mark() }}>
            <input aria-label="讲解问题备注（可选）" placeholder="备注（可选）" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} disabled={marking} />
            <button className="btn3 quiet" type="submit" disabled={marking}>{marking ? '正在标记…' : '这条讲解有问题'}</button>
          </form>
          {markError && <p className="error3" role="alert">{markError}</p>}
        </>}
      </div>
    </div>
  </div>
}
