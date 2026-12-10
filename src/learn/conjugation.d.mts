export type Person = 'je' | 'tu' | 'il' | 'nous' | 'vous' | 'ils'
export type SimpleTense = 'présent' | 'imparfait' | 'passé simple' | 'futur simple' | 'conditionnel présent' | 'subjonctif présent'
export type CompoundTense = 'passé composé' | 'plus-que-parfait' | 'futur antérieur' | 'conditionnel passé' | 'subjonctif passé'
export type Tense = SimpleTense | CompoundTense | 'impératif présent' | 'futur proche' | 'passé récent'

export interface ConjugationOptions {
  gender?: 'm' | 'f'
  plural?: boolean
  transitive?: boolean
}

export const PERSONS: Person[]
export const SIMPLE_TENSES: SimpleTense[]
export const COMPOUND_TENSES: Record<CompoundTense, SimpleTense>
export const TENSES: Tense[]

export function knownVerbs(): string[]
export const PRONOMINAL_LEMMAS: Record<string, string>
export function listedVerbs(): string[]
export function isKnownVerb(infinitive: string): boolean
/** Tests a normalized base infinitive's spelling, independently of built-in models. */
export function hasRegularErSpelling(base: string): boolean
export function verbSource(infinitive: string): 'model' | 'regular-er' | null
export interface FormAnalysis { tense: Tense | 'infinitif' | 'participe passé' | 'participe présent'; person: Person | null; gender?: 'm' | 'f'; plural?: boolean }
export function analyzeForm(form: string, lemma: string): FormAnalysis[]
export function auxiliary(infinitive: string, options?: { transitive?: boolean }): 'avoir' | 'être'
export function startsWithVowelSound(word: string, infinitive?: string): boolean
export function agreeParticiple(infinitive: string, agreement?: { gender?: 'm' | 'f'; plural?: boolean }): string
export function conjugate(infinitive: string, tense: Tense, person: Person, options?: ConjugationOptions): string[]
export function participle(infinitive: string, kind?: 'présent' | 'passé'): string[]
export function withSubject(person: Person, form: string, options?: { gender?: 'm' | 'f' }): string
export function normalizeAnswer(value: string): string
export function matchesAny(answer: string, accepted: string[]): boolean
