import { SpeakerHigh, Copy, Quotes, Trash, MagnifyingGlass, Star, TextAa } from '@phosphor-icons/react'
import { useContextMenuRegion, type ContextMenuItem } from '../ui/contextMenuRegistry'
import { useSpeech } from '../ui/useSpeech'
import { SpeakButton } from '../ui/SpeakButton'
import { StarButton } from '../ui/StarButton'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { wordKind, type WordRecord } from '@/learn/words.mjs'
import { wordsApi } from '../api'
import { FormAnalysis, FrhelperButton, WordLemma } from '../words/WordComponents'
import { errorMessage, useFrhelper, useWords } from '../words/hooks'
import { useWordImport } from '../words/useWordImport'
import { filterWords, isConjugatableVocabularyVerb, moveWord, wordPage, wordSourceUrl } from '../words/presentation'
import { wordReviewStatus } from '@/learn/wordReviews.mjs'
import { RecordsContext } from '../learn/recordsContext'
import { localDate } from '../learn/schedule'
import { wordReviewNote } from '../learn/wordReviews'
import { askQuickLookup } from '../reading/readingEvents'
import { QuickLookup } from '../reference/QuickLookup'
import { ToolbarActions } from '../shell/toolbarSlots'
import { usePageSize } from '../ui/usePageSize'
import './tools7.css'
import '../words/words7.css'
import './tools8.css'

/* 我的 › 词汇 (Neon's me.html): search and the star filter over an index that scrolls, the selected
   word (or the import form) as one panel beside it; the count and 导入 sit in the toolbar. */

function removeVocabularyWord(word: WordRecord) {
  if (window.confirm(`删除「${word.lemma}」及它遇到过的形式？`)) return wordsApi.remove(word.id)
}

