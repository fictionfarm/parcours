import { agreeParticiple, conjugate, normalizeAnswer, participle, withSubject } from '@/learn/conjugation.mjs'
import type { BankItem } from './types'
import { gradeAcfleExercise } from '@/learn/acfle.mjs'
import { gradeBookExercise } from '@/learn/books.mjs'

/** The forms the conjugation engine accepts for an item's verb. */
export function engineForms(item: BankItem): string[] {
  const verb = item.verb
  if (!verb) return []
  if (verb.tense === 'infinitif') return [verb.inf]
  if (verb.tense === 'participe passé') {
    return [participle(verb.inf)[0], ...(['m', 'f'] as const).flatMap((gender) => [false, true].map((plural) => agreeParticiple(verb.inf, { gender, plural })))]
  }
  const forms = conjugate(verb.inf, verb.tense, verb.person!, { gender: verb.gender, plural: verb.plural, transitive: verb.transitive })
  return item.type === 'form' && verb.tense !== 'impératif présent' ? forms.map((form) => withSubject(verb.person!, form, { gender: verb.gender })) : forms
}

export function acceptedAnswers(item: BankItem): string[] {
  const forms = item.type === 'choice' ? [] : engineForms(item)
  const subjunctive = item.type === 'form' && (item.verb?.tense === 'subjonctif présent' || item.verb?.tense === 'subjonctif passé')
    ? forms.map((form) => `${/^(?:il|elle)/u.test(form) ? 'qu’' : 'que '}${form}`) : []
  const all = [item.answer, ...item.accept, ...forms, ...subjunctive]
  const seen = new Set<string>()
  return all.filter((value) => {
    const key = normalizeAnswer(value)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const withoutAccents = (value: string) => normalizeAnswer(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/’/gu, '')

export interface Grade {
  correct: boolean
  /** Right letters, wrong accents or apostrophe: worth saying so. */
  nearMiss?: 'accents'
}

export function grade(item: BankItem, response: string): Grade {
  if (item.source === 'books') return gradeBookExercise(item, response)
  if (item.source === 'acfle' && item.origin) return gradeAcfleExercise(item, response)
  if (item.type === 'choice') return { correct: normalizeAnswer(response) === normalizeAnswer(item.answer) }
  const accepted = acceptedAnswers(item)
  const value = normalizeAnswer(response)
  if (accepted.some((answer) => normalizeAnswer(answer) === value)) return { correct: true }
  if (value && accepted.some((answer) => withoutAccents(answer) === withoutAccents(value))) return { correct: false, nearMiss: 'accents' }
  return { correct: false }
}
