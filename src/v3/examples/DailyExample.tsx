import { materialWithdrawn } from '@/learn/pruning.mjs'
import { RecordsContext } from '../learn/recordsContext'
import { SpeakButton } from '../ui/SpeakButton'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import { Translate } from '@phosphor-icons/react'
import { literatureExample, type Example, type ExampleState } from '@/learn/examples.mjs'
import { examplesApi } from '../api'
import { localDate } from '../learn/schedule'
import { LITERATURE } from '../learn/reading'
import { translateExample } from './actions'
import { ExampleFavorite } from './Examples'
import { exampleError, useExampleClock } from './hooks'

export function DailyExample() {
  const date = localDate(new Date(useExampleClock()))
  return <DailyExampleForDay key={date} date={date} />
}
function DailyExampleForDay({ date }: { date: string }) {
  const records = useContext(RecordsContext)?.records
  const [state, setState] = useState<ExampleState>()
  const [error, setError] = useState(''), [translationError, setTranslationError] = useState('')
  const [retry, setRetry] = useState(0)
  const [shown, setShown] = useState(false)
  const [translating, setTranslating] = useState(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const translationId = useId()
  const [sessionId] = useState(() => `ex-daily-${crypto.randomUUID()}`)
  useEffect(() => {
    let alive = true
    const update = (value: ExampleState) => { if (alive) { setState(value); setError('') } }
    const load = () => examplesApi.daily(date, sessionId, literatureExample(LITERATURE.filter((doc) => !materialWithdrawn(records?.pruning, 'literature', doc.id)), date))
    const refresh = () => { void load().then(update).catch((reason) => { if (alive) setError(exampleError(reason)) }) }
    // Loading never translates: the sentence goes to the AI service only when the learner asks for 中文.
    void load().then(update).catch((reason) => { if (alive) setError(exampleError(reason)) })
    window.addEventListener('parcours:examples-changed', refresh)
    return () => { alive = false; window.removeEventListener('parcours:examples-changed', refresh) }
  }, [date, sessionId, retry, records?.pruning])
  const example = state?.examples.find((e) => e.exampleId === state.daily[date])
  // Saving the translation fires parcours:examples-changed, which reloads the card with translationZh.
  const translate = (target: Example) => {
    if (translating) return
    setTranslating(true); setTranslationError('')
    translateExample(target)
      .catch((reason: unknown) => { if (alive.current) setTranslationError(exampleError(reason)) })
      .finally(() => { if (alive.current) setTranslating(false) })
  }
  const toggle = () => {
    const next = !shown
    setShown(next)
    if (next && example && !example.translationZh && !translationError) translate(example)
  }
  if (state && !example && !error) return null
  return <section className="example3-daily" aria-label="今日例句">
    {error && <p className="error3" role="alert">{error} <button className="btn3" type="button" onClick={() => setRetry((n) => n + 1)}>重试读取</button></p>}
    {!state && !error && <p role="status">正在读取今日例句…</p>}
    {example && <>
      <div className="example3-daily-copy" tabIndex={0}><p className="example3-fr" lang="fr">{example.text}</p>
      </div><div className="row3 example3-daily-actions">
        <button type="button" className="btn3 quiet" aria-label={shown ? '收起中文' : '看中文'} title={shown ? '收起中文' : '看中文'} aria-expanded={shown} aria-controls={translationId} onClick={toggle}><Translate size={18} weight="regular" aria-hidden="true" /></button>
        <SpeakButton text={example.text} /><ExampleFavorite example={example} iconOnly />
      </div>
      <div className="example3-daily-translation" tabIndex={0} id={translationId} hidden={!shown}>{example.translationZh ? <p>{example.translationZh}</p> : translationError ? <p className="error3" role="alert">{translationError} <button type="button" className="btn3" disabled={translating} onClick={() => translate(example)}>补翻译</button></p> : <p role="status">正在翻译…</p>}</div>
    </>}
  </section>
}
