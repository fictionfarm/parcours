import { createBooksCache } from '@/learn/books.mjs'
import { registerUnitExerciseSource } from '@/learn/unitExercises.mjs'
import { booksApi } from '../api'

export const booksCache = createBooksCache()
registerUnitExerciseSource('books', booksCache.provider)
const pending = new Map<string, Promise<void>>()
export function prefetchBooks(book: string, unit: string): Promise<void> {
  if (booksCache.has(book, unit)) return Promise.resolve()
  const key = `${book}:${unit}`
  let request = pending.get(key)
  if (!request) {
    request = booksApi.exercises(book, unit).then((items) => { booksCache.set(book, unit, items) }).finally(() => { pending.delete(key) })
    pending.set(key, request)
  }
  return request
}
