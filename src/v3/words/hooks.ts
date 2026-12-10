import { useEffect, useRef, useState } from 'react'
import type { WordRecord } from '@/learn/words.mjs'
import { frhelperApi, wordsApi } from '../api'
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : '操作没有完成，请重试。'

export function useWords() {
  const [words, setWords] = useState<WordRecord[]>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    const refresh = () => setRevision((value) => value + 1)
    window.addEventListener('parcours:words-changed', refresh)
    wordsApi.list().then((value) => { if (active) { setWords(value); setError('') } }).catch((reason: unknown) => { if (active) setError(errorMessage(reason)) })
    return () => { active = false; window.removeEventListener('parcours:words-changed', refresh) }
  }, [revision])
  return { words, error, reload: () => setRevision((value) => value + 1) }
}
export function useFrhelper() {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    let active = true
    frhelperApi.status().then((status) => { if (active) setAvailable(status.available) }).catch(() => {})
    return () => { active = false }
  }, [])
  return available
}

/** New reference pages start at their title, including hash-router detail changes. */
export function useLibraryTitle(key = '') {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const title = heading.current ?? document.querySelector<HTMLElement>('.page3 h1[data-library-title]')
    title?.focus({ preventScroll: true })
    const main = document.getElementById('main-content')
    if (main) main.scrollTop = 0
  }, [key])
  return heading
}
