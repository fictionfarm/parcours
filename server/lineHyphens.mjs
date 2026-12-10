// A hyphen at the end of a printed line is either a break the typesetter added (« tra-\nvail ») or
// part of the word (« peut-\nêtre », « sous-\ntitres »). PDF text and OCR only give us the lines, so
// we decide by rule; nothing here asks a model.
//
// The hyphen stays when:
//  1. the next line starts with a capital, a digit or anything but a lower-case letter
//     (« Jean-\nLuc », « XXe-\n2 »): a typesetter never breaks a word before a capital;
//  2. the word before already has a hyphen (« c'est-à-\ndire », « arc-en-\nciel »): it is a compound;
//  3. the next line is a particle or pronoun joined by a hyphen (« dit-\nil », « peut-\nêtre »,
//     « au-\ndelà »); the short ones that also end plain words (« ci », « ce », « le », « tu »…) only
//     after the words they go with (« celui-\nci » but « mer-\nci », « est-\nce » but « for-\nce »);
//  4. the piece before is a word that French writes with a hyphen after it and that is not the start
//     of a common unhyphenated word (« après-\nmidi », « grand-\nmère », « demi-\nheure »);
//  5. the joined form is a compound in the list below (« hors-\nchamp », « week-\nend »).
// Otherwise it was a line break and the halves are joined without it.
//
// Prefixes such as « contre », « sous », « porte » or « non » are not in rule 4 on purpose: they start
// plain words too (« contrecarrer », « soustraire », « portefeuille », « nonchalant »), so only the
// compounds of rule 5 keep them. A rare compound outside the list loses its hyphen, as it did before.

// Words that follow a hyphen and are never the tail of a broken word on their own.
const AFTER = new Set(['là', 'même', 'mêmes', 'être', 'dessus', 'dessous', 'delà', 'dedans', 'devant', 'derrière',
  't', 'il', 'ils', 'elle', 'elles', 'je', 'moi', 'toi', 'lui', 'nous', 'vous', 'y'])
// Short pronouns that also end plain words (« mer-ci », « for-ce », « bel-le », « vê-tu »): kept only after
// the words they actually go with.
const AFTER_WHEN = new Map([
  ['ci', (head) => !/^(?:mer|ce|voi|sou|adou|éclair|endur|far|raccour|obscur|dur)$/u.test(head)],
  ['ce', (head) => /^(?:est|sont|était|étaient|fut|sera|serait|seront)$/u.test(head)],
  ['on', (head) => /[td]$/u.test(head)],
  ['tu', (head) => /[sx]$/u.test(head)],
  ['le', (head, next) => /[sz]$/u.test(head) || next === '-'],
  ['la', (head, next) => /[sz]$/u.test(head) || next === '-'],
  ['les', (head, next) => /[sz]$/u.test(head) || next === '-'],
  ['en', (head, next) => /[sz]$/u.test(head) || next === '-'],
  ['leur', (head, next) => /[sz]$/u.test(head) || next === '-'],
  ['leurs', (head, next) => /[sz]$/u.test(head) || next === '-'],
])
const BEFORE = new Set([
  'après', 'arc', 'arrière', 'au', 'avant', 'beau', 'belle', 'demi', 'ex', 'grand', 'grande', 'grands', 'grandes',
  'mi', 'peut', 'quasi', 'semi', 'soi', 'vice', 'vis', 'week', 'chef', 'chefs',
])
const COMPOUNDS = new Set([
  'arc-boutant', 'avant-garde', 'avant-première', 'bande-annonce', 'chassé-croisé', 'contre-champ', 'contre-chant',
  'contre-jour', 'contre-plongée', 'contre-pied', 'contre-attaque', 'court-métrage', 'garde-fou', 'hors-champ',
  'hors-jeu', 'hors-série', 'long-métrage', 'moyen-métrage', 'non-lieu', 'non-dit', 'plan-séquence',
  'porte-parole', 'porte-monnaie', 'rendez-vous', 'science-fiction', 'sous-sol', 'sous-titre', 'sous-titré',
  'sous-titrée', 'sous-titrage', 'sous-entendu', 'sous-genre', 'va-et-vient', 'faux-semblant', 'tête-à-tête',
  'voix-off', 'vis-à-vis', 'auto-stop', 'savoir-faire', 'laissez-passer', 'qu’en-dira-t-on',
])

const WORD_BEFORE = /[\p{L}\p{M}'’-]*\p{L}$/u
const WORD_AFTER = /^\p{L}[\p{L}\p{M}]*/u

function bare(word) {
  return word.toLowerCase().replace(/^.*['’]/u, '')
}
function singular(word) {
  return word.replace(/(?<=\p{L}{3})[sx]$/u, '')
}

/** Whether the hyphen ending `before` belongs to the word rather than to the line break. */
export function keepsLineHyphen(before, after) {
  const head = before.replace(/\s*-$/u, '').match(WORD_BEFORE)?.[0] ?? ''
  const rest = after.trimStart()
  const tail = rest.match(WORD_AFTER)?.[0] ?? ''
  if (!head || !tail || !/^\p{Ll}/u.test(tail)) return true
  if (head.includes('-')) return true
  const first = bare(head)
  const second = tail.toLowerCase()
  if (AFTER.has(second) || BEFORE.has(first)) return true
  if (AFTER_WHEN.get(second)?.(first, rest.charAt(tail.length))) return true
  return COMPOUNDS.has(`${first}-${second}`) || COMPOUNDS.has(`${singular(first)}-${singular(second)}`) || COMPOUNDS.has(`${first}-${singular(second)}`)
}

/** Joins two printed lines, dealing with a hyphen at the end of the first one. */
export function joinPrintedLines(before, after) {
  if (!before) return after
  if (!after) return before
  if (!/\p{L}-$/u.test(before) || !/^\p{L}/u.test(after)) return `${before} ${after}`
  return keepsLineHyphen(before, after) ? `${before}${after}` : `${before.slice(0, -1)}${after}`
}

/** The same for a block of text whose lines are still separated by newlines. */
export function joinHyphenatedLines(text) {
  return text.replace(/(?<=\p{L})[ \t]*-[ \t]*\n[ \t]*(?=\p{L})/gu, (match, offset, whole) => {
    const before = `${whole.slice(Math.max(0, offset - 80), offset)}-`
    const after = whole.slice(offset + match.length, offset + match.length + 80)
    return keepsLineHyphen(before, after) ? '-' : ''
  })
}
