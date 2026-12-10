import { useEffect, useId, useRef } from 'react'
import type { Medium } from './types'
import { assetUrl, mediaLabel, playbackKey } from './model'
import { usePlayer } from '../shell/playerContext'

/** The book layout stays mounted across pages; the actual player lives in the shell. */
export function AudioBar({ bookId, medium, page, onClose }: { bookId: string; medium: Medium; page?: number; onClose: () => void }) {
  const { player } = usePlayer()
  const owner = useId()
  const close = useRef(onClose)
  const sessionId = useRef(`audio-${crypto.randomUUID()}`)
  useEffect(() => { close.current = onClose }, [onClose])
  const src = assetUrl(bookId, 'media', medium.file)
  const title = mediaLabel(medium)
  useEffect(() => {
    void player.play({ src, title, subtitle: page == null ? undefined : `p.${page}`, key: owner, onClose: () => close.current(),
      sessionId: sessionId.current, sourceRef: { kind: 'textbook', id: bookId, label: bookId, media: medium.id, ...(page == null ? {} : { page }), ...(medium.unit == null ? {} : { unit: medium.unit }) } })
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || player.getSnapshot().source?.key !== owner) return
      const action = playbackKey(event)
      if (!action) return
      event.preventDefault()
      if (action === 'toggle') player.toggle()
      else player.skip(action === 'back' ? -10 : 10)
    }
    document.addEventListener('keydown', key)
    return () => { player.release(owner); document.removeEventListener('keydown', key) }
  }, [player, owner, src, title, page, bookId, medium.id, medium.unit])
  return null
}
