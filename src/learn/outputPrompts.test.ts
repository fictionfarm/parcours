import { describe, expect, it } from 'vitest'
import prompts from '../../content/mainline/prompts.json'

const units = prompts.units as Record<string, Record<string, { write: string; speak: string }>>
const text = (book: string, unit: number) => `${units[book][String(unit)].write} ${units[book][String(unit)].speak}`

describe('A1/A2 output prompts only ask for what has been taught', () => {
  it('asks for no future plans before the futur proche (A1 unit 4)', () => {
    for (const unit of [0, 1, 2, 3]) expect(text('latelier-a1', unit), `A1 ${unit}`).not.toMatch(/prochain|demain|futur|allez faire/iu)
  })
  it('asks for no argued opinion at A2 (a B1 task)', () => {
    for (const unit of Object.keys(units['latelier-a2'])) expect(text('latelier-a2', Number(unit)), `A2 ${unit}`).not.toMatch(/faut-il|donnez votre opinion|argument/iu)
  })
})
