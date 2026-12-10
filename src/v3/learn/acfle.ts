import { createAcfleCache } from '@/learn/acfle.mjs'
import { registerUnitExerciseSource } from '@/learn/unitExercises.mjs'
import { acfleApi } from '../api'

export const acfleCache = createAcfleCache()
registerUnitExerciseSource('acfle', acfleCache.provider)
const pending = new Map<string, Promise<void>>()

export function prefetchAcfle(book: string, unit: string): Promise<void> {
  if (acfleCache.has(book, unit)) return Promise.resolve()
  const key = `${book}:${unit}`
  let request = pending.get(key)
  if (!request) {
    request = acfleApi.exercises(book, unit).then((items) => { acfleCache.set(book, unit, items) }).finally(() => { pending.delete(key) })
    pending.set(key, request)
  }
  return request
}
