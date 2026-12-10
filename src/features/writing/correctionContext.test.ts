import { describe, expect, it } from 'vitest'
import { correctionContext } from '@/legacy/writingContext'

describe('writing correction excerpt boundaries', () => {
  it.each(['Certains', 'électricité', 'e\u0301lectricite\u0301', "aujourd'hui", 'aujourd’hui', 'c’est-à-dire', 'porte‑monnaie'])(
    'keeps the entire word %s when either outer edge lands anywhere inside it',
    (word) => {
      const body = `Texte précédent. ${word} faute ${word} suite du texte.`
      const startOffset = body.indexOf('faute')
      const range = { startOffset, endOffset: startOffset + 'faute'.length }
      for (let contextLength = 2; contextLength <= word.length; contextLength += 1) {
        expect(correctionContext(body, range, contextLength)).toEqual({
          before: `${word} `,
          after: ` ${word}`,
          omittedBefore: true,
          omittedAfter: true,
        })
      }
    },
  )

  it('keeps a short body intact without suggesting omitted text', () => {
    const body = 'Je suis aller au marché.'
    expect(correctionContext(body, { startOffset: 8, endOffset: 13 })).toEqual({
      before: 'Je suis ', after: ' au marché.', omittedBefore: false, omittedAfter: false,
    })
  })

  it('preserves a correction inside a word and its exact source offsets', () => {
    const body = 'Avant le récit, ils parlent souvent après le dîner.'
    const range = { startOffset: body.indexOf('parlent') + 4, endOffset: body.indexOf('parlent') + 7 }
    const original = body.slice(range.startOffset, range.endOffset)
    const context = correctionContext(body, range, 2)
    expect(context).toEqual({ before: 'parl', after: ' souvent', omittedBefore: true, omittedAfter: true })
    expect(`${context.before}${original}${context.after}`).toBe('parlent souvent')
    expect(body.slice(range.startOffset, range.endOffset)).toBe('ent')
  })

  it('marks only the side actually omitted and preserves newlines beside the correction', () => {
    const body = 'faute\n\nUn très long texte suit ici.'
    expect(correctionContext(body, { startOffset: 0, endOffset: 5 }, 5)).toEqual({
      before: '', after: '\n\nUn', omittedBefore: false, omittedAfter: true,
    })
  })
})
