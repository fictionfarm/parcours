// Authored metadata only. No private textbook text is included in this fixture.
import type { Textbook } from '../v3/textbook/types'
import type { LearnRecords } from '../v3/learn/types'
import { levelOf } from './unitSteps.mjs'

export function fixtureBook(id = 'latelier-a1', units = ['0', '1']): Textbook {
  const sourceRef = { kind: 'textbook' as const, id, label: `Livre inventé ${levelOf(id)}` }
  const pages = units.flatMap((unit, index) => [2, 3, 4, 5].map((offset) => {
    const page = index * 4 + offset
    return { key: String(page), page, order: page, width: 600, height: 800, sourceRef: { ...sourceRef, unit, page } }
  }))
  return { id, title: sourceRef.label, sourceRef, format: 'scan', pageCount: pages.length, pages,
    units: units.map((unit, index) => ({ unit, title: `Unité inventée ${unit}`, startPage: index * 4 + 2, endPage: index * 4 + 5, sections: [] })), sections: [],
    media: units.map((unit, index) => ({ id: `audio-${unit}`, kind: 'audio', file: 'invented.wav', piste: index + 1, unit, locations: [{ page: index * 4 + 2 }] })) }
}
export const fixtureBooks = () => [fixtureBook(), fixtureBook('latelier-a2'), fixtureBook('latelier-b1'), fixtureBook('latelier-b2', ['1', '2'])]
export function fixtureLongBook(): Textbook {
  const book = fixtureBook('latelier-a1', ['0'])
  book.pages = Array.from({ length: 14 }, (_, index) => ({ ...book.pages[0], key: String(index + 2), page: index + 2, order: index + 2,
    sourceRef: { ...book.pages[0].sourceRef, page: index + 2 } }))
  book.units[0].endPage = 15
  book.pageCount = book.pages.length
  return book
}
export function emptyRecords(): LearnRecords {
  return { directory: '/tmp/phase4-authored', settings: {}, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], textbook: [], mainline: [] }
}
