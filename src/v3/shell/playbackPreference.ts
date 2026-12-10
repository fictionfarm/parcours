import { PLAYBACK_RATES } from './player'
import { readPreference, savePreference } from './progress'

/** 设置 · 朗读默认速度: the shared player's starting speed, for recordings and read-aloud alike. */
export const PLAYBACK_RATE_KEY = 'parcours.v7.playbackRate'
export type PlaybackRate = (typeof PLAYBACK_RATES)[number]

export function savedPlaybackRate(): PlaybackRate {
  const value = Number(readPreference(PLAYBACK_RATE_KEY))
  return PLAYBACK_RATES.find((rate) => rate === value) ?? 1
}
export function savePlaybackRate(rate: PlaybackRate) {
  savePreference(PLAYBACK_RATE_KEY, String(rate))
}
