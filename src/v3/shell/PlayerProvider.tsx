import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPlayer } from './player'
import { savedPlaybackRate } from './playbackPreference'
import { PlayerContext } from './playerContext'
import { mainlineApi } from '../api'

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [player] = useState(() => createPlayer(document.createElement('audio'), async (input) => {
    await mainlineApi.add({ ...input, type: 'listened', at: new Date().toISOString() })
    window.dispatchEvent(new Event('parcours:learning-changed'))
  }, { rate: savedPlaybackRate() }))
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    player.audio.setAttribute('preload', 'metadata')
    player.audio.setAttribute('aria-hidden', 'true')
    host.current?.append(player.audio)
    const detach = player.attach()
    return () => { detach(); player.audio.remove() }
  }, [player])
  return <PlayerContext.Provider value={player}><div hidden ref={host} data-global-audio="true" />{children}</PlayerContext.Provider>
}
