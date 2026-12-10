import { useEffect, useRef } from 'react'

export function AudioPlayback({ blob, label }: { blob: Blob; label: string }) {
  const audio = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const element = audio.current
    if (!element) return
    const url = URL.createObjectURL(blob)
    element.src = url
    return () => { element.pause(); element.removeAttribute('src'); URL.revokeObjectURL(url) }
  }, [blob])
  return <audio ref={audio} controls preload="metadata" aria-label={label} />
}
