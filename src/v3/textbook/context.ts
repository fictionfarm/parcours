import { createContext, useContext } from 'react'
import type { BookProgress, Medium, PageText, Textbook, TextbookPage } from './types'

export interface BookContextValue {
  book: Textbook
  progress?: BookProgress
  progressError?: string
  retryProgress?: () => void
  play: (medium: Medium, trigger: HTMLElement, page?: number) => void
  image: (src: string, title: string, trigger: HTMLElement) => void
  text: (page: TextbookPage) => Promise<PageText>
  view: (page: TextbookPage) => Promise<void>
}
export const BookContext = createContext<BookContextValue | null>(null)
export function useBook() {
  const context = useContext(BookContext)
  if (!context) throw new Error('教材尚未加载。')
  return context
}
