type MacMessage =
  { type: 'saveJSON'; requestId: string; filename: string; contents: string }

export type MacSaveResult =
  | { requestId: string; status: 'saved' }
  | { requestId: string; status: 'cancelled' }
  | { requestId: string; status: 'failed'; message: string }

interface MacMessageHandler {
  postMessage(message: MacMessage): void
}

declare global {
  interface Window {
    __parcoursResolveMacSave?: (result: unknown) => void
    webkit?: {
      messageHandlers?: {
        parcours?: MacMessageHandler
      }
    }
  }
}

const runtimeQuery = new URLSearchParams(window.location.search)

export const isMacApp = runtimeQuery.get('platform') === 'macos'
  || navigator.userAgent.includes('ParcoursMac')

const pendingMacSaves = new Map<string, {
  resolve: (result: MacSaveResult) => void
  reject: (error: Error) => void
  timeout: number
}>()

function installMacSaveResolver(): void {
  if (window.__parcoursResolveMacSave) return
  window.__parcoursResolveMacSave = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return
    const candidate = raw as Partial<MacSaveResult>
    const status = candidate.status
    if (typeof candidate.requestId !== 'string'
      || (status !== 'saved' && status !== 'cancelled' && status !== 'failed')) return
    const pending = pendingMacSaves.get(candidate.requestId)
    if (!pending) return
    pendingMacSaves.delete(candidate.requestId)
    window.clearTimeout(pending.timeout)
    if (status === 'failed') {
      pending.resolve({
        requestId: candidate.requestId,
        status: 'failed',
        message: typeof candidate.message === 'string' && candidate.message
          ? candidate.message
          : 'macOS 未能保存学习档案。',
      })
      return
    }
    pending.resolve({ requestId: candidate.requestId, status })
  }
}

export function requestMacJSONSave(filename: string, contents: string): Promise<MacSaveResult> | undefined {
  const handler = window.webkit?.messageHandlers?.parcours
  if (!isMacApp || !handler) return undefined
  installMacSaveResolver()
  const requestId = crypto.randomUUID()
  return new Promise<MacSaveResult>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      pendingMacSaves.delete(requestId)
      reject(new Error('macOS 保存面板等待超时；学习档案没有重置。'))
    }, 10 * 60 * 1_000)
    pendingMacSaves.set(requestId, { resolve, reject, timeout })
    try {
      handler.postMessage({ type: 'saveJSON', requestId, filename, contents })
    } catch (error) {
      window.clearTimeout(timeout)
      pendingMacSaves.delete(requestId)
      reject(error instanceof Error ? error : new Error('无法打开 macOS 保存面板。'))
    }
  })
}
