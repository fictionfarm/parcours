import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { referenceApi } from '@/v3/api'
import { POINTS } from '@/v3/learn/bank'
import { SupplementalNotes } from '@/v3/notes/SupplementalNotes'
import { QuickLookup } from '@/v3/reference/QuickLookup'
import { ReferenceTabs } from '@/v3/reference/ReferenceTabs'
import { Segmented } from '@/v3/ui/Segmented'
import { SpeakButton } from '@/v3/ui/SpeakButton'
import { useSelectedInView } from '@/v3/ui/useSelectedInView'
import { ConjugationGrid } from '@/v3/words/ConjugationGrid'
import { errorMessage, useLibraryTitle } from '@/v3/words/hooks'
import type { TenseReference } from '@/v3/words/types'
import { useConjugationMenu } from '@/v3/words/useConjugationMenu'
import './tools7.css'
import './tools8.css'

/* 时态 (UI v7), on the tool frame (tools7.css): a level filter in the top row; the three
   example verbs share one table. */

function useTenses() {
  const [entries, setEntries] = useState<TenseReference[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    referenceApi.tenses().then((value) => { if (active) setEntries(value) }).catch((reason: unknown) => { if (active) setError(errorMessage(reason)) })
    return () => { active = false }
  }, [])
  return { entries, error }
}

export function TensesPage() {
  const contextRoot = useConjugationMenu()
  const { key } = useParams()
  const heading = useLibraryTitle(key)
  const { entries, error } = useTenses()
  const navigate = useNavigate()
  const [level, setLevel] = useState('')
  const entry = key ? entries?.find((value) => value.key === key) : entries?.[0]
  const levels = [...new Set((entries ?? []).map((item) => item.level))].sort()
  const index = useSelectedInView(entry?.key)
  // A link can open an entry the level filter hides; show every level again rather than an index
  // with nothing selected. Choosing a level opens its first entry when the open one is not in it.
  const [seenKey, setSeenKey] = useState(key)
  if (seenKey !== key) {
    setSeenKey(key)
    if (level && entry && entry.level !== level) setLevel('')
  }
  const chooseLevel = (value: string) => {
    setLevel(value)
    const first = entries?.find((item) => item.level === value)
    if (value && entry && entry.level !== value && first) void navigate(`/tenses/${encodeURIComponent(first.key)}`)
  }
  return <div ref={contextRoot} className="page3 page5-fixed rd-tool rd-tenses v8-md v8-ref-page">
    <h1 className="sr-only">时态</h1>
    <QuickLookup wide />
    <div className="rd-bar">
      <ReferenceTabs at="/tenses" />
      <span className="rd-bar-space" />
      {entry?.engineTense && <Link className="btn3 primary small" to={`/fluency?${new URLSearchParams({ mode: 'conjugation', tense: entry.engineTense })}`}>练这个时态</Link>}
    </div>
    {error && <p className="error3" role="alert">{error}</p>}
    <div className="rd-split">
      <div className="v8-md-list">
      <div className="v8-md-filters"><Segmented label="等级" items={['', ...levels].map((value) => [value, value || '全部'] as const)} value={level} onChange={chooseLevel} /></div>
      <nav className="rd-index" ref={index} aria-label="时态索引">
        <ul>{(entries ?? []).filter((item) => !level || item.level === level).map((item) => <li key={item.key}>
          <Link className="rd-row" aria-current={item.key === entry?.key ? 'page' : undefined} to={`/tenses/${encodeURIComponent(item.key)}`} title={item.labelZh}><span>{item.labelZh}</span><small>{item.level}</small></Link>
        </li>)}</ul>
        {!entries && !error && <p className="rd-empty" role="status">正在打开…</p>}
      </nav>
      </div>
      <article className="rd-detail rd-prose surface" aria-label="时态详情">
        {entry ? <>
          <header className="rd-detail-head"><h2 ref={heading} tabIndex={-1}>{entry.labelZh}</h2></header>
          <SupplementalNotes placement={`tense:${entry.key}`} />
          <section><h3>构成</h3><p>{entry.formationZh}</p>
            <ul className="rd-examples">{entry.formationExamples.map((example) => <li key={example} lang="fr">{example}<SpeakButton text={example} /></li>)}</ul></section>
          <section><h3>用法</h3>{entry.uses.map((use, at) => <div className="rd-use" key={at}>
            <p>{use.zh}</p><p lang="fr">{use.exampleFr}<SpeakButton text={use.exampleFr} /></p><p className="rd-gloss">{use.exampleZh}</p></div>)}</section>
          <section><h3>容易混的地方</h3><p>{entry.contrastZh}</p></section>
          <section><h3>易错</h3>{entry.pitfalls.map((pitfall, at) => <div className="rd-use" key={at}>
            <p><span className="sr-only">错：</span><del lang="fr">{pitfall.wrongFr}</del><span aria-hidden="true"> → </span><span className="sr-only">对：</span><span lang="fr">{pitfall.rightFr}</span><SpeakButton text={pitfall.rightFr} /></p><p className="rd-gloss">{pitfall.whyZh}</p></div>)}</section>
          {entry.engineTense && <section><h3>变位示例</h3>
            <ConjugationGrid label={`${entry.labelZh} · 变位示例`} columns={['parler', 'être', 'aller'].map((verb) => ({ verb, tense: entry.engineTense!, head: <span lang="fr">{verb}</span> }))} /></section>}
          {entry.points.length > 0 && <section><h3>相关语法练习</h3><ul className="rd-links">{entry.points.map((point) => <li key={point}>
            <Link to={`/practice?point=${encodeURIComponent(point)}`}>{POINTS.find((item) => item.key === point)?.label ?? point}</Link></li>)}</ul></section>}
        </> : entries && <p className="rd-empty">{key ? '没有找到这条讲解' : '暂时没有内容'}</p>}
      </article>
    </div>
  </div>
}
