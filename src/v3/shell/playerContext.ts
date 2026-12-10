import { createContext, useContext, useSyncExternalStore } from 'react'
import type { Player } from './player'

export const PlayerContext = createContext<Player | undefined>(undefined)
export function usePlayer() {
  const player = useContext(PlayerContext)
  if (!player) throw new Error('usePlayer requires PlayerProvider')
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot)
  return { player, ...state }
}
