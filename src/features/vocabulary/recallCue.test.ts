import { describe, expect, it } from 'vitest'
import { recallCue } from '@/lib/recallCue'

describe('recallCue', () => {
  it('removes a whole target expression from the pre-answer cue without changing the stored definition', () => {
    const meaning = '根据；依据；凭借。en vertu desquels 表示“依据这些原则”。'
    expect(recallCue(meaning, undefined, 'en vertu desquels')).toBe('根据；依据；凭借。【待回忆的表达】 表示“依据这些原则”。')
    expect(meaning).toContain('en vertu desquels')
  })

  it('handles apostrophe variants and preserves longer words', () => {
    expect(recallCue("L’idée 的例句；l'idée 是目标。", '先回忆完整表达。', "l'idée"))
      .toBe('【待回忆的表达】 的例句；【待回忆的表达】 是目标。\n\n先回忆完整表达。')
    expect(recallCue('有关 élancée 的提示；目标 élan。', undefined, 'élan'))
      .toBe('有关 élancée 的提示；目标 【待回忆的表达】。')
  })
})