function WordDetails({ word, available }: { word: WordRecord; available: boolean }) {
  const [draft, setDraft] = useState({ base: word.meaningZh, text: word.meaningZh })
  if (draft.base !== word.meaningZh && (draft.text === draft.base || draft.text === word.meaningZh)) setDraft({ base: word.meaningZh, text: word.meaningZh })
  const meaning = draft.text
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const change = async (action: () => Promise<unknown>) => {
    setBusy(true); setError(''); setSaved(false)
    try { await action(); setSaved(true) } catch (reason) { setError(errorMessage(reason)) } finally { setBusy(false) }
  }
  const facts = [word.partOfSpeech, { m: '阳性', f: '阴性', 'm/f': '阴阳同形' }[word.gender]].filter(Boolean).join(' · ')
  // Outside the app's records (a page rendered alone) there is simply no review status to show.
  const records = useContext(RecordsContext)?.records
  const [today] = useState(() => localDate(new Date()))
  const status = wordReviewNote(wordReviewStatus(word, records?.wordReviews, today), today)
  return <div className="word3-detail" data-menu-word={word.id}>
    <header className="rd-detail-head w7-head">
      <h2 className="word5-lemma"><WordLemma word={word} /></h2>{word.ipa && <span className="v8-word-ipa" lang="fr" aria-label={`音标 ${word.ipa}`}>[{word.ipa}]</span>}
      <span className="w8-tools">{wordKind(word.lemma) !== 'zh' && <SpeakButton text={word.lemma} />}
        <StarButton pressed={word.starred} data-motion-busy={busy} data-motion-done={saved} disabled={busy} onClick={() => void change(() => wordsApi.patch(word.id, { starred: !word.starred }))} />
        {isConjugatableVocabularyVerb(word) && <Link className="btn3 quiet small" to={`/verbs/${encodeURIComponent(word.lemma)}?from=words`}>变位表</Link>}</span>
    </header>
    {(facts || status) && <p className="w8-tags">{facts && <span className="v8-tag" data-tone="oat">{facts}</span>}{status && <span className="v8-tag" data-tone="sage">{status}</span>}</p>}
    <p className="w7-meaning">{word.meaningZh || '意思待补'}</p>
    {word.alsoVerbFormOf && word.alsoVerbFormOf !== word.lemma && <p className="w7-line">也可能是 <Link lang="fr" to={`/verbs/${encodeURIComponent(word.alsoVerbFormOf)}?from=words`}>{word.alsoVerbFormOf}</Link> 的变位</p>}
    <h3>遇到过的形式与原句</h3>
    {word.forms.length ? <ul className="w7-forms">{word.forms.map((entry, index) => {
      const url = wordSourceUrl(entry.sourceRef)
      return <li key={index}><div className="w7-form"><span lang={word.kind === 'zh' ? 'zh' : 'fr'}>{entry.form}</span>{word.kind !== 'zh' && <SpeakButton text={entry.form} />}<FormAnalysis form={entry.form} lemma={word.lemma} /></div>
        {entry.context && <blockquote lang="fr">{entry.context} <SpeakButton text={entry.context} /></blockquote>}
        <p className="w7-line">{entry.sourceRef?.label || (entry.source === 'frhelper' ? '法语助手' : entry.source) || '未注明来源'} · {new Date(entry.at).toLocaleDateString('zh-CN')}
          {url && <> · <Link to={url}>查看出处</Link></>}</p>
      </li>
    })}</ul> : <p className="w7-line">还没有记录遇到过的形式。</p>}
    <p className="w7-actions"><FrhelperButton word={word.lemma} available={available} /></p>
    {word.frhelper?.definition && <details><summary>法语助手原释义</summary><p className="word3-definition">{word.frhelper.definition}</p></details>}
    <details className="word5-edit"><summary>编辑词条</summary><form className="word3-edit" onSubmit={(event) => { event.preventDefault(); void change(() => wordsApi.patch(word.id, { meaningZh: meaning })) }}>
      <label>中文意思<textarea maxLength={500} value={meaning} onChange={(event) => { setDraft({ base: word.meaningZh, text: event.target.value }); setSaved(false) }} /></label>
      <div className="w7-actions"><button type="submit" className="btn3" data-motion-busy={busy} data-motion-done={saved} disabled={busy}>保存意思</button>
        <button type="button" className="btn3" disabled={busy} onClick={() => {
          const request = removeVocabularyWord(word)
          if (request) void change(() => request)
        }}>删除词条</button></div>
    </form></details>
    <p className="w7-line" role="status" aria-label="词条保存">{busy ? '正在保存…' : saved ? '已保存' : ''}</p>
    {error && <p className="error3" role="alert">{error}</p>}
  </div>
}

