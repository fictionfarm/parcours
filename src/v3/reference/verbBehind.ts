import { analyzeForm, isKnownVerb, knownVerbs } from '@/learn/conjugation.mjs'

const REFLEXIVE = /^(?:s[’']|se\s+)/u

/** The infinitive behind what was typed or picked in a text: an infinitive as it is, a conjugated
    form through the verbs Parcours can conjugate. Local string work only. */
export function verbBehind(text: string): string | undefined {
  const typed = text.trim().toLowerCase().replace(/^(?:je|j[’']|tu|il|elle|on|nous|vous|ils|elles)\s*/u, '').replace(/^(?:ne|n[’'])\s*/u, '').replace(REFLEXIVE, '')
    .replace(/^(?:me|m[’']|te|t[’']|nous|vous)\s+/u, '').replace(/[.,;:!?…»”"]+$/u, '').trim()
  if (!typed || /\s/u.test(typed)) return undefined
  const word = typed.split('-')[0]
  if (isKnownVerb(word) && /(?:er|ir|re)$/u.test(word)) return word
  const listed = knownVerbs().map((verb) => verb.replace(REFLEXIVE, '')).find((verb) => analyzeForm(word, verb).length > 0)
  if (listed) return listed
  // A regular -er verb outside the list, only from endings a noun rarely has (« lumière » is not « lumièrer »).
  const ending = /(?:aient|ait|iez|erai|eras|erons|erez|eront|èrent)$/u.exec(word)?.[0]
  if (ending && word.length - ending.length >= 3) {
    const stem = word.slice(0, -ending.length)
    const candidate = `${stem}er`
    if (isKnownVerb(candidate) && analyzeForm(word, candidate).length > 0) return candidate
  }
  return undefined
}
