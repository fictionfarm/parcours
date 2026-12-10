import { Link, Navigate, useParams } from 'react-router-dom'
import { usePlayer } from '../shell/playerContext'
import { EDITO_BOOK_NAMES, editoCollection, editoDictationUrl, editoDocumentUrl, editoTrackLabel, isEditoKind, useEditoFeed, type EditoKind } from './api'
import { noModel } from './noModel'
import '../pages/tools7.css'
import '../textbook/contents7.css'
import './edito.css'

/* 课本 › Édito B2 (学生用书 or 练习册): the PDF as WebKit shows it, and the book's tracks beside it.
   No reading tools on this page: nothing here can send the book's text anywhere (noModel.ts). */
export function EditoBookPage() {
  const { kind } = useParams()
  if (!isEditoKind(kind)) return <Navigate to="/library/textbooks" replace />
  return <EditoBook key={kind} kind={kind} />
}

function EditoBook({ kind }: { kind: EditoKind }) {
  const { feed, failed } = useEditoFeed()
  const { player, source, status } = usePlayer()
  const collection = editoCollection(feed, kind)
  const episodes = collection?.episodes ?? []
  const name = EDITO_BOOK_NAMES[kind]
  return <div className="page3 page5-fixed rd-tool c7 edito3" {...noModel}>
    <div className="rd-bar">
      <h1 className="c7-title">{name}</h1>
      <span className="rd-bar-space" />
      {episodes.length > 0 && <span className="rd-bar-note">{episodes.length} 条音轨</span>}
    </div>
    {failed && <p className="error3" role="alert">本机的 Édito 资料暂时读不到。</p>}
    <div className="rd-split rd-split-wide-first">
      <section className="edito3-pdf surface" aria-label="PDF">
        {!feed ? !failed && <p className="rd-empty" role="status">正在读取…</p>
          : feed.documents[kind] ? <iframe title={`${name} PDF`} src={editoDocumentUrl(kind)} />
            : <p className="rd-empty">这台 Mac 上没有这本书的 PDF。</p>}
      </section>
      <nav className="rd-index" aria-label="音轨">
        {feed && episodes.length === 0 && <p className="rd-empty">没有音轨</p>}
        <ul>{episodes.map((episode) => {
          const key = `edito:${episode.id}`, label = editoTrackLabel(episode, kind)
          const current = source?.key === key
          return <li key={episode.id} className="rd-row-pair">
            <button type="button" className="rd-row" aria-pressed={current} title={episode.pageLabel}
              aria-label={`${current && status === 'playing' ? '正在播放' : '播放'} ${label}`}
              onClick={() => { if (current) player.toggle(); else void player.play({ src: episode.audioUrl, key, title: label, subtitle: name }) }}>
              <span>{label}</span>{episode.pageLabel.startsWith('教材第') && <small>{episode.pageLabel.replace(/^教材第 (\d+) 页$/u, 'p.$1')}</small>}
            </button>
            <Link className="rd-result" to={editoDictationUrl(kind, episode.trackNumber)} aria-label={`听写 ${label}`}>听写</Link>
          </li>
        })}</ul>
      </nav>
    </div>
  </div>
}
