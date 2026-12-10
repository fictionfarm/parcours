import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { Pause, Play, X } from '@phosphor-icons/react'
import { clockTime } from '../textbook/model'
import { usePlayer } from './playerContext'
import type { AudioSource } from './player'
import '../pages/pages7.css'

/* The player (UI v7). The toolbar shows one capsule that is itself the progress
   bar: it fills from the left as the track plays. Clicking the title opens the controls
   underneath, grown out of the capsule. Playback is the shell's player (player.ts), unchanged.
   Styles: the Player section of src/v3/pages/pages7.css. */

const clock = (seconds: number) => clockTime(Math.max(0, seconds))

/** A circular arrow with "10" inside, like the system's skip glyphs. */
function SkipIcon({ back }: { back?: boolean }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <g transform={back ? 'matrix(-1 0 0 1 24 0)' : undefined}><path d="M20.5 12A8.5 8.5 0 1 1 12 3.5" /><path d="M10.4 1.2 12.8 3.5 10.4 5.8" /></g>
    <text x="12" y="15" textAnchor="middle" fontSize="7.5" fontWeight="600" fill="currentColor" stroke="none">10</text>
  </svg>
}
type Playback = ReturnType<typeof usePlayer>

function LoadedPlayer({ playback, source }: { playback: Playback; source: AudioSource }) {
  const { player, status, time, duration, rate, error, progressError, playBlocked } = playback
  const [open, setOpen] = useState(false)
  const host = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const active = status === 'playing' || status === 'buffering'
  const label = active ? '暂停' : status === 'error' ? '重试播放' : status === 'ended' ? '再播放一次'
    : status === 'paused' && source.playLabel ? '继续播放' : source.playLabel ?? '播放'
  const played = duration ? Math.min(1, time / duration) : 0
  const locked = !duration || source.examMode
  const close = () => { setOpen(false); trigger.current?.focus() }

  useEffect(() => {
    if (!open) return
    // Start on the progress bar (or play), not on the close button in the panel's corner. When
    // both are locked (a mock exam), focus the panel itself, as the v6 player did.
    const first = panel.current?.querySelector<HTMLElement>('.rd-scrub:not(:disabled), .rd-transport-play:not(:disabled)')
    ;(first ?? panel.current)?.focus()
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !host.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  const playButton = (big: boolean) => <button id={big ? undefined : 'global-play'} type="button" className={big ? 'rd-transport-play' : 'rd-play'}
    disabled={playBlocked} onClick={player.toggle} data-motion-play={active ? 'pause' : 'play'} aria-label={label} title={label}
    aria-describedby={`${id}-status${playBlocked ? ` ${id}-blocked` : ''}`}>
    {active ? <Pause size={big ? 20 : 14} weight="fill" aria-hidden="true" /> : <Play size={big ? 20 : 14} weight="fill" aria-hidden="true" />}
  </button>

  return <section className="rd-player" aria-label="音频播放" ref={host} data-open={open || undefined} style={{ '--played': played } as CSSProperties}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={(event) => { if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }}>
    <div className="rd-capsule">
      <span className="rd-capsule-fill" aria-hidden="true" />
      {playButton(false)}
      <button type="button" className="rd-title" ref={trigger} aria-haspopup="dialog" aria-expanded={open} aria-controls={`${id}-controls`}
        aria-label={`音频控制 · ${source.title}`} onClick={() => setOpen(!open)}>
        <span className="rd-name">{source.title}</span>
        {source.subtitle && <span className="rd-sub">{source.subtitle}</span>}
      </button>
      <span className="rd-time" aria-hidden="true">{duration ? `−${clock(duration - time)}` : ''}</span>
    </div>
    <p id={`${id}-status`} className="sr-only" role="status">{status === 'loading' || status === 'buffering' ? '正在加载音频…'
      : status === 'playing' ? '正在播放' : status === 'ended' ? '播放结束' : status === 'paused' ? '已暂停' : status === 'error' ? '播放失败' : '音频已就绪'}</p>
    <div className="rd-drop">
    {/* Why play is off is a hint: it shows while the pointer or the keyboard is on the player, so it does not sit on the page's own buttons. */}
    {playBlocked && <div className="rd-notices rd-notices-hint">
      <p id={`${id}-blocked`} role="status">{source.examMode ? '模拟考已暂停或本段播放次数已用完' : '交卷后可以继续听'}</p>
    </div>}
    {(error || progressError) && <div className="rd-notices">
      {error && <p role="alert">{error}</p>}
      {progressError && <p role="alert">{progressError} <button type="button" onClick={() => void player.retryProgress()}>重试保存</button></p>}
    </div>}
    <div id={`${id}-controls`} className="rd-panel" role="dialog" aria-label="音频控制" hidden={!open} ref={panel} tabIndex={-1} data-motion-panel>
      <div className="rd-panel-head">
        <p className="rd-panel-title"><span>{source.title}</span>{source.subtitle && <span className="rd-sub">{source.subtitle}</span>}</p>
        {source.onClose && <button type="button" className="rd-icon" aria-label="关闭音频" title="关闭音频" onClick={source.onClose}><X size={14} weight="bold" aria-hidden="true" /></button>}
      </div>
      <input className="rd-scrub" aria-label="播放进度" type="range" min={0} max={duration || 1} step={0.1} value={Math.min(time, duration)} disabled={locked}
        aria-valuetext={duration ? `${clock(time)} / ${clock(duration)}` : '正在读取音频时长'} onChange={(event) => player.seek(Number(event.target.value))} />
      <div className="rd-times" aria-hidden="true"><span>{clock(time)}</span><span>{duration ? `−${clock(duration - time)}` : ''}</span></div>
      <div className="rd-transport">
        <button type="button" className="rd-skip" aria-label="后退 10 秒" title="后退 10 秒" disabled={locked} onClick={() => player.skip(-10)}>
          <SkipIcon back />
        </button>
        {playButton(true)}
        <button type="button" className="rd-skip" aria-label="前进 10 秒" title="前进 10 秒" disabled={locked} onClick={() => player.skip(10)}>
          <SkipIcon />
        </button>
      </div>
      <div className="rd-speed" role="group" aria-label="语速">
        {[0.75, 1, 1.25].map((speed) => <button key={speed} type="button" disabled={source.examMode} aria-pressed={rate === speed}
          onClick={() => player.setRate(speed)}>{speed === 1 ? '1×' : `${speed}×`}</button>)}
      </div>
      {source.examMode && <p className="rd-note">模拟考 · 不能拖动</p>}
    </div>
    </div>
  </section>
}

export function PlayerPanel() {
  const playback = usePlayer()
  if (playback.source) return <LoadedPlayer key={`${playback.source.key ?? ''}:${playback.source.src}`} playback={playback} source={playback.source} />
  // A failed progress write still needs a retry after its track has been closed.
  return playback.progressError ? <section className="rd-player" aria-label="音频播放"><div className="rd-notices">
    <p role="alert">{playback.progressError} <button type="button" onClick={() => void playback.player.retryProgress()}>重试保存</button></p>
  </div></section> : null
}
