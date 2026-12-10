/** The name a textbook goes by everywhere it is listed (书架, 课本, 盲听): its source label (« L'atelier B1 »),
    not the file's own title (« L'atelier niv B1 éd2020 Livre Numérique interactif élève »). */
export function textbookTitle(book) {
  const label = typeof book?.sourceRef?.label === 'string' ? book.sourceRef.label.trim() : ''
  return label || book?.title || book?.id || ''
}
