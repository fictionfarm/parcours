import { useEffect, useRef, useState } from 'react'
import type { Medium } from './types'
import { assetUrl, mediaLabel } from './model'
import './contents7.css'

export type Overlay = { kind: 'image'; src: string; title: string; trigger: HTMLElement } | { kind: 'video'; medium: Medium; trigger: HTMLElement }

function setSubtitlesMode(player: HTMLVideoElement | null, show: boolean) {
  if (player) for (const track of player.textTracks) track.mode = show ? 'showing' : 'disabled'
}

/** Native modal focus containment, Escape and restoration; positioned over the reading area. */
export function MediaOverlay({ bookId, overlay, onClose }: { bookId: string; overlay: Overlay; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [subtitles, setSubtitles] = useState(false)
  const [error, setError] = useState('')
  const title = overlay.kind === 'image' ? overlay.title : mediaLabel(overlay.medium)
  useEffect(() => {
    const element = dialog.current, player = video.current
    element?.showModal()
    // No default attribute on the track; explicitly hide every available track.
    setSubtitlesMode(player, false)
    return () => { player?.pause(); element?.close(); if (overlay.trigger.isConnected) overlay.trigger.focus({ preventScroll: true }) }
  }, [overlay])
  const applySubtitles = (show: boolean) => {
    setSubtitlesMode(video.current, show)
  }
  return <dialog ref={dialog} className="textbook3-overlay" aria-label={title} onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="textbook3-overlay-content">
      <div className="row3"><strong>{title}</strong>
        {overlay.kind === 'video' && overlay.medium.subtitle && <button type="button" className="btn3" aria-pressed={subtitles} onClick={() => { setSubtitles(!subtitles); applySubtitles(!subtitles) }}>字幕{subtitles ? '：开' : '：关'}</button>}
        <button type="button" className="btn3" autoFocus onClick={onClose}>关闭</button>
      </div>
      {overlay.kind === 'image' ? <img src={overlay.src} alt={overlay.title} onError={() => setError('图片读取失败。')} />
        : <video ref={video} controls autoPlay playsInline src={assetUrl(bookId, 'media', overlay.medium.file)} onError={() => setError('视频读取失败。')}>
          {overlay.medium.subtitle && <track kind="subtitles" srcLang="fr" label="法语" src={assetUrl(bookId, 'media', overlay.medium.subtitle)} onLoad={() => applySubtitles(subtitles)} onError={() => setError('字幕读取失败，仍可播放视频。')} />}
        </video>}
      {error && <p className="error3" role="alert">{error}</p>}
    </div>
  </dialog>
}
