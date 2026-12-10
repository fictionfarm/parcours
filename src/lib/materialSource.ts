import type { MaterialBlock, MaterialLesson } from '@/types/materialLesson'

export function materialSourceLocation(block: MaterialBlock | undefined) {
  return block?.page !== undefined ? `PDF 第 ${block.page} 页` : block?.sourceLabel ?? '原文段落'
}

export function materialSourceUrl(lesson: MaterialLesson, block: MaterialBlock) {
  const params = new URLSearchParams({ reader: lesson.source.resourceId })
  if (block.page !== undefined) params.set('pdfPage', String(block.page))
  else if (block.textAnchor) params.set('textAnchor', block.textAnchor)
  return `/#/resources?${params}`
}
