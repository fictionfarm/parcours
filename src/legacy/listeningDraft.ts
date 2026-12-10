import type { ListeningEpisode } from '@/lib/api'

export type ScaffoldStage = 'gist' | 'segment' | 'microdictation'
export const isScaffoldStage = (value: unknown): value is ScaffoldStage => value === 'gist' || value === 'segment' || value === 'microdictation'
export const isSegmentIndex = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
export const isSavedEpisode = (value: unknown): value is ListeningEpisode | undefined => {
  if (value === undefined) return true
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return ['id', 'title', 'description', 'publishedAt', 'duration', 'pageUrl', 'audioUrl', 'source'].every((key) => typeof candidate[key] === 'string')
}
