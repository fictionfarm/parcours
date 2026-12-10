import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowCounterClockwise, FileText, Headphones, PencilSimpleLine, Play, Sparkle } from '@phosphor-icons/react'
import { listeningApi, type RadioEpisode } from '@/v3/api'
import { listeningPlayLimit, listeningResultUrl, textbookListeningUrl, type BlindListening, type ListeningBook } from '@/v3/learn/listening'
import { useRecords } from '@/v3/learn/recordsContext'
import { useTodayPlan } from '@/v3/learn/useTodayPlan'
import type { ListeningRecord } from '@/v3/learn/types'
import { EDITO_BOOK_NAMES, EDITO_KINDS, editoCollection, editoDictationUrl, editoTrackLabel, isEditoKind, useEditoFeed, type EditoEpisode, type EditoKind } from '@/v3/edito/api'
import { usePlayer } from '../shell/playerContext'
import { ToolbarActions, ToolbarLead } from '../shell/toolbarSlots'
import { useContextMenuRegion, type ContextMenuItem } from '../ui/contextMenuRegistry'
import { Segmented } from '../ui/Segmented'
import { listeningPreparationSeconds } from './preparation'
import './listening8.css'

/* 盲听 (Neon's listening.html): what to listen to and how, on one screen. The toolbar holds the
   three sources; below it the groups (units, programmes, Édito's books), the tracks of the chosen
   group, and a ready drawer for the chosen track: its facts, which question group to use, and the
   start. There is no page in between: the choice the old « 选择题组 » page asked for is made here. */

type Tab = 'textbook' | 'rfi' | 'edito'
const TABS = [['textbook', '课本音轨'], ['rfi', 'RFI 电台'], ['edito', 'Édito 听写']] as const
const PROGRAMMES = [
  { key: 'daily', label: '每日盲听', lang: undefined, to: '/listening?mode=practice', source: undefined, facts: '短节目轮换' },
  { key: 'journal', label: 'Journal en français facile', lang: 'fr', to: '/listening?mode=practice&source=rfi-journal-facile', source: 'rfi-journal-facile', facts: '每天一期 · 约 10 分钟' },
  { key: 'puce', label: 'La Puce à l’oreille', lang: 'fr', to: '/listening?mode=practice&source=rfi-la-puce', source: 'rfi-la-puce', facts: '约 5 分钟' },
  { key: 'mot', label: 'Un mot, une histoire', lang: 'fr', to: '/listening?mode=practice&source=rfi-un-mot', source: 'rfi-un-mot', facts: '3–4 分钟' },
  { key: '12bis', label: 'Des nouvelles du 12 bis', lang: 'fr', to: '/listening?mode=practice&source=rfi-nouvelles-12-bis', source: 'rfi-nouvelles-12-bis', facts: 'A2–B1 · 3–5 分钟' },
  { key: 'mots', label: 'Les mots de l’actualité', lang: 'fr', to: '/listening?mode=practice&source=rfi-mots-actualite', source: 'rfi-mots-actualite', facts: '已停更 · 约 3 分钟' },
] as const
type Programme = typeof PROGRAMMES[number]
/** A feed episode's data-track and picked value; a history row uses its session id. */
const EPISODE = 'episode:'
const dateOf = (value?: string) => { const time = Date.parse(value ?? ''); return Number.isNaN(time) ? undefined : dayOf(new Date(time).toISOString()) }
/** The « 下一期 » row's data-track: not a session id, a media id or an Édito episode id. */
const NEXT_EPISODE = 'rfi:next'

/** The book's own numbering, as 今天 and 课本 say it (U3), unless the title already carries it. */
const unitName = (item: ListeningBook['units'][number]) => item.unit == null || /^unit/i.test(item.title) ? item.title : `U${item.unit} · ${item.title}`
const kindOf = (track: BlindListening) => track.listenOnly ? '只听' : track.dictation ? track.gist === false ? '听写' : '大意 + 听写' : '大意'
const practised = (track: BlindListening) => Boolean(track.lastResult)
const dayOf = (at: string) => { const date = new Date(at); return `${date.getMonth() + 1} 月 ${date.getDate()} 日` }
/** A saved result opened from here goes back here, not to 档案. */
const resultUrl = (sessionId: string) => `${listeningResultUrl(sessionId)}&from=listening`
const with_ = (url: string, extra: Record<string, string>) => `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(extra)}`

