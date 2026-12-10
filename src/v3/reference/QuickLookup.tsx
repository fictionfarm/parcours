import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { auxiliary, conjugate, isKnownVerb, listedVerbs, participle, PERSONS, TENSES, type Tense } from '@/learn/conjugation.mjs'
import { referenceApi } from '../api'
import { onQuickLookupAsked, type QuickLookupRequest } from '../reading/readingEvents'
import { ToolbarActions } from '../shell/toolbarSlots'
import { Popover } from '../ui/Popover'
import { Segmented } from '../ui/Segmented'
import { SpeakButton } from '../ui/SpeakButton'
import { useSpeech } from '../ui/useSpeech'
import { conjugationSpeech } from '../words/speechText'
import type { TenseReference } from '../words/types'
import { verbBehind } from './verbBehind'
import './reference8.css'

/* 动词与时态速查: a verb's forms and a tense's rules without leaving the page. The verb tables are
   computed on this Mac and the tense notes are the app's own reference pages; no model is asked. */

type Anchor = NonNullable<QuickLookupRequest['anchor']>
const PERSON_LABEL: Record<string, string> = { il: 'il / elle', ils: 'ils / elles' }
const TABS = [['verb', '动词变位'], ['tense', '时态速查']] as const

/** The toolbar's 速查 button and the card it opens; the card also opens where something else asks for it. */
/** `wide` spells the button out (练习 and its exercise pages have the room); readers keep the short 速查. */
export function QuickLookup({ wide }: { wide?: boolean } = {}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [shown, setShown] = useState<{ anchor: Anchor; end: boolean; tab: 'verb' | 'tense'; verb?: string; tense?: string }>()
  useEffect(() => onQuickLookupAsked((request) => {
    const anchor = request.anchor ?? trigger.current?.getBoundingClientRect()
    if (!anchor) return
    const verb = request.verb ? verbBehind(request.verb) : undefined
    setShown({ anchor, end: !request.anchor, tab: request.tense && !verb ? 'tense' : 'verb', verb, tense: request.tense })
  }), [])
  const close = useCallback(() => setShown(undefined), [])
  return <>
    <ToolbarActions><button ref={trigger} type="button" className={wide ? 'btn3 small v8-quick' : 'btn3 quiet v8-quick'} aria-haspopup="dialog" aria-expanded={Boolean(shown)} title="动词与时态速查"
      onClick={(event) => setShown(shown ? undefined : { anchor: event.currentTarget.getBoundingClientRect(), end: true, tab: 'verb' })}>{wide ? '动词与时态速查' : '速查'}</button></ToolbarActions>
    {shown && <Popover anchor={shown.anchor} align={shown.end ? 'end' : 'start'} close={close} label="动词与时态速查" className="v8-ref">
      <Card first={shown.tab} verb={shown.verb} tense={shown.tense} close={close} />
    </Popover>}
  </>
}

function Card({ first, verb, tense, close }: { first: 'verb' | 'tense'; verb?: string; tense?: string; close: () => void }) {
  const [tab, setTab] = useState(first)
  return <>
    <div className="v8-ref-head">
      <Segmented label="速查内容" items={TABS} value={tab} onChange={setTab} />
      <button type="button" className="v8-icon-btn" data-small aria-label="关闭" onClick={close}><svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="m2.5 2.5 7 7m0-7-7 7" /></svg></button>
    </div>
    {tab === 'verb' ? <Verb first={verb} close={close} /> : <TenseNotes first={tense} close={close} />}
  </>
}

