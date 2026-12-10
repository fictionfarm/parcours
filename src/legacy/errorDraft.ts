import type { ErrorRetestDraft } from '@/types/domain'
import type { ErrorRetestContext } from '@/lib/errorRetestContext'

export function contextualDraft(context: ErrorRetestContext, saved?: ErrorRetestDraft): ErrorRetestDraft {
  if (saved?.roundKey === context.roundKey && saved.contextBinding === context.binding) return saved
  return { version: 1, roundKey: context.roundKey, contextBinding: context.binding, answer: saved?.answer ?? '', status: 'editing', updatedAt: new Date().toISOString() }
}