// What was open the last time, so coming back from a track lands where you left.
let remembered: { tab?: Tab; book?: string; group?: string; track?: string } = {}
/** Starting a track lets the catalogue move on: coming back, the next track not practised yet is chosen. */
const moveOn = () => { remembered = { ...remembered, track: undefined } }

export function ListeningCatalogue() {
  const { model } = useTodayPlan()
  const { records } = useRecords()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [books, setBooks] = useState<ListeningBook[]>(), [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    listeningApi.catalogue(controller.signal).then((value) => { if (!controller.signal.aborted) { setBooks(value); setError(undefined) } })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '教材音频目录读取失败。') })
    return () => controller.abort()
  }, [attempt])
  // Édito B2 (this Mac's own copy): play, write it down or say it back, compare. Local only (src/v3/edito).
  const { feed: edito } = useEditoFeed()
  const editoBooks = EDITO_KINDS.flatMap((kind) => { const collection = editoCollection(edito, kind); return collection?.episodes.length ? [{ kind, collection }] : [] })

  const asked: Tab | undefined = params.get('group') === 'rfi' || params.get('tab') === 'rfi' ? 'rfi' : isEditoKind(params.get('edito')) || params.get('tab') === 'edito' ? 'edito' : undefined
  const [chosenTab, setTab] = useState<Tab | undefined>(asked ?? remembered.tab)
  const [chosenBook, setBook] = useState(remembered.book)
  const [group, setGroup] = useState<string | undefined>(() => isEditoKind(params.get('edito')) ? params.get('edito')! : asked ? undefined : remembered.group)
  const [picked, setPicked] = useState<string | undefined>(() => asked ? undefined : remembered.track)
  // With no textbook audio the programmes are all there is.
  const tab: Tab = chosenTab ?? (books?.length === 0 ? 'rfi' : 'textbook')
  useEffect(() => { remembered = { tab, book: chosenBook, group, track: picked } }, [tab, chosenBook, group, picked])
  const choose = (next: Tab) => { setTab(next); setGroup(undefined); setPicked(undefined) }

  const book = books?.find((item) => item.id === (chosenBook ?? model?.current?.bookId)) ?? books?.[0]
  const unit = tab === 'textbook' ? book?.units.find((item) => String(item.unit) === (group ?? model?.current?.unit)) ?? book?.units[0] : undefined
  const track = unit?.tracks.find((item) => item.media === picked) ?? unit?.tracks.find((item) => !practised(item) && !item.listenOnly) ?? unit?.tracks[0]
  const programme = tab === 'rfi' ? PROGRAMMES.find((item) => item.key === group) ?? PROGRAMMES[0] : undefined
  const history = programme ? (records?.listening ?? []).filter((row) => programme.source ? row.sourceId === programme.source : row.sourceId.startsWith('rfi-') && row.sourceId !== 'rfi-journal-facile')
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).filter((row, index, all) => all.findIndex((other) => other.episodeId === row.episodeId) === index).slice(0, 30) : []
  // A programme's recent episodes, read from RFI when the programme is opened; the daily rotation has no list of its own.
  const feedSource = programme?.source
  const [feeds, setFeeds] = useState<Record<string, { episodes?: RadioEpisode[]; error?: string }>>({})
  useEffect(() => {
    if (!feedSource) return
    const controller = new AbortController()
    listeningApi.episodes(feedSource, controller.signal)
      .then((episodes) => { if (!controller.signal.aborted) setFeeds((all) => ({ ...all, [feedSource]: { episodes } })) })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setFeeds((all) => ({ ...all, [feedSource]: { error: reason instanceof Error ? reason.message : '节目列表读不到。' } })) })
    return () => controller.abort()
  }, [feedSource])
  const feed = feedSource ? feeds[feedSource] : undefined
  const listed = new Set(feed?.episodes?.map((item) => item.id))
  const chosenEpisode = picked?.startsWith(EPISODE) ? feed?.episodes?.find((item) => item.id === picked.slice(EPISODE.length)) : undefined
  // A listed episode already practised opens its saved session, like a history row.
  const past = history.find((row) => row.sessionId === picked) ?? (chosenEpisode ? history.find((row) => row.episodeId === chosenEpisode.id) : undefined)
  const editoBook = tab === 'edito' ? editoBooks.find((item) => item.kind === group) ?? editoBooks[0] : undefined
  const episode = editoBook?.collection.episodes.find((item) => item.id === picked) ?? editoBook?.collection.episodes[0]
  const lastSession = (item: BlindListening) => records?.listening.filter((row) => row.sourceId === item.source.id && row.episodeId === item.episode.id)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]?.sessionId

  const root = useRef<HTMLDivElement>(null)
  const { player } = usePlayer()
  useContextMenuRegion(root, ({ target }) => {
    const row = target.closest<HTMLElement>('[data-track]')
    if (!row || !root.current?.contains(row)) return []
    const go = (to: string) => () => { void navigate(to) }
    const item = unit?.tracks.find((entry) => entry.media === row.dataset.track)
    if (item && book) {
      const url = textbookListeningUrl(book.id, item.media!), session = lastSession(item)
      return [
        { id: 'track-listen', label: '先只听（不答题）', icon: <Headphones aria-hidden="true" />, run: go(item.listenOnly ? url : with_(url, { listen: '1' })) },
        ...(item.listenOnly ? [] : [{ id: 'track-new', label: '重出一组新题', icon: <Sparkle aria-hidden="true" />, run: go(with_(url, { questions: 'new' })) }]),
        ...(session ? [{ id: 'track-result', label: '查看上次原文复盘', icon: <FileText aria-hidden="true" />, separator: true, run: go(resultUrl(session)) }] : []),
      ] satisfies ContextMenuItem[]
    }
    // The programme's next episode: what the drawer offers, and the last round's transcript when there is one.
    if (programme && row.dataset.track === NEXT_EPISODE) return [
      { id: 'track-start', label: '开始盲听', icon: <Play aria-hidden="true" />, run: go(with_(programme.to, { questions: 'auto' })) },
      { id: 'track-listen', label: '先只听（不答题）', icon: <Headphones aria-hidden="true" />, run: go(with_(programme.to, { listen: '1' })) },
      ...(history[0] ? [{ id: 'track-result', label: '查看上次原文复盘', icon: <FileText aria-hidden="true" />, separator: true, run: go(resultUrl(history[0].sessionId)) }] : []),
    ] satisfies ContextMenuItem[]
    // An Édito track: play it in the toolbar's player (as its book page does), or open its dictation. Nothing here asks questions or keeps a record.
    const heard = editoBook?.collection.episodes.find((entry) => entry.id === row.dataset.track)
    if (heard && editoBook) {
      const label = editoTrackLabel(heard, editoBook.kind)
      return [
        { id: 'track-listen', label: '先只听', icon: <Headphones aria-hidden="true" />, run: () => player.play({ src: heard.audioUrl, key: `edito:${heard.id}`, title: label, subtitle: EDITO_BOOK_NAMES[editoBook.kind] }) },
        { id: 'track-dictation', label: '开始听写', icon: <PencilSimpleLine aria-hidden="true" />, run: go(editoDictationUrl(editoBook.kind, heard.trackNumber)) },
      ] satisfies ContextMenuItem[]
    }
    const record = history.find((entry) => entry.sessionId === row.dataset.track)
    if (!record) return []
    return [
      ...(record.questionCacheKey ? [
        { id: 'track-redo', label: '重做这组题', icon: <ArrowCounterClockwise aria-hidden="true" />, run: go(`/listening?${new URLSearchParams({ repeat: record.questionCacheKey, questions: 'redo' })}`) },
        { id: 'track-new', label: '重出一组新题', icon: <Sparkle aria-hidden="true" />, run: go(`/listening?${new URLSearchParams({ repeat: record.questionCacheKey, questions: 'new' })}`) },
      ] : []),
      { id: 'track-result', label: '查看原文复盘', icon: <FileText aria-hidden="true" />, separator: Boolean(record.questionCacheKey), run: go(resultUrl(record.sessionId)) },
    ] satisfies ContextMenuItem[]
  })

  const done = unit?.tracks.filter(practised).length ?? 0
  return <div className="page3 listening3 page5-fixed v8-listen" ref={root}>
    <h1 className="sr-only">盲听</h1>
    <ToolbarLead>
      <Segmented label="盲听来源" items={TABS} value={tab} onChange={choose} />
      {tab === 'textbook' && books && books.length > 1 && <select className="v8-listen-book" aria-label="课本和练习册" value={book?.id ?? ''} onChange={(event) => { setBook(event.target.value); setGroup(undefined); setPicked(undefined) }}>
        {books.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select>}
    </ToolbarLead>
    {tab === 'textbook' && unit && <ToolbarActions><span className="v8-tag" data-tone="mauve">{unitName(unit)} · {done}/{unit.tracks.length}</span></ToolbarActions>}
    {error && tab === 'textbook' && <p role="alert" className="error3">{error} <button className="btn3" onClick={() => setAttempt((count) => count + 1)}>重试读取目录</button></p>}
    <div className="v8-listen-grid">
      <nav className="v8-listen-groups v8-scroll" aria-label={tab === 'textbook' ? '单元' : tab === 'rfi' ? 'RFI 节目' : 'Édito B2'}>
        {tab === 'textbook' && <ul>{book?.units.map((item) => <li key={String(item.unit)}><button type="button" className="v8-row" aria-pressed={item === unit} title={unitName(item)} onClick={() => { setGroup(String(item.unit)); setPicked(undefined) }}>
          <span className="v8-row-title">{unitName(item)}</span><span className="v8-row-tail" aria-label={`练过 ${item.tracks.filter(practised).length} 条，共 ${item.tracks.length} 条音轨`}>{item.tracks.filter(practised).length}/{item.tracks.length}</span></button></li>)}</ul>}
        {tab === 'rfi' && <ul>{PROGRAMMES.map((item) => <li key={item.key}><button type="button" className="v8-row" lang={item.lang} aria-pressed={item === programme} onClick={() => { setGroup(item.key); setPicked(undefined) }}>
          <span className="v8-row-title">{item.label}</span></button></li>)}</ul>}
        {tab === 'edito' && <ul>{editoBooks.map(({ kind, collection }) => <li key={kind}><button type="button" className="v8-row" aria-pressed={editoBook?.kind === kind} onClick={() => { setGroup(kind); setPicked(undefined) }}>
          <span className="v8-row-title">{EDITO_BOOK_NAMES[kind].replace('Édito B2 · ', '')}</span><span className="v8-row-tail" aria-label={`${collection.episodes.length} 条音轨`}>{collection.episodes.length}</span></button></li>)}</ul>}
      </nav>

      <section className="v8-listen-tracks" aria-label={programme ? programme.label : editoBook ? EDITO_BOOK_NAMES[editoBook.kind] : '单元音轨'}>
        {tab === 'textbook' && !books && !error && <p className="v8-listen-empty" role="status">正在读取教材音频…</p>}
        {tab === 'textbook' && books?.length === 0 && <p className="v8-listen-empty">还没有导入教材音频。RFI 电台不需要教材。</p>}
        {unit && book && <>
          <header className="v8-listen-head"><h2 lang="fr">{unitName(unit)}</h2><span>{unit.tracks.length} 条音轨</span></header>
          <ul className="v8-scroll" aria-label="音轨列表">{unit.tracks.map((item) => <li key={item.media}>
            <button type="button" className="v8-track" data-track={item.media} aria-pressed={item === track} onClick={() => setPicked(item.media)} onDoubleClick={() => void navigate(textbookListeningUrl(book.id, item.media!))}>
              <span className="v8-track-main"><span className="v8-track-title" lang="fr">{item.episode.title}</span>
                <small>{[item.episode.duration, kindOf(item)].filter(Boolean).join(' · ')}</small></span>
              {!item.listenOnly && (item.lastResult ? <span className="v8-tag" data-tone="sage">上次 {item.lastResult.correct} / {item.lastResult.total}</span> : <span className="v8-tag">没练过</span>)}
            </button>
          </li>)}</ul>
        </>}
        {programme && <>
          <header className="v8-listen-head"><h2 lang={programme.lang}>{programme.label}</h2><span>{programme.facts}</span></header>
          <ul className="v8-scroll" aria-label="节目列表">
            <li><button type="button" className="v8-track" data-track={NEXT_EPISODE} aria-pressed={!past && !chosenEpisode} onClick={() => setPicked(undefined)}>
              <span className="v8-track-main"><span className="v8-track-title">下一期</span><small>开始时从 RFI 读取最新一期</small></span>
              <span className="v8-tag" data-tone="slate">新</span>
            </button></li>
            {feedSource && !feed && <li><p className="v8-listen-empty" role="status">正在读取节目列表…</p></li>}
            {feed?.error && <li><p className="v8-listen-empty" role="alert">{feed.error}</p></li>}
            {feed?.episodes?.map((item) => { const done = history.find((row) => row.episodeId === item.id); return <li key={item.id}>
              <button type="button" className="v8-track" data-track={`${EPISODE}${item.id}`} aria-pressed={item === chosenEpisode} onClick={() => setPicked(`${EPISODE}${item.id}`)}
                onDoubleClick={() => void navigate(done ? resultUrl(done.sessionId) : with_(programme.to, { episode: item.id, questions: 'auto' }))}>
                <span className="v8-track-main"><span className="v8-track-title" lang="fr">{item.title}</span><small>{[dateOf(item.publishedAt), item.duration].filter(Boolean).join(' · ')}</small></span>
                {done ? <span className="v8-tag" data-tone="sage">上次 {done.correct} / {done.total}</span> : <span className="v8-tag">没练过</span>}
              </button></li> })}
            {history.filter((row) => !listed.has(row.episodeId)).map((row) => <li key={row.sessionId}><button type="button" className="v8-track" data-track={row.sessionId} aria-pressed={row === past} onClick={() => setPicked(row.sessionId)}
              onDoubleClick={() => void navigate(resultUrl(row.sessionId))}>
              <span className="v8-track-main"><span className="v8-track-title" lang="fr">{row.title}</span><small>{dayOf(row.at)}{row.level ? ` · ${row.level}` : ''}</small></span>
              <span className="v8-tag" data-tone="sage">上次 {row.correct} / {row.total}</span>
            </button></li>)}
          </ul>
        </>}
        {tab === 'edito' && !editoBook && <p className="v8-listen-empty">这台 Mac 上没有 Édito B2 的音频。</p>}
        {editoBook && <>
          <header className="v8-listen-head"><h2>{EDITO_BOOK_NAMES[editoBook.kind]}</h2><span>{editoBook.collection.episodes.length} 条音轨</span></header>
          <ul className="v8-scroll" aria-label="音轨列表">{editoBook.collection.episodes.map((item) => <li key={item.id}>
            <button type="button" className="v8-track" data-track={item.id} aria-pressed={item === episode} onClick={() => setPicked(item.id)} onDoubleClick={() => void navigate(editoDictationUrl(editoBook.kind, item.trackNumber))}>
              <span className="v8-track-main"><span className="v8-track-title">{editoTrackLabel(item, editoBook.kind)}</span><small>{editoNote(editoBook.kind, item)}</small></span>
            </button>
          </li>)}</ul>
        </>}
      </section>

      <aside className="v8-ready" aria-label="就绪">
        {tab === 'textbook' && track && book && unit && <TrackReady key={`${book.id}:${track.media}`} book={book} unit={unitName(unit)} track={track} session={lastSession(track)} />}
        {programme && !past && <ProgrammeReady programme={programme} episode={chosenEpisode} />}
        {programme && past && <PastReady programme={programme} record={past} />}
        {editoBook && episode && <Ready tags={<span className="v8-tag" data-tone="mauve">Édito B2 · 本机听写</span>} title={editoTrackLabel(episode, editoBook.kind)} note={EDITO_BOOK_NAMES[editoBook.kind].replace('Édito B2 · ', '')}
          facts={[['方式', '逐句听写'], ['对照', editoBook.kind === 'student' ? episode.transcriptAvailable ? '教材转录' : '没有教材转录' : '本机转写']]}
          actions={<Link className="btn3 primary v8-ready-start" to={editoDictationUrl(editoBook.kind, episode.trackNumber)}>开始听写</Link>} />}
      </aside>
    </div>
  </div>
}

