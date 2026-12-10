import { expect, it } from 'vitest'
import { readableGrammarSkillLabel } from '@/legacy/labels'

  it('never exposes internal grammar keys as learner-facing labels', () => {
    expect(readableGrammarSkillLabel('word-order')).toBe('语序')
    expect(readableGrammarSkillLabel('pronoun-y')).toBe('副代词 y')
    expect(readableGrammarSkillLabel('unknown-machine-key')).toBe('其他语法能力')
    expect(readableGrammarSkillLabel('主谓一致')).toBe('主谓一致')
  })
