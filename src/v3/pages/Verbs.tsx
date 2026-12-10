import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { MagnifyingGlass } from '@phosphor-icons/react'
import { auxiliary, isKnownVerb, listedVerbs, participle, verbSource, type Tense } from '@/learn/conjugation.mjs'
import { normalizeLemma } from '@/learn/words.mjs'
import { TENSE_LABELS } from '@/v3/learn/fluency'
import { SupplementalNotes } from '@/v3/notes/SupplementalNotes'
import { QuickLookup } from '@/v3/reference/QuickLookup'
import { ReferenceTabs } from '@/v3/reference/ReferenceTabs'
import { Segmented } from '@/v3/ui/Segmented'
import { SpeakButton } from '@/v3/ui/SpeakButton'
import { useSelectedInView } from '@/v3/ui/useSelectedInView'
import { ConjugationGrid } from '@/v3/words/ConjugationGrid'
import { useLibraryTitle, useWords } from '@/v3/words/hooks'
import { isConjugatableVocabularyVerb } from '@/v3/words/presentation'
import { useConjugationMenu } from '@/v3/words/useConjugationMenu'
import { EncounteredForms } from '@/v3/words/WordComponents'
import './tools7.css'
import './tools8.css'

/* 动词 (UI v7): a reference page on the tool frame (tools7.css).
   A slim top row, an index you scroll, and a reading pane. Data, links and the conjugation
   menu are the v6 page's own. The fourteen tense tabs became five groups of three, each shown
   as one table with the persons down the side and the tenses across, so related tenses are
   read side by side. */

export function VerbsPage() { return <Verbs /> }
export function VerbPage() { return <Verbs /> }

/* Three tenses at a time: at the smallest window (1040) a fourth column leaves too little room
   for the longest forms (commenceraient). 简单 and 复合 line up column by column, so each compound
   tense sits under the simple tense of its auxiliary. */
const GROUPS: { name: string; tenses: Tense[] }[] = [
  { name: '简单', tenses: ['présent', 'imparfait', 'futur simple'] },
  { name: '复合', tenses: ['passé composé', 'plus-que-parfait', 'futur antérieur'] },
  { name: '条件', tenses: ['conditionnel présent', 'conditionnel passé'] },
  { name: '虚拟与命令', tenses: ['subjonctif présent', 'subjonctif passé', 'impératif présent'] },
  { name: '书面与近时', tenses: ['passé simple', 'futur proche', 'passé récent'] },
]

function Verbs() {
  const contextRoot = useConjugationMenu()
  const { inf } = useParams()
  // Opened from 我的 › 词汇 (?from=words): the toolbar leads back there, and so do the index's rows.
  const [params] = useSearchParams()
  const from = params.get('from') === 'words' ? '?from=words' : ''
  const heading = useLibraryTitle(inf)
  const { words, error, reload } = useWords()
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState(0)
  const personal = new Set(words?.filter(isConjugatableVocabularyVerb).map((word) => word.lemma))
  // Pronominal verbs are listed with se (se dépêcher, s'asseoir), sorted under the verb itself.
  const base = (item: string) => item.replace(/^(?:se |s['’])/u, '')
  const verbs = [...new Set([...listedVerbs(), ...personal])].filter((verb) => normalizeLemma(verb).includes(normalizeLemma(search)))
    .sort((a, b) => base(a).localeCompare(base(b), 'fr') || a.localeCompare(b, 'fr'))
  const verb = inf ? normalizeLemma(inf) : verbs[0]
  const word = words?.find((entry) => entry.lemma === verb)
  const known = Boolean(verb) && isKnownVerb(verb)
  const index = useSelectedInView(verb)
  return <div ref={contextRoot} className="page3 page5-fixed rd-tool rd-verbs v8-md v8-ref-page">
    <h1 className="sr-only">动词</h1>
    <QuickLookup wide />
    <div className="rd-bar">
      {!from && <ReferenceTabs at="/verbs" />}
      <span className="rd-bar-space" />
      {known && <Link className="btn3 primary small" to={`/fluency?${new URLSearchParams({ mode: 'conjugation', verb })}`}>练这个动词</Link>}
    </div>
    {error && <p className="error3" role="alert">词汇库里的动词没有载入：{error} <button className="btn3" onClick={reload}>重试</button></p>}
    <div className="rd-split">
      <div className="v8-md-list">
      <div className="v8-md-filters"><label className="rd-search"><MagnifyingGlass size={14} aria-hidden="true" /><input className="v8-plain" type="search" lang="fr" aria-label="搜索动词" placeholder="搜索法语动词" value={search} onChange={(event) => setSearch(event.target.value)} /></label></div>
      <nav className="rd-index" ref={index} aria-label="动词索引">
        <ul>{verbs.map((item) => <li key={item}><Link className="rd-row" lang="fr" aria-current={item === verb ? 'page' : undefined} to={`/verbs/${encodeURIComponent(item)}${from}`}>
          <span>{item}</span>{personal.has(item) && <small lang="zh">词汇库</small>}
        </Link></li>)}</ul>
        {!verbs.length && <p className="rd-empty">没有找到</p>}
      </nav>
      </div>
      {known || inf ? <section className="rd-detail surface" aria-label="动词详情">
        {known ? <>
          <header className="rd-detail-head">
            <h2 lang="fr" ref={heading} tabIndex={-1}>{verb}</h2><SpeakButton text={verb} />
            <dl className="rd-facts">
              <div><dt>助动词</dt><dd lang="fr">{auxiliary(verb)}</dd></div>
              <div><dt>过去分词</dt><dd lang="fr">{participle(verb).join(' / ')}</dd></div>
              <div><dt>现在分词</dt><dd lang="fr">{participle(verb, 'présent').join(' / ') || '—'}</dd></div>
              {verbSource(verb) === 'regular-er' && <div><dt>变位</dt><dd>按规则推出</dd></div>}
            </dl>
          </header>
          <Segmented label="时态分组" items={GROUPS.map(({ name }, at) => [at, name] as const)} value={group} onChange={setGroup} />
          <ConjugationGrid label={`${verb} · ${GROUPS[group].name}`} columns={GROUPS[group].tenses.map((tense) => ({ verb, tense, head: TENSE_LABELS[tense] }))} />
          <SupplementalNotes placement="verbs" />
          {word && <section><h3>遇到过的形式</h3><EncounteredForms word={word} /></section>}
        </> : <p className="rd-empty">没有这个动词的变位表</p>}
      </section> : <div />}
    </div>
  </div>
}