const editoNote = (kind: EditoKind, episode: EditoEpisode) => kind === 'student' ? episode.transcriptAvailable ? '听写 · 对照教材转录' : '听写 · 没有教材转录' : '听写 · 本机转写对照'

function Ready({ tags, title, titleLang, note, facts, children, actions }: { tags: ReactNode; title: string; titleLang?: string; note?: string; facts: [string, string][]; children?: ReactNode; actions: ReactNode }) {
  return <>
    <p className="v8-ready-tags">{tags}</p>
    <h2 lang={titleLang}>{title}</h2>
    {note && <p className="v8-ready-note">{note}</p>}
    <dl className="v8-ready-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    {children}
    <div className="v8-ready-actions">{actions}</div>
  </>
}

/** A textbook track: its question group is read from this Mac (nothing is generated until 开始). */
function TrackReady({ book, unit, track, session }: { book: ListeningBook; unit: string; track: BlindListening; session?: string }) {
  const { records } = useRecords()
  const [entry, setEntry] = useState<{ previousKey?: string; estimatedSeconds: number }>(), [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [mode, setMode] = useState<'redo' | 'new'>()
  useEffect(() => {
    if (track.listenOnly) return
    const controller = new AbortController()
    listeningApi.questionOptions(track, controller.signal).then((value) => { if (!controller.signal.aborted) { setEntry(value); setError('') } })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '本机题组读取失败。') })
    return () => controller.abort()
  }, [track, attempt])
  const url = textbookListeningUrl(book.id, track.media!)
  const limit = track.level ? listeningPlayLimit(track.level) : undefined
  const chosen = mode ?? (entry?.previousKey ? 'redo' : 'new')
  const minutes = Math.max(1, Math.round((entry?.estimatedSeconds ?? listeningPreparationSeconds(records?.settings.reasoningEffort)) / 60))
  const start = chosen === 'redo' && entry?.previousKey ? `/listening?${new URLSearchParams({ repeat: entry.previousKey, questions: 'redo' })}` : with_(url, { questions: 'new' })
  return <Ready tags={<span className="v8-tag" data-tone="mauve">{unit}{track.level ? ` · ${track.level}` : ''}</span>} title={track.episode.title} titleLang="fr"
    facts={[...(track.episode.duration ? [['音频时长', track.episode.duration] as [string, string]] : []),
      ['播放上限', track.listenOnly || limit === undefined || !Number.isFinite(limit) ? '不限次数' : `交卷前 ${limit} 遍`], ['题型', kindOf(track)],
      ['上次成绩', track.lastResult ? `${track.lastResult.correct} / ${track.lastResult.total}` : track.listenOnly ? '不出题' : '没练过']]}
    actions={track.listenOnly ? <Link className="btn3 primary v8-ready-start" to={url}>开始听</Link> : <>
      <Link className="btn3 primary v8-ready-start" to={start} aria-disabled={!entry || undefined} onClick={(event) => { if (!entry) event.preventDefault(); else moveOn() }}>开始盲听</Link>
      <span className="v8-ready-more"><Link className="btn3" to={with_(url, { listen: '1' })}>先只听</Link>
        {session && <Link className="btn3 quiet" to={resultUrl(session)} aria-label={`上次结果：${track.episode.title}`}>上次原文</Link>}</span>
    </>}>
    {track.listenOnly ? <p className="v8-ready-note">这段音频太短，不出题，只听。</p> : <fieldset className="v8-ready-modes">
      <legend>题组方式</legend>
      {!entry && !error && <p role="status">正在读取本机题组…</p>}
      {error && <p role="alert">{error} <button type="button" className="btn3 small" onClick={() => setAttempt((count) => count + 1)}>重新读取</button></p>}
      {entry?.previousKey && <label data-checked={chosen === 'redo' || undefined}><input type="radio" name="questions" className="v8-plain" checked={chosen === 'redo'} onChange={() => setMode('redo')} />
        <span><b>重做上次的题</b><small>本机已有题组，点了就能听</small></span></label>}
      {entry && <label data-checked={chosen === 'new' || undefined}><input type="radio" name="questions" className="v8-plain" checked={chosen === 'new'} onChange={() => setMode('new')} />
        <span><b>出一组新题</b><small>预计准备约 {minutes} 分钟</small></span></label>}
    </fieldset>}
  </Ready>
}

