import { createId } from '@/lib/ids'
import { inferErrorCategoryFromText } from '@/lib/learningEvidence'
import type { WritingCorrection } from '@/types/domain'

function normalized(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr')
}

/** Older feedback has no kind. Explicitly optional/correct wording never creates error debt. */
export function writingCorrectionKind(correction: Pick<WritingCorrection, 'kind' | 'explanationZh'>): NonNullable<WritingCorrection['kind']> {
  if (correction.kind === 'expression-suggestion'
    || /可选(?:的)?(?:表达|措辞|论证|风格)?(?:优化|建议|改进)|原(?:表达|句|文)(?:本身)?(?:在)?(?:语法上)?(?:语法)?正确|并非(?:语法|语言)?错误/u.test(correction.explanationZh)) {
    return 'expression-suggestion'
  }
  return 'language-error'
}

export function buildWritingCorrections(
  projectId: string,
  versionId: string | undefined,
  body: string,
  details: Record<string, unknown>,
  createdAt: string,
): WritingCorrection[] {
  if (!Array.isArray(details.corrections)) return []
  const searchableBody = body.toLocaleLowerCase('fr')
  const nextOffset = new Map<string, number>()
  const candidates = details.corrections.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const correction = item as Record<string, unknown>
    const original = typeof correction.original === 'string' ? correction.original.trim() : ''
    const replacement = typeof correction.suggestion === 'string' ? correction.suggestion.trim() : ''
    const explanationZh = typeof correction.reason === 'string' ? correction.reason.trim() : ''
    if (!original || !replacement || !/\p{Script=Han}/u.test(explanationZh)) return []
    if (normalized(original) === normalized(replacement)) return []
    const searchKey = original.toLocaleLowerCase('fr')
    const startOffset = searchableBody.indexOf(searchKey, nextOffset.get(searchKey) ?? 0)
    if (startOffset < 0) return []
    nextOffset.set(searchKey, startOffset + original.length)
    const endOffset = startOffset + original.length
    const kind = writingCorrectionKind({
      kind: correction.kind === 'expression-suggestion' ? 'expression-suggestion' : undefined,
      explanationZh,
    })
    return [{
      id: createId('writing-correction'),
      projectId,
      versionId,
      startOffset,
      endOffset,
      sourceStartOffset: startOffset,
      sourceEndOffset: endOffset,
      original: body.slice(startOffset, endOffset),
      replacement,
      explanationZh,
      kind,
      category: kind === 'language-error' ? inferErrorCategoryFromText(explanationZh, original, replacement) : undefined,
      status: 'pending' as const,
      createdAt,
      updatedAt: createdAt,
    }]
  })

  const selected: WritingCorrection[] = []
  const seen = new Set<string>()
  for (const candidate of candidates.sort((left, right) =>
    (left.endOffset - left.startOffset) - (right.endOffset - right.startOffset)
      || left.startOffset - right.startOffset)) {
    const key = `${candidate.startOffset}:${candidate.endOffset}:${normalized(candidate.replacement)}`
    if (seen.has(key)) continue
    if (selected.some((item) => candidate.startOffset < item.endOffset && candidate.endOffset > item.startOffset)) continue
    seen.add(key)
    selected.push(candidate)
  }
  return selected.sort((left, right) => left.startOffset - right.startOffset)
}

export function applyWritingCorrection(
  body: string,
  correction: Pick<WritingCorrection, 'startOffset' | 'endOffset' | 'original' | 'replacement'>,
): string | undefined {
  const { startOffset, endOffset, original, replacement } = correction
  if (
    startOffset < 0
    || endOffset < startOffset
    || endOffset > body.length
    || body.slice(startOffset, endOffset) !== original
  ) return undefined

  return `${body.slice(0, startOffset)}${replacement}${body.slice(endOffset)}`
}

export function shiftedCorrectionOffsets(
  accepted: Pick<WritingCorrection, 'startOffset' | 'endOffset' | 'original' | 'replacement'>,
  pending: Pick<WritingCorrection, 'startOffset' | 'endOffset'>,
): { startOffset: number; endOffset: number } | undefined {
  if (pending.endOffset <= accepted.startOffset) return { startOffset: pending.startOffset, endOffset: pending.endOffset }
  if (pending.startOffset < accepted.endOffset) return undefined
  const delta = accepted.replacement.length - accepted.original.length
  return {
    startOffset: pending.startOffset + delta,
    endOffset: pending.endOffset + delta,
  }
}
