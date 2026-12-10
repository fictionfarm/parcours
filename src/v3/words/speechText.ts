import { conjugate, PERSONS, type Tense } from '@/learn/conjugation.mjs'

const aspiratedH = /^(haïr|haleter|hacher|harceler|hausser|heurter|hurler|hâter|hisser|hanter|happer|huer|héler)$/u
export function conjugationSpeech(verb: string, tense: Tense, person: string, form: string) {
  // Imperatives already contain their complements; they have no subject.
  if (tense === 'impératif présent') return form
  const vowel = /^[aeiouyàâäéèêëîïôöùûüœæ]/iu.test(form) || /^h/iu.test(form) && !aspiratedH.test(verb)
  return person === 'je' && vowel ? `j'${form}` : `${person} ${form}`
}
export function tenseSpeech(verb: string, tense: Tense) {
  return PERSONS.flatMap((person) => conjugate(verb, tense, person).map((form) => conjugationSpeech(verb, tense, person, form))).join('. ')
}