/** A radio programme: the next episode is fetched from RFI when you start, so there is nothing to choose yet. */
function ProgrammeReady({ programme, episode }: { programme: Programme; episode?: RadioEpisode }) {
  const to = episode ? with_(programme.to, { episode: episode.id }) : programme.to
  return <Ready tags={<span className="v8-tag" data-tone="mauve">RFI · {programme.facts}</span>} title={episode?.title ?? programme.label} titleLang={episode ? 'fr' : programme.lang}
    note={episode ? [programme.label, dateOf(episode.publishedAt), episode.duration].filter(Boolean).join(' · ') : '下一期'}
    facts={[['来源', 'RFI 官方节目'], ['题组', '开始后出新题']]}
    actions={<>
      <Link className="btn3 primary v8-ready-start" to={with_(to, { questions: 'auto' })} aria-label={`开始${episode?.title ?? programme.label}`}>开始盲听</Link>
      <span className="v8-ready-more"><Link className="btn3" to={with_(to, { listen: '1' })}>先只听</Link></span>
    </>} />
}

/** An episode already done: redo its questions, ask for new ones, or read its transcript again. */
function PastReady({ programme, record }: { programme: Programme; record: ListeningRecord }) {
  const repeat = (questions: 'redo' | 'new') => `/listening?${new URLSearchParams({ repeat: record.questionCacheKey!, questions })}`
  return <Ready tags={<span className="v8-tag" data-tone="mauve">{programme.label}{record.level ? ` · ${record.level}` : ''}</span>} title={record.title} titleLang="fr" note={`${dayOf(record.at)}听过`}
    facts={[['上次成绩', `${record.correct} / ${record.total}`], ['播放', record.playCount ? `${record.playCount} 遍` : '—'],
      ['复述', record.retell?.mode === 'skipped' || !record.retell ? '没有复述' : record.retell.mode === 'spoken' ? '口头复述' : '文字复述']]}
    actions={<>
      <Link className="btn3 primary v8-ready-start" to={resultUrl(record.sessionId)}>查看原文复盘</Link>
      {record.questionCacheKey && <span className="v8-ready-more"><Link className="btn3" to={repeat('redo')}>重做这组题</Link><Link className="btn3 quiet" to={repeat('new')}>重出一组新题</Link></span>}
    </>} />
}
