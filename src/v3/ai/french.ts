/* Telling French from Chinese in a message, and splitting a message into blocks (text.tsx renders them). */
export const CJK = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/u
export const CJK_RUNS = /([\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]+)/u
const ACCENTED = /[àâæçéèêëîïôœùûüÿ]/iu
// Words English shares (a, on, me, son, plus…) are left out, so an English line is not taken for French.
const FRENCH_WORDS = new Set(('le la les l un une des du de d au aux et ou est sont être avoir ai avons avez ont je j tu il elle nous vous ils elles ' +
  'ce c cet cette ces se s ne n pas que qu qui quoi où dans sur sous avec pour par sans chez mais donc très bien aussi ' +
  'mon ma mes ton ta tes sa ses notre nos votre vos leur leurs m lui moi toi fait faire va vais peut veut ' +
  'comment pourquoi quand combien bonjour bonsoir merci oui non salut voici voilà parce encore toujours jamais rien').split(' '))
/** Elision (l’, qu’…) and inversion (allez-vous) are French whatever the words. */
const FRENCH_FORMS = /(?:^|[\s(«"“])(?:l|d|j|qu|n|c|s|m|t|jusqu|lorsqu|puisqu)['’]\p{L}|\p{L}-(?:vous|tu|il|elle|nous|ils|elles|je|on|t-il|t-elle)\b/iu

/** A simple guess: accented French letters, or at least two common French words, and no Chinese. */
export function looksFrench(text: string) {
  if (CJK.test(text)) return false
  const words = text.toLowerCase().match(/[a-zàâæçéèêëîïôœùûüÿ]+/gu) ?? []
  if (!words.length) return false
  if (ACCENTED.test(text) || FRENCH_FORMS.test(text)) return true
  return words.length >= 2 && words.filter((word) => FRENCH_WORDS.has(word)).length >= 2
}

const LIST_ITEM = /^\s*(?:[-*•]\s+|(\d+)[.)、]\s*)(.*)$/u
export const strip = (text: string) => text.replace(/\*\*/gu, '')

export type Block = { kind: 'p'; lines: string[] } | { kind: 'ul' | 'ol'; items: string[]; start?: number }

export function blocks(text: string): Block[] {
  const result: Block[] = []
  for (const chunk of text.replace(/\r\n?/gu, '\n').split(/\n\s*\n/u)) {
    let current: Block | undefined
    for (const raw of chunk.split('\n')) {
      if (!raw.trim()) continue
      const item = LIST_ITEM.exec(raw)
      const kind = item ? item[1] ? 'ol' : 'ul' : 'p'
      if (!current || current.kind !== kind) {
        current = kind === 'p' ? { kind, lines: [] } : { kind, items: [], start: item?.[1] ? Number(item[1]) : undefined }
        result.push(current)
      }
      if (current.kind === 'p') current.lines.push(raw.trim())
      else current.items.push((item?.[2] ?? raw).trim())
    }
  }
  return result
}
