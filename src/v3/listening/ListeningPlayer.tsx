import { useEffect, useId, useRef } from 'react'
import { usePlayer } from '../shell/playerContext'
import type { SourceRef } from '@/learn/sourceRef.mjs'
import type { PlaybackBudget } from '../shell/player'

/** Pass ownership stays on the page; only the shell owns the media element. */
export function ListeningPlayer({ src, pass, active, onStarted, onEnded, sourceRef, sessionId, budget }: {
  src: string; pass: 'first' | 'replay' | 'result' | 'listen'; active: boolean; onStarted: () => void; onEnded: () => void
  sourceRef?: SourceRef; sessionId?: string; budget: PlaybackBudget
}) {
  const { player } = usePlayer()
  const owner = useId()
  const callbacks = useRef({ onStarted, onEnded })
  useEffect(() => { callbacks.current = { onStarted, onEnded } }, [onStarted, onEnded])
  useEffect(() => {
    if (!active) return
    player.load({ src, key: owner, title: '盲听材料', errorMessage: '音频暂时播放不了，请重试播放。',
      sourceRef, sessionId, playbackBudget: budget,
      onStarted: () => callbacks.current.onStarted(), onEnded: () => callbacks.current.onEnded() })
    return () => player.release(owner)
  }, [player, owner, src, active, sourceRef, sessionId, budget])
  useEffect(() => {
    if (!active) return
    player.describe(owner, { subtitle: pass === 'listen' ? '只听' : pass === 'first' ? '盲听' : pass === 'replay' ? '重听与交卷' : '对照原文', playLabel: pass === 'listen' ? '播放音频' : pass === 'first' ? '播放第一遍' : '再听一遍' })
    if (pass === 'replay' || pass === 'result') player.restart(owner)
    player.refreshBudget()
  }, [player, owner, pass, active])
  useEffect(() => { player.refreshBudget() }, [player, budget.limit])
  // The toolbar's player is the control; the page adds no pointer to it.
  return null
}
