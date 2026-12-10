import type { Tense } from '@/learn/conjugation.mjs'
export interface TenseReference {
  key: string; labelZh: string; engineTense: Tense | null; level: string; points: string[]
  formationZh: string; formationExamples: string[]
  uses: { zh: string; exampleFr: string; exampleZh: string }[]
  contrastZh: string; pitfalls: { wrongFr: string; rightFr: string; whyZh: string }[]
}
