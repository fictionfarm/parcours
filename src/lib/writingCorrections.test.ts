import { describe, expect, it } from 'vitest'
import { applyWritingCorrection, buildWritingCorrections, shiftedCorrectionOffsets, writingCorrectionKind } from '@/legacy/writingFeedback'

describe('writing suggestion classification', () => {
  const optionalReasons = [
    '可选的论证优化：原表达正确，但强调空间大小；修改后直接回应前句的步行安全，使理由与例子联系更紧密。',
    '可选的表达优化：原句语法正确，但两段连续使用同一转折词略显重复。改为让步用法的 si，可简洁引出对实施方式的保留意见。',
  ]
  it.each(optionalReasons)('keeps the actual explicitly correct legacy suggestion out of error categories: %s', (reason) => {
    const [correction] = buildWritingCorrections('project', undefined, 'Certes, cet objectif me paraît utile ; toutefois,', {
      corrections: [{ original: 'Certes, cet objectif me paraît utile ; toutefois,', suggestion: 'Si cet objectif me paraît utile,', reason }],
    }, '2026-09-18T04:40:44.320Z')
    expect(correction.kind).toBe('expression-suggestion')
    expect(correction.category).toBeUndefined()
    expect(writingCorrectionKind({ explanationZh: reason })).toBe('expression-suggestion')
    expect(writingCorrectionKind({ kind: 'language-error', explanationZh: reason })).toBe('expression-suggestion')
  })

  it('uses the explicit new suggestion type even without a legacy wording marker', () => {
    const [correction] = buildWritingCorrections('project', undefined, 'Je trouve cela très utile.', {
      corrections: [{ kind: 'expression-suggestion', original: 'très utile', suggestion: 'utile', reason: '这里可以减弱强调程度。' }],
    }, '2026-09-18T04:40:44.320Z')
    expect(correction).toMatchObject({ kind: 'expression-suggestion' })
    expect(correction.category).toBeUndefined()
  })

  it('keeps the actual necessary singular agreement correction in the error flow', () => {
    const reason = '主语是单数的“一名护士”，条件式现在时须用第三人称单数；这是必须修正的语法错误。'
    const [correction] = buildWritingCorrections('project', undefined, 'Une infirmière pourraient rentrer.', {
      corrections: [{ kind: 'language-error', original: 'pourraient', suggestion: 'pourrait', reason }],
    }, '2026-09-18T04:40:44.320Z')
    expect(correction).toMatchObject({ kind: 'language-error', category: 'agreement' })
    expect(writingCorrectionKind({ explanationZh: '原句语法不正确，必须修正主谓一致。' })).toBe('language-error')
  })
})

describe('writing correction ranges', () => {
  it.each([
    '主语 Une infirmière 是第三人称单数，谓语须用条件式单数 pourrait；finissant à minuit 是修饰主语的现在分词短语，不改变主语的数。',
    '主语 Une infirmière 是第三人称单数；finissant à minuit 只是修饰主语的分词短语，因此条件式应使用单数 pourrait。',
  ])('uses explicit subject agreement evidence rather than an article in the quoted subject: %s', (reason) => {
    const [correction] = buildWritingCorrections('project', undefined, 'Une infirmière finissant à minuit pourraient ne plus trouver de bus.', {
      corrections: [{ original: 'pourraient', suggestion: 'pourrait', reason }],
    }, '2026-09-18T03:00:00.000Z')
    expect(correction.category).toBe('agreement')
    expect(correction.original).toBe('pourraient')
    expect(correction.replacement).toBe('pourrait')
  })

  it('anchors case-insensitively and removes no-op, duplicate, stale and overlapping suggestions', () => {
    const body = 'Je écoute la radio. Je étudie le soir.'
    const corrections = buildWritingCorrections('project-1', undefined, body, {
      corrections: [
        { original: 'je écoute', suggestion: "J'écoute", reason: '元音前需要省音。' },
        { original: 'la radio', suggestion: 'la radio', reason: '保持原样。' },
        { original: 'Je étudie le soir.', suggestion: "J'étudie le soir.", reason: '元音前需要省音。' },
        { original: 'Je étudie', suggestion: "J'étudie", reason: '元音前需要省音。' },
        { original: 'Je étudie', suggestion: "J'étudie", reason: '重复建议。' },
        { original: 'texte absent', suggestion: 'autre texte', reason: '原文中不存在。' },
      ],
    }, '2026-07-25T10:00:00.000Z')

    expect(corrections).toHaveLength(2)
    expect(corrections.map((item) => item.original)).toEqual(['Je écoute', 'Je étudie'])
    expect(corrections.every((item) => item.category === 'orthography')).toBe(true)
    expect(corrections[0]).toMatchObject({ startOffset: 0, endOffset: 9 })
  })

  it('applies the exact persisted occurrence when text is repeated', () => {
    const body = 'Il est prêt. Il est prêt.'
    expect(applyWritingCorrection(body, {
      startOffset: 13,
      endOffset: 24,
      original: 'Il est prêt',
      replacement: 'Elle est prête',
    })).toBe('Il est prêt. Elle est prête.')
  })

  it('refuses a stale range instead of changing the first similar phrase', () => {
    expect(applyWritingCorrection('Il était prêt.', {
      startOffset: 0,
      endOffset: 11,
      original: 'Il est prêt',
      replacement: 'Elle est prête',
    })).toBeUndefined()
  })

  it('shifts later ranges and invalidates overlapping suggestions', () => {
    const accepted = { startOffset: 2, endOffset: 5, original: 'abc', replacement: 'abcdef' }
    expect(shiftedCorrectionOffsets(accepted, { startOffset: 8, endOffset: 10 })).toEqual({
      startOffset: 11,
      endOffset: 13,
    })
    expect(shiftedCorrectionOffsets(accepted, { startOffset: 4, endOffset: 7 })).toBeUndefined()
  })
})

it('keeps original source coordinates distinct from live editor offsets', () => {
  const body = 'Je va au cinéma. Je écoute la radio.'
  const [first, second] = buildWritingCorrections('project', 'exact-version', body, {
    corrections: [
      { original: 'Je va', suggestion: 'Je vais', reason: '修正动词。' },
      { original: 'Je écoute', suggestion: "J'écoute", reason: '需要省音。' },
    ],
  }, '2026-09-05T00:00:00.000Z')
  const shifted = { ...second, ...shiftedCorrectionOffsets(first, second) }
  expect(shifted.sourceStartOffset).toBe(second.startOffset)
  expect(shifted.sourceEndOffset).toBe(second.endOffset)
  expect(body.slice(shifted.sourceStartOffset, shifted.sourceEndOffset)).toBe(second.original)
  expect(applyWritingCorrection(applyWritingCorrection(body, first)!, shifted)).toBe("Je vais au cinéma. J'écoute la radio.")
  expect(shiftedCorrectionOffsets(second, first)).toEqual({ startOffset: first.startOffset, endOffset: first.endOffset })
})
