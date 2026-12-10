import { useRef, useState } from 'react'
interface Draft { text: string; outline: string[]; sessionId: string; startedAt: number }
export function useWritingDraft(key: string) {
  const [initial] = useState(() => {
    const empty: Draft = { text: '', outline: ['', '', '', ''], sessionId: `w-${crypto.randomUUID()}`, startedAt: Date.now() }
    try {
      const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (raw && typeof raw === 'object') {
        const value = raw as Draft
        if (typeof value.text === 'string' && value.text.length <= 6000 && Array.isArray(value.outline) && value.outline.length === 4
          && value.outline.every((v) => typeof v === 'string' && v.length <= 500) && typeof value.sessionId === 'string'
          && Number.isFinite(value.startedAt) && value.startedAt > 0) return { draft: value, error: false }
      }
      return { draft: empty, error: false }
    } catch { return { draft: empty, error: true } }
  })
  const [draft, setDraft] = useState(initial.draft), [error, setError] = useState(initial.error)
  const current = useRef(draft)
  const change = (patch: Partial<Draft>) => {
    current.current = { ...current.current, ...patch }; setDraft(current.current)
    try { sessionStorage.setItem(key, JSON.stringify(current.current)); setError(false) } catch { setError(true) }
  }
  const clear = () => { try { sessionStorage.removeItem(key); setError(false) } catch { setError(true) } }
  return { ...draft, error, clear, setText: (text: string) => change({ text }),
    setOutline: (update: (outline: string[]) => string[]) => change({ outline: update(current.current.outline) }) }
}
