import { SpeakButton } from '../ui/SpeakButton'
import { conjugationSpeech, tenseSpeech } from './speechText'
import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { analyzeForm, conjugate, PERSONS, type Tense } from '@/learn/conjugation.mjs'
import { wordKind, type WordRecord } from '@/learn/words.mjs'
import { frhelperApi } from '../api'
import { TENSE_LABELS } from '../learn/fluency'
import { errorMessage, useWords } from './hooks'

/** Focus and hover both reveal the same analysis; Esc dismisses it without moving focus. */
export function FormAnalysis({ form, lemma }: { form: string; lemma: string }) {
  const id = useId()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const analyses = analyzeForm(form, lemma)
  const groups = new Map<string, string[]>()
  for (const entry of analyses) {
    const tense = entry.tense === 'infinitif' ? '不定式' : entry.tense === 'participe passé' ? '过去分词' : entry.tense === 'participe présent' ? '现在分词' : TENSE_LABELS[entry.tense]
    const label = [tense, entry.gender ? entry.gender === 'f' ? '阴性' : '阳性' : '', entry.plural === undefined ? '' : entry.plural ? '复数' : '单数'].filter(Boolean).join(' · ')
    const persons = groups.get(label) ?? []
    if (entry.person) persons.push(entry.person === 'il' ? 'il / elle / on' : entry.person === 'ils' ? 'ils / elles' : entry.person)
    groups.set(label, persons)
  }
  const visible = (hovered || focused) && !dismissed
  return <span className="word3-analysis" onMouseEnter={() => { setHovered(true); setDismissed(false) }} onMouseLeave={() => setHovered(false)}>
    <button type="button" className="btn3 quiet" aria-describedby={visible ? id : undefined}
      onFocus={() => { setFocused(true); setDismissed(false) }} onBlur={() => setFocused(false)}
      onClick={() => setDismissed(false)} onKeyDown={(event) => { if (event.key === 'Escape') { setDismissed(true); event.stopPropagation() } }}>这是哪个形式？</button>
    <span id={id} role="tooltip" hidden={!visible} className="word3-analysis-answer">
      {groups.size ? [...groups].map(([label, persons]) => <span key={label}>{label}{persons.length > 0 ? ` · ${persons.join(' / ')}` : ''}</span>) : '暂时没有能匹配的形式。'}
    </span>
  </span>
}

export function FrhelperButton({ word, available }: { word: string; available: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!available) return null
  const open = async () => {
    setBusy(true); setError('')
    try { await frhelperApi.open(word) } catch (reason) { setError(errorMessage(reason)) } finally { setBusy(false) }
  }
  return <span><button type="button" className="btn3" disabled={busy} onClick={() => void open()}>{busy ? '正在打开…' : '在法语助手里查'}</button>{error && <span className="error3" role="alert">{error}</span>}</span>
}

export function EncounteredForms({ word }: { word: WordRecord }) {
  return <ul className="missed3 word3-forms">{word.forms.map((entry, index) => <li key={index}>
    <div className="row3"><span lang={word.kind === 'zh' ? 'zh' : 'fr'} className="word3-form" tabIndex={0} data-menu-form={entry.form} data-menu-verb={word.lemma}>{entry.form}</span>{word.kind !== 'zh' && <SpeakButton text={entry.form} />}<FormAnalysis form={entry.form} lemma={word.lemma} /></div>
    {entry.context && <p lang="fr">{entry.context} <SpeakButton text={entry.context} /></p>}
    <p className="note3">{entry.source === 'frhelper' ? '法语助手' : entry.source || '未注明来源'} · {new Date(entry.at).toLocaleDateString('zh-CN')}</p>
  </li>)}</ul>
}

export function ConjugationTable({ verb, tense, purpose }: { verb: string; tense: Tense; purpose: '简单时态' | '复合时态' | '变位示例' }) {
  return <table className="word3-table">
    <caption>{purpose} · {TENSE_LABELS[tense]} · <span lang="fr">{verb}</span> <SpeakButton text={tenseSpeech(verb, tense)} label="读这一列" /></caption>
    <thead><tr><th scope="col">人称</th><th scope="col">变位</th></tr></thead>
    <tbody>{PERSONS.map((person) => {
      const forms = conjugate(verb, tense, person)
      if (!forms.length) return null
      return <tr key={person}><th scope="row" lang="fr">{person === 'il' ? 'il / elle / on' : person === 'ils' ? 'ils / elles' : person}</th><td lang="fr">{forms.map((form, index) => <span key={form} tabIndex={0} data-menu-form={form} data-menu-verb={verb} data-menu-speech={conjugationSpeech(verb, tense, person, form)}>{index > 0 && ' / '}{form} <SpeakButton text={conjugationSpeech(verb, tense, person, form)} /></span>)}</td></tr>
    })}</tbody>
  </table>
}

export function WordLemma({ word }: { word: WordRecord }) {
  const french = wordKind(word.lemma) !== 'zh'
  return <>{word.kind === 'zh' && french && <><span lang="zh">{word.meaningZh || word.forms.find((entry) => wordKind(entry.form) === 'zh')?.form}</span> → </>}<span lang={french ? 'fr' : 'zh'}>{word.lemma}</span></>
}

export function WordsSummary() {
  const { words, error, reload } = useWords()
  return <section><h2 className="sr-only">词汇</h2>
    {error ? <p className="error3" role="alert">{error} <button className="btn3" onClick={reload}>重试</button></p>
      : !words ? <p className="note3">正在打开词库…</p> : <>
        <p>共 {words.length} 个 · 星标 {words.filter((word) => word.starred).length} 个</p>
        <ul className="days3">{[...words].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5).map((word) => <li key={word.id}>
          <Link to={`/words?word=${encodeURIComponent(word.id)}`}><WordLemma word={word} /></Link><span>{word.meaningZh || '意思待补'}</span>
        </li>)}</ul>
      </>}
    <p><Link className="btn3" to="/words">打开词汇库</Link></p>
  </section>
}
