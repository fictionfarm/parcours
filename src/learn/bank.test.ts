import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesAny, type Person, type Tense } from './conjugation.mjs'
import { engineForms } from '@/v3/learn/answers'

interface BankItem {
  id: string
  type: 'form' | 'cloze' | 'choice'
  answer: string
  accept: string[]
  options?: string[]
  status?: 'online' | 'held'
  review?: { reviewer: string; ruleCheck: 'pass' | 'fail'; decision: string }
  verb?: { inf: string; tense: Tense | 'infinitif' | 'participe passé'; person?: Person; gender?: 'm' | 'f'; plural?: boolean; transitive?: boolean }
}

const directory = join(process.cwd(), 'content', 'grammar')
const batches = readdirSync(directory).filter((name) => /^batch-.*\.json$/u.test(name))
  .map((name) => ({ name, items: (JSON.parse(readFileSync(join(directory, name), 'utf8')) as { items: BankItem[] }).items }))

describe.each(batches)('question bank $name', ({ items }) => {
  it('has a review record for every item, and only reviewed items are online', () => {
    for (const item of items) {
      expect(item.review, item.id).toBeDefined()
      if (item.status === 'online') expect([item.review!.ruleCheck, item.review!.decision], item.id).toEqual(['pass', 'accept'])
    }
  })

  it('agrees with the conjugation engine on every online answer', () => {
    for (const item of items.filter((candidate) => candidate.status === 'online' && candidate.verb)) {
      const forms = engineForms(item as never)
      expect(matchesAny(item.answer, forms), `${item.id}: ${item.answer} ∉ ${forms.join(' / ')}`).toBe(true)
      for (const option of item.options ?? []) {
        if (option !== item.answer) expect(matchesAny(option, forms), `${item.id}: 干扰项 ${option} 也正确`).toBe(false)
      }
    }
  })
})
