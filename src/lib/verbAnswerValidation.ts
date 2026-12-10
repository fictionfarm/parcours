export function normalizeVerbAnswer(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('fr').replace(/[’]/g, "'").replace(/\s+/g, ' ').trim()
}

export function expandVerbFormVariants(value: string): string[] {
  const marker = value.match(/\(([^)]+)\)/)
  if (!marker || marker.index === undefined) return [value]
  const before = value.slice(0, marker.index)
  const after = value.slice(marker.index + marker[0].length)
  return [...expandVerbFormVariants(`${before}${after}`), ...expandVerbFormVariants(`${before}${marker[1]}${after}`)]
}

function personSubjects(person: string) {
  if (person === 'il/elle/on') return ['il', 'elle', 'on']
  if (person === 'ils/elles') return ['ils', 'elles']
  if (['je', 'tu', 'nous', 'vous'].includes(person)) return [person]
  return []
}

function startsWithVowelSound(value: string) {
  return /^[aeiouyhàâäéèêëîïôöùûü]/i.test(value)
}

export function acceptedVerbAnswers(expected: string, person: string, tense: string): string[] {
  const variants = expandVerbFormVariants(expected).map(normalizeVerbAnswer)
  if (tense.startsWith('impératif') || person === 'forme') return [...new Set(variants)]
  const answers = new Set(variants)
  for (const variant of variants) {
    for (const subject of personSubjects(person)) {
      answers.add(subject === 'je' && startsWithVowelSound(variant) ? `j'${variant}` : `${subject} ${variant}`)
      if (tense.startsWith('subjonctif')) {
        if (subject === 'je' && startsWithVowelSound(variant)) answers.add(`que j'${variant}`)
        else if (['il', 'elle', 'on', 'ils', 'elles'].includes(subject)) answers.add(`qu'${subject} ${variant}`)
        else answers.add(`que ${subject} ${variant}`)
      }
    }
  }
  return [...answers]
}

export function isVerbAnswerCorrect(answer: string, expected: string, person: string, tense: string) {
  return acceptedVerbAnswers(expected, person, tense).includes(normalizeVerbAnswer(answer))
}
