import { checkBookFile } from '../learn/uploadedBooks'

/* What the AI page's file card takes (FileCard.tsx). */
export type MakeKind = 'magazine' | 'literature'
export const FILE_ACCEPT = '.pdf,.epub,application/pdf,application/epub+zip'

/** The file types this card takes; anything else (a textbook is never made here) is refused before import. */
export function refusalOf(file: File) {
  if (!/\.(?:pdf|epub)$/iu.test(file.name)) return '这里只接受 PDF 和 EPUB 文件。'
  return checkBookFile(file, 'literature')
}
