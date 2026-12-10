import { describe, expect, it } from 'vitest'
import { insertChunk } from './insertChunk'

const at = (text: string, chunk: string, start = text.length, end = start) => insertChunk(text, start, end, chunk)

describe('insertChunk', () => {
  it('adds nothing at the start of an empty text', () => {
    expect(at('', 'et')).toEqual({ text: 'et', caret: 2 })
  })
  it('adds nothing at the start of a new line', () => {
    expect(at('Bonjour.\n', 'J’aime')).toEqual({ text: 'Bonjour.\nJ’aime', caret: 15 })
  })
  it('adds a space after a word', () => {
    expect(at('Lyon', 'J’aime')).toEqual({ text: 'Lyon J’aime', caret: 11 })
  })
  it('adds no extra space after a space', () => {
    expect(at('Lyon ', 'et')).toEqual({ text: 'Lyon et', caret: 7 })
  })
  it('adds no space after an opening bracket or quote', () => {
    expect(at('(', 'et').text).toBe('(et')
    expect(at('« ', 'et').text).toBe('« et')
    expect(at('«', 'et').text).toBe('«et')
  })
  it('adds a space before a following word and leaves the caret after it', () => {
    expect(at('Lyon Paris', 'et', 4)).toEqual({ text: 'Lyon et Paris', caret: 7 })
    expect(at('LyonParis', 'et', 4)).toEqual({ text: 'Lyon et Paris', caret: 8 })
  })
  it('adds no space before punctuation', () => {
    expect(at('Lyon.', 'aussi', 4)).toEqual({ text: 'Lyon aussi.', caret: 10 })
    for (const mark of [',', ';', ':', '!', '?', ')', '»']) expect(at(`Lyon${mark}`, 'aussi', 4).text).toBe(`Lyon aussi${mark}`)
  })
  it('replaces a selection', () => {
    expect(at('Lyon Paris', 'et', 4, 5)).toEqual({ text: 'Lyon et Paris', caret: 8 })
  })
  it('keeps a space after a chunk ending in a comma, so clicks chain into words', () => {
    let state = at('', 'D’abord,')
    expect(state).toEqual({ text: 'D’abord, ', caret: 9 })
    state = at(state.text, 'J’aime', state.caret)
    state = at(state.text, 'et', state.caret)
    state = at(state.text, 'D’abord,', state.caret)
    state = at(state.text, 'J’aime', state.caret)
    expect(state.text).toBe('D’abord, J’aime et D’abord, J’aime')
    expect(at('Paris', 'D’abord,', 0).text).toBe('D’abord, Paris')
  })
})
