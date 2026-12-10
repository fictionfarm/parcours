import { conjugate, isKnownVerb, participle, PERSONS, SIMPLE_TENSES } from '@/learn/conjugation.mjs'

/* Which words of a paragraph get a dotted underline: the ones already kept in the vocabulary
   library (and so, among them, the ones in review). Everything here is local string matching on
   what is already stored; nothing is asked of a model or a server. */

export interface DottedEntry {
  /** What a match is reported as (the word's id). */
  key: string
  lemma: string
  /** The forms it was met in, as they were written. */
  forms?: string[]
  verb?: boolean
}
export interface DottedMatch { start: number; end: number; key: string }
export interface DottedIndex { byFirst: Map<string, { tokens: string[]; key: string }[]> }

const TOKEN = /[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*/gu
const fold = (value: string) => value.toLowerCase().normalize('NFC')
const tokensOf = (value: string): string[] => [...(fold(value).match(TOKEN) ?? [])]

/** Words that hold a sentence together rather than carry meaning; on their own they are never dotted. */
const FUNCTION_WORDS = new Set(('le la les l un une des du de d au aux à a et ou où mais donc or ni car que qu qui quoi dont ce cet cette ces c ça cela ceci '
  + 'je j tu il elle on nous vous ils elles me m te t se s lui leur leurs y en mon ma mes ton ta tes son sa ses notre nos votre vos '
  + 'ne n pas plus si dans sur sous par pour avec sans chez vers entre comme très bien est sont était être avoir ai as avons avez ont été eu '
  + 'suis es sommes êtes tout tous toute toutes même aussi puis').split(' '))
const ARTICLE = /^(?:l[’']|(?:le|la|les|un|une|des|du)\s+)/iu
const REFLEXIVE = /^(?:s[’']|se\s+)/iu
/** An elided word in front (d’aborder, qu’il, l’homme): the text may say it without the prefix, or with another. */
const ELIDED = /^(?:[ldjmtsnc]|qu|jusqu|lorsqu|puisqu)[’']\s*/iu

/** The few written shapes a noun or adjective takes: plural, feminine. */
function nominalShapes(word: string) {
  const shapes = [word, `${word}s`, `${word}e`, `${word}es`, `${word}x`]
  if (word.endsWith('al')) shapes.push(`${word.slice(0, -2)}aux`)
  if (word.endsWith('eux')) shapes.push(`${word.slice(0, -1)}se`, `${word.slice(0, -1)}ses`)
  if (word.endsWith('er')) shapes.push(`${word.slice(0, -2)}ère`, `${word.slice(0, -2)}ères`)
  if (word.endsWith('if')) shapes.push(`${word.slice(0, -1)}ve`, `${word.slice(0, -1)}ves`)
  return shapes
}

function verbShapes(infinitive: string) {
  const shapes = new Set<string>([infinitive])
  for (const tense of SIMPLE_TENSES) for (const person of PERSONS) for (const form of conjugate(infinitive, tense, person)) shapes.add(fold(form))
  for (const kind of ['passé', 'présent'] as const) for (const form of participle(infinitive, kind)) {
    shapes.add(fold(form))
    if (kind === 'passé') for (const ending of ['e', 's', 'es']) shapes.add(fold(form) + ending)
  }
  return [...shapes].filter((shape) => !shape.includes(' '))
}

export function buildDotted(entries: DottedEntry[]): DottedIndex {
  const byFirst = new Map<string, { tokens: string[]; key: string }[]>()
  const seen = new Set<string>()
  const add = (tokens: string[], key: string) => {
    if (tokens.length === 0 || tokens.length === 1 && (FUNCTION_WORDS.has(tokens[0]) || tokens[0].length < 2)) return
    const id = `${key}\u0000${tokens.join(' ')}`
    if (seen.has(id)) return
    seen.add(id)
    byFirst.set(tokens[0], [...(byFirst.get(tokens[0]) ?? []), { tokens, key }])
  }
  for (const entry of entries) {
    const bare = fold(entry.lemma).replace(ARTICLE, '').replace(ELIDED, '').trim()
    const base = bare.replace(REFLEXIVE, '').trim()
    const lemma = tokensOf(base)
    const single = lemma[0]
    if (single === undefined) continue
    if (lemma.length > 1) add(tokensOf(bare), entry.key)
    else if (entry.verb && isKnownVerb(single)) for (const shape of verbShapes(single)) add([shape], entry.key)
    else for (const shape of nominalShapes(single)) add([shape], entry.key)
    add(lemma, entry.key)
    for (const form of entry.forms ?? []) {
      const tokens = tokensOf(fold(form).trim().replace(ELIDED, ''))
      // A stored form is a word or a short phrase; a whole sentence kept as a « form » is not a word to dot.
      if (tokens.length > 0 && tokens.length <= 4) add(tokens, entry.key)
    }
  }
  return { byFirst }
}

/** Between two tokens of one phrase there may only be a space, an apostrophe or a hyphen. */
const JOIN = /^[\s’'-]*$/u

/** `text` lower-cased and composed (NFC), with where each of its letters came from in `text`: a PDF
    or OCR text may spell « é » as « e » and a combining accent, which composes to one letter. */
function foldWithOffsets(text: string) {
  let folded = ''
  const from: number[] = [], to: number[] = []
  for (const cluster of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const part = fold(cluster[0])
    for (let i = 0; i < part.length; i++) { from.push(cluster.index); to.push(cluster.index + cluster[0].length) }
    folded += part
  }
  return { folded, from, to }
}

/** The dotted words of one paragraph: the first place each kept word appears, longest match first. */
export function dottedIn(text: string, index: DottedIndex): DottedMatch[] {
  if (index.byFirst.size === 0) return []
  // Matching runs on the folded text; every offset reported is the original text's.
  const { folded, from, to } = foldWithOffsets(text)
  const tokens = [...folded.matchAll(TOKEN)].map((match) => ({ text: match[0], at: match.index, start: from[match.index], end: to[match.index + match[0].length - 1] }))
  const found: DottedMatch[] = []
  const used = new Set<string>()
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]
    // « regarde-t-il » is looked up whole, then by its first part.
    const head = token.text.includes('-') ? token.text.slice(0, token.text.indexOf('-')) : undefined
    let best: { key: string; end: number; span: number } | undefined
    for (const [first, partial] of [[token.text, false], ...(head ? [[head, true] as const] : [])] as [string, boolean][]) {
      for (const candidate of index.byFirst.get(first) ?? []) {
        if (partial && candidate.tokens.length > 1) continue
        let fits = at + candidate.tokens.length <= tokens.length
        for (let step = 1; fits && step < candidate.tokens.length; step++)
          fits = tokens[at + step].text === candidate.tokens[step] && JOIN.test(text.slice(tokens[at + step - 1].end, tokens[at + step].start))
        if (!fits) continue
        const end = partial ? to[token.at + first.length - 1] : tokens[at + candidate.tokens.length - 1].end
        if (!best || candidate.tokens.length > best.span) best = { key: candidate.key, end, span: candidate.tokens.length }
      }
      if (best) break
    }
    if (!best) continue
    if (!used.has(best.key)) { used.add(best.key); found.push({ start: token.start, end: best.end, key: best.key }) }
    at += best.span - 1
  }
  return found
}
