import { describe, expect, it } from 'vitest'
import { formNumber, formText } from '@/legacy/formValues'

describe('FormData readers', () => {
  it('trims text and parses numbers', () => {
    const data = new FormData()
    data.set('term', '  réussir à  ')
    data.set('score', '85')
    expect(formText(data, 'term')).toBe('réussir à')
    expect(formNumber(data, 'score')).toBe(85)
  })

  it('does not stringify missing or file values', () => {
    const data = new FormData()
    data.set('upload', new File(['x'], 'x.txt'))
    expect(formText(data, 'missing')).toBe('')
    expect(formText(data, 'upload')).toBe('')
  })
})
