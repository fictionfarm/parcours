import { isKnownVerb } from '@/learn/conjugation.mjs'
import { normalizeLemma, type WordRecord } from '@/learn/words.mjs'
import type { SourceRef } from '@/learn/sourceRef.mjs'
import { sourceReaderPath } from '../examples/anchors'

const VERB_POS = /动词|^v\./u
/** A recorded part of speech decides; only entries without one fall back to the -er spelling check (acier is a noun). */
export function isVocabularyVerb(word: Pick<WordRecord, 'lemma' | 'partOfSpeech'>) {
  return word.partOfSpeech ? VERB_POS.test(word.partOfSpeech) : isKnownVerb(word.lemma)
}
/** Vocabulary verbs Parcours can also conjugate, for the verb library and its links. */
export function isConjugatableVocabularyVerb(word: Pick<WordRecord, 'lemma' | 'partOfSpeech'>) {
  return isVocabularyVerb(word) && isKnownVerb(word.lemma)
}

export function filterWords(words: WordRecord[], search: string, filter: string, starred: boolean, sort: string) {
  const query = normalizeLemma(search)
  return words.filter((word) => {
    if (starred && !word.starred) return false
    if (query && !normalizeLemma([word.lemma, word.meaningZh, ...word.forms.map((form) => form.form)].join(' ')).includes(query)) return false
    return filter === 'all' || filter === 'verb' && isVocabularyVerb(word)
      || filter === 'noun' && /名词|^n\./u.test(word.partOfSpeech) || filter === 'phrase' && word.kind === 'phrase'
      || filter === 'zh' && word.kind === 'zh'
  }).sort((a, b) => sort === 'alphabetical' ? a.lemma.localeCompare(b.lemma, 'fr', { numeric: true }) : b.createdAt.localeCompare(a.createdAt))
}

/** Selection is an identity, so resizing or sorting never opens a different word. */
export function wordPage(words: WordRecord[], selectedId: string | undefined, pageSize: number) {
  const size = Math.max(1, Math.floor(pageSize))
  const index = Math.max(0, words.findIndex((word) => word.id === selectedId))
  const page = Math.floor(index / size) + 1, start = (page - 1) * size
  return { index, page, pages: Math.max(1, Math.ceil(words.length / size)), start, items: words.slice(start, start + size), selected: words[index] }
}

export function moveWord(index: number, key: string, count: number, pageSize: number) {
  const requested = key === 'Home' ? 0 : key === 'End' ? count - 1 : index + ({ ArrowDown: 1, ArrowUp: -1, PageDown: pageSize, PageUp: -pageSize }[key] ?? 0)
  return Math.max(0, Math.min(count - 1, requested))
}

/** 查看出处: the same reader an example goes back to (examples/anchors.ts), at the paragraph (0-based) it was met in. */
export function wordSourceUrl(ref?: SourceRef) {
  if (!ref) return undefined
  const base = sourceReaderPath(ref)
  return base && ref.paragraph !== undefined ? `${base}?paragraph=${ref.paragraph}` : base
}
