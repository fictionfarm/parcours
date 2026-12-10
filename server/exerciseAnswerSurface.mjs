export const QUESTION_BLANK_PATTERN = /(?:_{2,}|\[…\]|\[\.\.\.\])/

export function acceptedAnswerSurfaces(question) {
  const prompt = String(question.prompt ?? '').normalize('NFC').replaceAll('’', "'")
  const blank = QUESTION_BLANK_PATTERN.exec(prompt)
  return [question.answer, ...(question.acceptableAnswers ?? [])].map((value) => {
    const answer = String(value ?? '').normalize('NFC').replaceAll('’', "'")
    return blank
      ? { text: prompt.slice(0, blank.index) + answer + prompt.slice(blank.index + blank[0].length), start: blank.index, end: blank.index + answer.length, prompt }
      : { text: question.type === 'rewrite' ? answer : '', start: 0, end: answer.length, prompt }
  })
}

export function touchesAnswer(match, surface) {
  return match.index < surface.end && match.index + match[0].length > surface.start
}

export function needsElisionCheck(question) {
  for (const surface of acceptedAnswerSurfaces(question)) {
    // JS \b splits accented French words (deuxiè|me, fidè|le). Require a
    // Unicode word start so a word ending is not mistaken for a clitic.
    const unelided = /(?<![\p{L}\p{M}])(je|ne|le|la|de|me|te|se|que)\s+([aeiouàâäéèêëîïôöùûüœæ][\p{L}'-]*)/giu
    for (const match of surface.text.matchAll(unelided)) {
      if (!touchesAnswer(match, surface)) continue
      // OQLF: no elision before onze/oui/ouistiti; optional before ouate.
      // h/y are deliberately outside this vowel-only check: letter alone
      // cannot distinguish h aspiré from h muet or foreign y words.
      if (/^(?:onze|onzième|oui|ouistiti|ouï-dire|ouate)$/iu.test(match[2])) continue
      if (/^(?:le|la)$/iu.test(match[1]) && /^un$/iu.test(match[2])) continue
      return true
    }
  }
  return false
}

// Académie française, décider, senses 3–5:
// https://www.dictionnaire-academie.fr/article/A9D0460
// décider de + infinitive; décider quelqu'un à / se décider à + infinitive.
// Only adjacent, known infinitives are recognized. Inferring an infinitive from
// an -er ending would incorrectly flag words such as hier and hiver.
const decisionForms = String.raw`décid(?:e|es|ons|ez|ent|ais|ait|ions|iez|aient|é(?:e|es|s)?|er(?:ai|as|a|ons|ez|ont|ais|ait|ions|iez|aient)?)`
const knownDecisionInfinitives = [
  'aller', 'arriver', 'attendre', 'acheter', 'commencer', 'consulter', 'continuer',
  'déménager', 'écrire', 'faire', 'finir', 'lire', 'partir', 'prendre', 'rentrer',
  'rester', 'revenir', 'travailler', 'venir', 'vivre',
]

/** A narrow lexical construction check, not a general French grammar parser. */
export function decisionPrepositionIssue(question) {
  const pattern = new RegExp(String.raw`(?<![\p{L}\p{M}])${decisionForms}\s+(?:${knownDecisionInfinitives.join('|')})(?![\p{L}\p{M}])`, 'giu')
  for (const surface of acceptedAnswerSurfaces(question)) {
    for (const match of surface.text.matchAll(pattern)) {
      // Do not reject an unrelated source/instruction or an incorrect distractor.
      // Check only a construction present in an accepted answer or at its edge.
      if (!touchesAnswer(match, surface)) continue
      return '答案回填后，décider 与不定式之间缺少介词；核对 décider de、décider quelqu’un à 或 se décider à 的实际结构'
    }
  }
  return undefined
}