function Verb({ first, close }: { first?: string; close: () => void }) {
  const [typed, setTyped] = useState(first ?? 'aller')
  const [tense, setTense] = useState<Tense>('présent')
  const list = useId()
  const { speak } = useSpeech()
  const verb = isKnownVerb(typed.trim().toLowerCase()) ? typed.trim().toLowerCase() : verbBehind(typed)
  const rows = verb ? PERSONS.map((person) => ({ person, forms: conjugate(verb, tense, person) })).filter((row) => row.forms.length > 0) : []
  return <>
    <div className="v8-ref-pick">
      <input className="v8-input" lang="fr" list={list} aria-label="动词（不定式或任一变位）" placeholder="aller、vais…" value={typed} autoComplete="off" spellCheck={false}
        onChange={(event) => setTyped(event.target.value)} />
      <datalist id={list}>{listedVerbs().map((entry) => <option key={entry} value={entry} />)}</datalist>
      <select aria-label="时态" value={tense} onChange={(event) => setTense(event.target.value as Tense)}>{TENSES.map((entry) => <option key={entry} value={entry}>{entry}</option>)}</select>
    </div>
    {verb ? <>
      <p className="v8-ref-tags"><b lang="fr">{verb}</b><span className="v8-tag" data-tone="oat">助动词 {auxiliary(verb)}</span><span className="v8-tag" lang="fr">{participle(verb).join(' / ') || '—'}</span></p>
      {rows.length > 0 ? <dl className="v8-ref-conj">{rows.map(({ person, forms }) => <div key={person}>
        <dt lang="fr">{tense === 'impératif présent' ? `(${person})` : PERSON_LABEL[person] ?? person}</dt>
        <dd lang="fr">{forms.map((form) => <button key={form} type="button" aria-label={`朗读 ${form}`} onClick={() => void speak(conjugationSpeech(verb, tense, person, form))}>{form}</button>)}</dd>
      </div>)}</dl> : <p className="v8-ref-none">这个动词没有这一时态的形式。</p>}
      <div className="v8-word-foot">
        <Link className="btn3 small" to={`/verbs/${encodeURIComponent(verb)}`} onClick={close}>打开完整动词表</Link>
        <Link className="btn3 quiet small" to={`/fluency?${new URLSearchParams({ mode: 'conjugation', verb })}`} onClick={close}>练这个动词</Link>
      </div>
    </> : <p className="v8-ref-none">{typed.trim() ? '没有认出这个动词。填不定式，或一个变位形式。' : '填一个动词。'}</p>}
  </>
}

function TenseNotes({ first, close }: { first?: string; close: () => void }) {
  const [entries, setEntries] = useState<TenseReference[]>()
  const [error, setError] = useState('')
  const [key, setKey] = useState(first)
  useEffect(() => {
    let live = true
    referenceApi.tenses().then((value) => { if (live) setEntries(value) }).catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : '时态说明没有读出来。') })
    return () => { live = false }
  }, [])
  if (error) return <p className="error3" role="alert">{error}</p>
  if (!entries) return <p className="v8-ref-none">正在读取…</p>
  const entry = entries.find((value) => value.key === key || value.engineTense === key) ?? entries.find((value) => value.engineTense === 'passé composé') ?? entries[0]
  if (!entry) return <p className="v8-ref-none">还没有时态说明。</p>
  const use = entry.uses[0], pitfall = entry.pitfalls[0]
  return <>
    <div className="v8-ref-pick">
      <select aria-label="时态" value={entry.key} onChange={(event) => setKey(event.target.value)}>{entries.map((value) => <option key={value.key} value={value.key}>{value.labelZh}</option>)}</select>
      <span className="v8-tag" data-tone="slate">{entry.level}</span>
    </div>
    <ul className="v8-ref-notes">
      <li><b>构成</b>{entry.formationZh}</li>
      {pitfall && <li><b>易错</b><s lang="fr">{pitfall.wrongFr}</s> → <span lang="fr">{pitfall.rightFr}</span><small>{pitfall.whyZh}</small></li>}
      {use && <li className="v8-ref-example"><span lang="fr">{use.exampleFr}</span><small>{use.exampleZh}</small></li>}
    </ul>
    <div className="v8-word-foot">
      <Link className="btn3 small" to={`/tenses/${encodeURIComponent(entry.key)}`} onClick={close}>打开完整时态表</Link>
      {use && <SpeakButton text={use.exampleFr} label="朗读例句" />}
    </div>
  </>
}
