import batch01 from '../../content/grammar/batch-01.json' with { type: 'json' }
import batch02 from '../../content/grammar/batch-02.json' with { type: 'json' }
import batch03 from '../../content/grammar/batch-03.json' with { type: 'json' }
import batch04 from '../../content/grammar/batch-04.json' with { type: 'json' }
import prompts from '../../content/mainline/prompts.json' with { type: 'json' }
import { PERSONS, TENSES, conjugate, knownVerbs, participle } from './conjugation.mjs'
import { CONNECTEUR_CHUNKS } from './connecteurChunks.mjs'

/**
 * A conservative check for OCR damage in printed exercise books. It flags a word only on a pattern that
 * normal French does not produce, so it misses many errors (e.g. a word read as another real word) rather
 * than holding back sound sentences. The known-word list comes from Parcours' own authored content.
 */
const strip = (word) => word.normalize('NFD').replace(/\p{M}/gu, '')
const WORD = /[\p{L}\p{N}]+(?:[-][\p{L}\p{N}]+)*/gu
const words = (text) => String(text).toLowerCase().replace(/[’']/gu, ' ').match(WORD) ?? []

function strings(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const entry of value) strings(entry, out)
  else if (value && typeof value === 'object') for (const entry of Object.values(value)) strings(entry, out)
  return out
}

let cached
export function defaultLexicon() {
  if (cached) return cached
  const known = new Set()
  const add = (text) => { for (const word of words(text)) known.add(word) }
  for (const text of strings([batch01, batch02, batch03, batch04, prompts, CONNECTEUR_CHUNKS])) add(text)
  // Accented spellings come from authored sentences only: generated paradigms hold rare forms (plûmes).
  const authored = new Set(known)
  for (const verb of knownVerbs()) {
    add(verb); add(participle(verb)); add(participle(verb, 'présent'))
    for (const tense of TENSES) for (const person of PERSONS) for (const form of conjugate(verb, tense, person)) add(form)
  }
  return (cached = lexicon(known, authored))
}

/** Known words plus their accent-free spellings, for the missing-accent rule. */
export function lexicon(known, authored = known) {
  const bare = new Map()
  for (const word of authored) if (strip(word) !== word) bare.set(strip(word), word)
  return { known, bare }
}

// Glyph confusions typical of print OCR, written as « read → meant ». The first group rarely turns one real
// word into another; the second does (vent/veut, moutons/montons), so it only counts when it yields one of
// the grammar words below, which an exercise sentence is full of.
const CONFUSIONS = [['g', 'q'], ['rn', 'm'], ['cl', 'd']]
const NARROW_CONFUSIONS = [['c', 'e'], ['e', 'c'], ['n', 'u'], ['u', 'n'], ['l', 'i'], ['i', 'l'], ['t', 'l'], ['h', 'b']]
const GRAMMAR_WORDS = new Set(`vous nous une que qui quel quelle quels quelles lequel laquelle lesquels lesquelles dans sous puis plus mais
  beaucoup tout tous toute toutes aussi avec elle elles ils les des est une sur pour par pas cette ces mon ton son leur leurs notre votre nos
  vos très bien comme quand donc car encore toujours souvent jamais rien personne déjà peut faut fait font sont ont avez avons êtes sommes
  suis était avait dont chez depuis pendant vers entre après avant aujourd hui demain hier`.split(/\s+/u).filter(Boolean))
const ORDINAL_OR_UNIT = /^\d+(?:er|re|e|es|ème|èmes|eme|h\d*|km|kg|cm|mm|m|g|l|min|s|ans?|aine)$/u

/** The reason a word looks like OCR damage, or undefined. */
export function suspiciousWord(word, { known, bare } = defaultLexicon()) {
  if (/ù/u.test(word) && word !== 'où') return 'ù'
  if (/\p{L}/u.test(word) && /\d/u.test(word) && !ORDINAL_OR_UNIT.test(word) && !/^[ivxlc]+\d/u.test(word)) return 'digit'
  if (known.has(word) || word.length < 3) return undefined
  // A lost accent inside the word (pere, etes, general); a lost final « é » is left alone, since « marche »
  // and « marché » are both French.
  if (strip(word) === word && bare.has(word)) {
    const accented = [...bare.get(word).normalize('NFC')], letters = [...word]
    const finalE = (at) => accented[at] === 'é' && /^(?:|e|s|es)$/u.test(accented.slice(at + 1).join(''))
    if (accented.length === letters.length && accented.some((char, at) => char !== letters[at] && !finalE(at))) return 'accent'
  }
  if (word.length < 4) return undefined
  for (const [list, narrow] of [[CONFUSIONS, false], [NARROW_CONFUSIONS, true]]) for (const [read, meant] of list) {
    for (let at = word.indexOf(read); at >= 0; at = word.indexOf(read, at + 1)) {
      const candidate = word.slice(0, at) + meant + word.slice(at + read.length)
      if (known.has(candidate) && (!narrow || GRAMMAR_WORDS.has(candidate))) return `${read}→${meant}`
    }
  }
  return undefined
}

/** True when the text holds a word that printed French would not contain. */
export function suspiciousText(text, lexiconValue = defaultLexicon()) {
  if (/(?:^|[\s«"—–-])Mai\s+(?:non|oui|si|je|tu|il|elle|on|nous|vous|ils|elles|c’est|c'est)\b/u.test(String(text))) return true
  return words(text).some((word) => suspiciousWord(word, lexiconValue) !== undefined)
}
