const FRENCH_WORD = /\p{L}+(?:['’-]\p{L}+)*/gu

/**
 * Parcours counts a Unicode letter sequence as one word. Internal straight/curly
 * apostrophes and hyphens remain inside the token: “j'apprends”, “aujourd’hui”
 * and “c'est-à-dire” each count as one. Punctuation and standalone numbers do not.
 */
export function countFrenchWords(text: string): number {
  return text.match(FRENCH_WORD)?.length ?? 0
}
