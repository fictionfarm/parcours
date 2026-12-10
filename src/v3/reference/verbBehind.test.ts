import { expect, it } from 'vitest'
import { verbBehind } from './verbBehind'

it('finds the infinitive behind an infinitive, a conjugated form and a pronominal verb', () => {
  expect(verbBehind('regarder')).toBe('regarder')
  expect(verbBehind('Regardaient')).toBe('regarder')
  expect(verbBehind('vais')).toBe('aller')
  expect(verbBehind('s’installer')).toBe('installer')
  expect(verbBehind('flânait')).toBe('flâner')
})
it('gives nothing for what is not a verb form', () => {
  expect(verbBehind('lumière')).toBeUndefined()
  expect(verbBehind('près de')).toBeUndefined()
  expect(verbBehind('')).toBeUndefined()
})
