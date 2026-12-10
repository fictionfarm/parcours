import { api } from '@/lib/api'
import { db } from '@/db/db'

let stopActive: (() => void) | undefined
let request: AbortController | undefined
let speechGeneration = 0

export function stopFrenchSpeech() {
  speechGeneration += 1
  request?.abort()
  request = undefined
  stopActive?.()
  stopActive = undefined
}

export function splitFrenchSpeech(text: string, limit = 500): string[] {
  const chunks: string[] = []
  let remaining = text.trim()
  while (remaining.length > limit) {
    const slice = remaining.slice(0, limit + 1)
    const sentences = [...slice.matchAll(/[.!?;]\s+/gu)]
    const last = sentences.at(-1)
    const boundary = last && last.index > limit / 3 ? last.index + 1 : slice.lastIndexOf(' ')
    if (boundary <= 0) throw new Error('朗读中有过长的连续文本，请先分句。')
    chunks.push(remaining.slice(0, boundary).trim())
    remaining = remaining.slice(boundary).trim()
  }
  if (remaining) chunks.push(remaining)
  if (!chunks.length) throw new Error('朗读内容不能为空。')
  return chunks
}

async function playBlob(blob: Blob, onPlaying?: () => void) {
  const url = URL.createObjectURL(blob)
  const audio = new Audio(url)
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      audio.onended = null
      audio.onerror = null
      if (stopActive === stop) stopActive = undefined
      URL.revokeObjectURL(url)
      if (error) reject(error)
      else resolve()
    }
    const stop = () => { audio.pause(); finish() }
    stopActive = stop
    audio.onended = () => finish()
    audio.onerror = () => finish(new Error('本地女声生成成功，但音频播放失败。'))
    void audio.play().then(() => onPlaying?.()).catch((error: unknown) => {
      finish(error instanceof Error ? error : new Error('音频播放失败。'))
    })
  })
}

export async function speakFrench(text: string, speed?: number, onPlaying?: () => void) {
  stopFrenchSpeech()
  const generation = speechGeneration
  const controller = new AbortController()
  request = controller
  try {
    const configuredSpeed = speed ?? (await db.preferences.get('primary'))?.speechSpeed ?? 1
    if (controller.signal.aborted) return
    for (const chunk of splitFrenchSpeech(text)) {
      const blob = await api.frenchSpeech(chunk, configuredSpeed, controller.signal)
      if (generation !== speechGeneration || controller.signal.aborted) return
      await playBlob(blob, onPlaying)
      if (controller.signal.aborted) return
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error
  } finally {
    if (request === controller) request = undefined
  }
}