export function WordsPage() {
  const { words, error, reload } = useWords()
  const available = useFrhelper()
  const [params] = useSearchParams()
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all'), [tab, setTab] = useState('all'), [sort, setSort] = useState('recent')
  const [selection, setSelection] = useState<string | undefined>(params.get('word') ?? undefined)
  const [file, setFile] = useState<File>()
  const [importOpen, setImportOpen] = useState(false)
  // This hook stays mounted when the panel is hidden, preserving the selected file, progress and retries.
  const importing = useWordImport()
  // The index scrolls; PageUp and PageDown move by as many rows as it shows.
  const { containerRef, pageSize } = usePageSize(46)
  const heading = useRef<HTMLHeadingElement>(null), detail = useRef<HTMLElement>(null), importButton = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null), focusList = useRef(false)
  const menuRoot = useRef<HTMLDivElement>(null)
  const speech = useSpeech()
  const showWord = (id: string, examples = false) => {
    setSelection(id); setImportOpen(false)
    if (examples) requestAnimationFrame(() => {
      const sentence = detail.current?.querySelector<HTMLElement>('blockquote')
      sentence?.scrollIntoView({ block: 'nearest' })
      detail.current?.focus({ preventScroll: true })
    })
  }
  useContextMenuRegion(menuRoot, ({ target }) => {
    const id = target.closest<HTMLElement>('[data-menu-word]')?.dataset.menuWord
    const word = words?.find(entry => entry.id === id)
    if (!word) return []
    const items: ContextMenuItem[] = []
    if (wordKind(word.lemma) !== 'zh') items.push({ id: 'word-speak', label: '朗读', icon: <SpeakerHigh aria-hidden="true" />, run: () => speech.speak(word.lemma) })
    items.push({ id: 'word-star', label: word.starred ? '取消星标' : '加星标', icon: <Star aria-hidden="true" />, run: () => wordsApi.patch(word.id, { starred: !word.starred }) })
    if (isConjugatableVocabularyVerb(word)) items.push({ id: 'word-conjugation', label: '查动词变位', icon: <TextAa aria-hidden="true" />,
      run: () => askQuickLookup({ verb: word.lemma, anchor: (target.closest('[data-menu-word]') ?? target).getBoundingClientRect() }) })
    if (word.forms.some(form => form.context)) items.push({ id: 'word-examples', label: '查看例句', icon: <Quotes aria-hidden="true" />, run: () => showWord(word.id, true) })
    items.push({ id: 'word-copy', label: '复制', icon: <Copy aria-hidden="true" />, run: () => navigator.clipboard.writeText(word.lemma) },
      { id: 'word-remove', label: '移出词汇库', icon: <Trash aria-hidden="true" />, danger: true, separator: true, run: () => removeVocabularyWord(word) })
    return items
  })
  const filtered = useMemo(() => filterWords(words ?? [], search, filter, tab === 'starred', sort), [words, search, filter, tab, sort])
  const view = wordPage(filtered, selection, Math.max(1, filtered.length))
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { if (detail.current) detail.current.scrollTop = 0 }, [view.selected?.id, importOpen])
  useEffect(() => {
    const row = list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    row?.scrollIntoView?.({ block: 'nearest' })
    if (focusList.current) { row?.focus({ preventScroll: true }); focusList.current = false }
  }, [view.selected?.id])
  const choose = (index: number, focus = false) => { focusList.current = focus; setSelection(filtered[index]?.id) }
  const closeImport = () => { setImportOpen(false); importButton.current?.focus({ preventScroll: true }) }
  const resetSelection = () => setSelection(undefined)
  return <div ref={menuRoot} className="page3 words5 page5-fixed rd-tool w7 v8-md">
    <h1 className="sr-only" ref={heading} tabIndex={-1}>词汇库</h1>
    <QuickLookup />
    <ToolbarActions>
      <span className="v8-me-kept">{words ? `${words.length} 个词条` : '正在读取…'}</span>
      {params.get('from') === 'practice' && <Link className="btn3 quiet small" to="/practice">返回练习</Link>}
      <button ref={importButton} className="btn3 primary small" type="button" aria-expanded={importOpen} aria-controls="word5-detail" onClick={() => { setImportOpen((value) => !value); requestAnimationFrame(() => detail.current?.focus()) }}>导入词汇{importing.busy ? ' · 导入中' : ''}</button>
    </ToolbarActions>
    <div className="rd-split">
      <div className="v8-md-list">
      <div className="v8-md-filters">
        <label className="rd-search"><MagnifyingGlass size={14} aria-hidden="true" /><input type="search" aria-label="搜索词汇" value={search} onChange={(event) => { setSearch(event.target.value); resetSelection() }} placeholder="法语或中文" /></label>
        <button type="button" className="btn3 small" aria-pressed={tab === 'starred'} onClick={() => { setTab(tab === 'starred' ? 'all' : 'starred'); resetSelection() }}>只看星标</button>
        <select aria-label="筛选" value={filter} onChange={(event) => { setFilter(event.target.value); resetSelection() }}>{[['all', '全部词性'], ['verb', '动词'], ['noun', '名词'], ['phrase', '短语'], ['zh', '中文词条']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <select aria-label="排序" value={sort} onChange={(event) => { setSort(event.target.value); resetSelection() }}><option value="recent">最近添加</option><option value="alphabetical">字母顺序</option></select>
      </div>
      <section className="rd-index" ref={containerRef} aria-label="词条索引">
        {error ? <p className="error3 rd-empty" role="alert">{error} <button className="btn3" onClick={reload}>重试</button></p> : !words ? <p className="rd-empty">正在打开词库…</p> : !filtered.length ? <p className="rd-empty">没有符合条件的词条。</p> :
          <ul ref={list} aria-label="词条列表" onKeyDown={(event) => {
            if (['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) { event.preventDefault(); choose(moveWord(view.index, event.key, filtered.length, pageSize), true) }
            else if (event.key === 'Enter') { event.preventDefault(); setImportOpen(false); requestAnimationFrame(() => detail.current?.focus({ preventScroll: true })) }
          }}>{view.items.map((word) => <li key={word.id} data-menu-word={word.id}><button className="rd-row word5-row w7-row" type="button" tabIndex={view.selected?.id === word.id ? 0 : -1} aria-pressed={view.selected?.id === word.id} aria-controls="word5-detail" onClick={() => showWord(word.id)}>
            <span className="w8-row-main"><span className="w7-lemma"><WordLemma word={word} /></span>
              <small>{[word.meaningZh || '意思待补', word.partOfSpeech].filter(Boolean).join(' · ')}</small></span>
            <span className="w8-row-star" data-on={word.starred || undefined} aria-label={word.starred ? '已星标' : undefined}>{word.starred ? '★' : '☆'}</span>
          </button></li>)}</ul>}
      </section>
      </div>
      <section id="word5-detail" className="rd-detail surface w7-detail" data-empty={!importOpen && !view.selected ? '' : undefined} ref={detail} tabIndex={-1} aria-label={importOpen ? '导入词汇' : '词条详情'} onKeyDown={(event) => { if (event.key === 'Escape' && importOpen) closeImport() }}>
        {importOpen ? <><header className="rd-detail-head w7-head"><h2>导入法语助手生词本</h2><button className="btn3 quiet" type="button" onClick={closeImport}>关闭导入</button></header>
          <div className="w7-import">
            <label className="w7-file">生词本 CSV{file && <span>已选：{file.name}</span>}<input aria-label="生词本 CSV" type="file" accept=".csv,text/csv" disabled={importing.busy} onChange={(event) => { setFile(event.target.files?.[0]); importing.reset() }} /></label>
            <p className="w7-actions"><button className="btn3 primary" type="button" data-motion-busy={importing.busy} data-motion-done={Boolean(importing.report && !importing.busy && !importing.error && !importing.cancelled && !importing.retry)} disabled={!file || importing.busy} onClick={() => { if (file) void importing.start(file) }}>{importing.busy ? '正在导入…' : '导入'}</button>
            {importing.busy && <button type="button" className="btn3" onClick={importing.cancel}>取消导入</button>}
            {!importing.busy && importing.retry && <button type="button" className="btn3" onClick={() => void importing.retryImport()}>{importing.cancelled || importing.error ? '继续未完成的批次' : '重试失败的批次'}</button>}</p>
          </div><p className="w7-line">点「导入」后，单词和去水印后的前 300 字释义会交给 DeepSeek 整理，其余内容留在本机。以前导入但未手动修改的内容会更新；手动编辑和星标会保留。</p>
          <p className="w7-progress" role="status" aria-label="导入进度">
            {importing.busy && (importing.progress?.batch ? `正在整理第 ${importing.progress.batch} 批 / 共 ${importing.progress.totalBatches} 批。` : '正在准备导入…')}
            {importing.cancelled && '已取消，已保存的内容会保留。'}
            {importing.report && `新增 ${importing.report.added} 个、合并 ${importing.report.merged} 个、跳过 ${importing.report.skipped} 个`}
          </p>
          {Boolean(importing.report?.fallback) && <p className="w7-line">有 {importing.report!.fallback} 条整理未成功；已有的意思会保留，空白意思显示「意思待补」，可以手动填写。</p>}
          {importing.report?.failedBatches && importing.report.failedBatches.length > 0 && <ul className="w7-failures">{importing.report.failedBatches.map((failure) => <li key={failure.batch}>第 {failure.batch} 批：{failure.reason}</li>)}</ul>}
          {importing.error && <p className="error3" role="alert">{importing.error}</p>}
        </> : view.selected ? <WordDetails key={view.selected.id} word={view.selected} available={available} /> : null}
      </section>
    </div>
  </div>
}
