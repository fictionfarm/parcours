import { SpeakerHigh, Copy, Star, Translate, Trash } from '@phosphor-icons/react'
import { useContextMenuRegion, type ContextMenuItem } from '../ui/contextMenuRegistry'
import { useSpeech } from '../ui/useSpeech'
import { SpeakButton } from '../ui/SpeakButton'
import { StarButton } from '../ui/StarButton'
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { sourceLabel, type SourceKind } from '@/learn/sourceRef.mjs'
import type { Example } from '@/learn/examples.mjs'
import { examplesApi } from '../api'
import { exampleEvent, translateExample, toggleExampleFavorite } from './actions'
import { exampleError, useExampleClock, useExamples } from './hooks'
import { sourceUrl } from './anchors'
import { ToolbarActions } from '../shell/toolbarSlots'
import '../pages/tools7.css'
import './examples7.css'
import '../pages/tools8.css'

/* 我的 › 例句 (Neon's me.html): the source filter and 例句回想 over an index of sentences that
   scrolls, the selected sentence as one panel beside it; the counts sit in the toolbar. */

const kinds: Record<SourceKind, string> = { textbook: '教材', book: '练习书', exam: '考试', literature: '文学', magazine: '杂志', rfi: 'RFI', acfle: 'ac-fle', free: '自由阅读', frhelper: '法语助手' }

