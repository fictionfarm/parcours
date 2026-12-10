import type { LevelProgress } from './types'
export function levelLine(progress?: LevelProgress) {
  if (!progress?.completed) return '还没做过模拟考'
  const date = progress.passedAt ? new Date(progress.passedAt) : null
  const day = date ? `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` : ''
  return `模拟考 ${progress.completed} 套 · ${progress.bestTotal === null ? '待自评' : `最好 ${progress.bestTotal}/100`}${day ? ` · 已于 ${day} 通过` : ''}`
}
