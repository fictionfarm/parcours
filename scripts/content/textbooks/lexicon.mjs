import { readFile } from 'node:fs/promises'
import { digest } from './files.mjs'
export const normalizeWord = (text) => text.normalize('NFC').toLocaleLowerCase('fr').replace(/’/gu, "'")
export const withoutAccents = (text) => normalizeWord(text).normalize('NFD').replace(/\p{M}/gu, '')
export async function loadLexicon(path) {
  if (!path) return { words: null, fingerprint: null }
  const bytes = await readFile(path), lines = bytes.toString('utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u)
  const words = new Set(lines.slice(1).map((l) => normalizeWord(l.split('\t')[0].trim())).filter(Boolean))
  if (!words.size) throw new Error('Lexique 词表为空')
  return { words, fingerprint: digest(bytes) }
}