export function ExampleFavorite({ example, iconOnly = false }: { example: Example; iconOnly?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const save = async () => {
    setBusy(true); setError('')
    try { await toggleExampleFavorite(example) }
    catch (reason) { setError(exampleError(reason)) } finally { setBusy(false) }
  }
  return <>{iconOnly ? <StarButton pressed={example.favorite} label={example.favorite ? '取消收藏' : '收藏'} disabled={busy} onClick={() => void save()} /> : <button type="button" className={`btn3 quiet${iconOnly ? ' example3-star' : ''}`} aria-label={example.favorite ? '取消收藏' : '收藏'} aria-pressed={example.favorite} disabled={busy} onClick={() => void save()}>{iconOnly ? <span aria-hidden="true">{example.favorite ? '★' : '☆'}</span> : example.favorite ? '取消收藏' : '收藏'}</button>}{error && <p className="error3" role="alert">{error}</p>}</>
}
function ExampleRow({ example }: { example: Example }) {
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState(example.text)
  const [removing, setRemoving] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const editButton = useRef<HTMLButtonElement>(null), deleteButton = useRef<HTMLButtonElement>(null)
  const label = useId(), translation = useId()
  const url = sourceUrl(example)
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await action(); setEditing(false); setRemoving(false) }
    catch (reason) { setError(exampleError(reason)) } finally { setBusy(false) }
  }
  return <li className="example3-row" data-menu-example={example.exampleId} tabIndex={0}>
    {editing ? <form onSubmit={(event) => { event.preventDefault(); void run(() => examplesApi.add(exampleEvent(example, 'edit', { text: draft.trim() }))).then(() => editButton.current?.focus()) }}>
      <label htmlFor={label}>修改例句</label>
      <textarea id={label} lang="fr" required maxLength={800} value={draft} autoFocus onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Escape') { setEditing(false); editButton.current?.focus() }
      }} />
      <div className="e7-actions"><button type="submit" className="btn3" data-motion-busy={busy} disabled={busy}>保存修改</button><button type="button" className="btn3 quiet" onClick={() => { setEditing(false); editButton.current?.focus() }}>取消修改</button></div>
    </form> : <p className="example3-fr" lang="fr">{example.text} <SpeakButton text={example.text} /></p>}
    <p className="e7-translation" id={translation}>{example.translationZh ?? '还没有翻译。'}</p>
    <p className="e7-line">{sourceLabel(example.sourceRef)}{example.sourceRemoved ? ' · 已删除的书' : ''}{example.favorite ? ' · 已收藏' : ''}</p>
    <div className="e7-actions example3-actions">
      <ExampleFavorite example={example} />
      <button ref={editButton} type="button" className="btn3 quiet" onClick={() => { setDraft(example.text); setEditing(true) }}>改文字</button>
      {!example.translationZh && <button type="button" className="btn3 quiet" disabled={busy} aria-describedby={translation} onClick={() => void run(() => translateExample(example))}>{busy ? '正在翻译…' : '补翻译'}</button>}
      {url ? <Link className="btn3 quiet" to={url}>回到原文</Link> : <span className="e7-line">{example.sourceRemoved ? '这本书已从书库删除，例句保留。' : '此出处的阅读页还没上线。'}</span>}
      <button ref={deleteButton} type="button" className="btn3 quiet" onClick={() => setRemoving(true)}>删除</button>
    </div>
    {removing && <div className="example3-confirm" role="group" aria-label="确认删除例句" onKeyDown={(event) => { if (event.key === 'Escape') { setRemoving(false); deleteButton.current?.focus() } }}>
      <p>要从例句库删除这一句吗？</p><div className="e7-actions"><button type="button" className="btn3" disabled={busy} onClick={() => void run(() => examplesApi.add(exampleEvent(example, 'remove')))}>确认删除</button>
        <button type="button" className="btn3 quiet" autoFocus onClick={() => { setRemoving(false); deleteButton.current?.focus() }}>保留例句</button></div>
    </div>}
    {error && <p className="error3" role="alert">{error}</p>}
  </li>
}
/** 删除例句 from the context menu: the same confirmation and the same 'remove' event as the row's 删除. */
function RemoveFromMenu({ example, onClose }: { example: Example; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const remove = async () => {
    setBusy(true); setError('')
    try { await examplesApi.add(exampleEvent(example, 'remove')); onClose() }
    catch (reason) { setError(exampleError(reason)) } finally { setBusy(false) }
  }
  return <div className="menu1-embedded example3-confirm" role="group" aria-label="确认删除例句">
    <p>要从例句库删除这一句吗？</p>
    <div className="e7-actions"><button type="button" className="btn3" data-motion-busy={busy} disabled={busy} onClick={() => void remove()}>确认删除</button>
      <button type="button" className="btn3 quiet" autoFocus onClick={onClose}>保留例句</button></div>
    {error && <p className="error3" role="alert">{error}</p>}
  </div>
}
function RecallCard({ example, onNext }: { example: Example; onNext: () => void }) {
  const [shown, setShown] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { title.current?.focus() }, [])
  const review = async (result: 'remembered' | 'forgot') => {
    setBusy(true); setError('')
    try { await examplesApi.add(exampleEvent(example, 'review', { result })); onNext() }
    catch (reason) { setError(exampleError(reason)) } finally { setBusy(false) }
  }
  return <section className="example3-recall e7-recall surface" aria-label="例句回想">
    <h2 ref={title} tabIndex={-1}>例句回想</h2>
    <p className="e7-translation">{example.translationZh ?? '这句还没有翻译，先补上再回想。'}</p>
    <p className="e7-line">{sourceLabel(example.sourceRef)}</p>
    {!example.translationZh && <p className="e7-actions"><button type="button" className="btn3" disabled={busy} onClick={() => {
      setBusy(true); setError(''); void translateExample(example).catch((reason) => setError(exampleError(reason))).finally(() => setBusy(false))
    }}>补翻译</button></p>}
    {!shown && example.translationZh && <p className="e7-actions"><button type="button" className="btn3" onClick={() => setShown(true)}>看原句</button></p>}
    {shown && <><p className="example3-fr" lang="fr">{example.text} <SpeakButton text={example.text} /></p><div className="e7-actions">
      <button type="button" className="btn3" disabled={busy} onClick={() => void review('remembered')}>记得</button>
      <button type="button" className="btn3" disabled={busy} onClick={() => void review('forgot')}>没记得</button>
    </div></>}
    {error && <p className="error3" role="alert">{error}</p>}
  </section>
}
export function ExamplesPage() {
  const { state, error, reload } = useExamples()
  const [selection, setSelection] = useState<string>()
  const [filter, setFilter] = useState('all'), [kind, setKind] = useState('all')
  const [queue, setQueue] = useState<string[]>(), [position, setPosition] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const now = useExampleClock()
  const examples = state?.examples.filter((e) => e.collected) ?? []
  const due = examples.filter((e) => !e.pruned && e.favorite && e.dueAt && Date.parse(e.dueAt) <= now)
  const current = queue ? state?.examples.find((e) => e.exampleId === queue[position]) : undefined
  const visible = examples.filter((e) => (filter !== 'favorite' || e.favorite) && (kind === 'all' || e.sourceRef.kind === kind)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const menuRoot = useRef<HTMLDivElement>(null)
  const speech = useSpeech()
  useContextMenuRegion(menuRoot, ({ target }) => {
    if (queue) return []
    const id = target.closest<HTMLElement>('[data-menu-example]')?.dataset.menuExample
    const example = examples.find(entry => entry.exampleId === id)
    if (!example) return []
    const items: ContextMenuItem[] = [
      { id: 'example-speak', label: '朗读', icon: <SpeakerHigh aria-hidden="true" />, run: () => speech.speak(example.text) },
      { id: 'example-favorite', label: example.favorite ? '取消收藏' : '收藏', icon: <Star aria-hidden="true" />, run: () => toggleExampleFavorite(example) },
    ]
    if (!example.translationZh) items.push({ id: 'example-translate', label: '补翻译', icon: <Translate aria-hidden="true" />, run: () => translateExample(example) })
    items.push({ id: 'example-copy', label: '复制', icon: <Copy aria-hidden="true" />, separator: true, run: () => navigator.clipboard.writeText(example.text) })
    items.push({ id: 'example-remove', label: '删除例句', icon: <Trash aria-hidden="true" />, danger: true, separator: true, panel: (close) => <RemoveFromMenu example={example} onClose={close} /> })
    return items
  })
  const finish = () => { setQueue(undefined); heading.current?.focus() }
  const selected = visible.find((e) => e.exampleId === selection) ?? visible[0]
  const favorites = examples.filter((e) => e.favorite).length
  return <div ref={menuRoot} className="page3 examples3 page5-fixed rd-tool e7 v8-md">
    <h1 className="sr-only" ref={heading} tabIndex={-1}>例句库</h1>
    <ToolbarActions>
      <span className="v8-me-kept">{`${examples.length} 句 · 收藏 ${favorites} 句`}</span>
      {queue && <button type="button" className="btn3 small" onClick={finish}>回到例句库</button>}
    </ToolbarActions>
    {error && <p className="error3" role="alert">{error} <button type="button" className="btn3" onClick={reload}>重试读取</button></p>}
    {!state && !error && <p className="rd-empty" role="status">正在读取例句…</p>}
    {queue ? <div className="e7-recall-area">{current ? <RecallCard key={current.exampleId} example={current} onNext={() => setPosition((n) => n + 1)} /> : <p className="rd-empty" role="status">这组例句回想完成了。</p>}</div> : <div className="rd-split">
      <div className="v8-md-list">
      <div className="v8-md-filters">
        <select aria-label="出处类型" value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">全部出处</option>{Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <button type="button" className="btn3 small" aria-pressed={filter === 'favorite'} onClick={() => setFilter(filter === 'favorite' ? 'all' : 'favorite')}>只看收藏</button>
        {due.length > 0 && <button type="button" className="btn3 primary small v8-md-filters-end" onClick={() => { setQueue(due.map((e) => e.exampleId)); setPosition(0) }}>例句回想（{due.length} 条到期）</button>}
      </div>
      <section className="rd-index" aria-label="例句索引">
        <ul aria-label="例句列表">{visible.map((example) => <li key={example.exampleId} data-menu-example={example.exampleId}>
          <button type="button" className="rd-row e7-row" aria-pressed={selected?.exampleId === example.exampleId} onClick={() => setSelection(example.exampleId)}>
            <span className="w8-row-main"><span lang="fr">{example.text}</span><small>{sourceLabel(example.sourceRef)}</small></span>
            {example.favorite && <span className="w8-row-star" data-on="" aria-hidden="true">★</span>}</button>
        </li>)}</ul>
        {state && !visible.length && <p className="rd-empty">还没有符合筛选的例句。在阅读页划选后，可以收藏例句。</p>}
      </section>
      </div>
      {selected ? <section className="rd-detail surface e7-detail" aria-label="例句详情"><ul className="example3-list"><ExampleRow key={selected.exampleId} example={selected} /></ul></section>
        : <section className="rd-detail e7-detail" data-empty="" aria-label="例句详情" />}
    </div>}
  </div>
}
