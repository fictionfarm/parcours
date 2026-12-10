import { describe, expect, it } from 'vitest'
import { issueEntry, issueLabel, monogram, type CahiersIssue } from './catalog'

// Every title here is made up for the test.
describe('monogram', () => {
  it('takes the first letter of the first two words, skipping articles and elisions', () => {
    expect(monogram("L'atelier B1")).toBe('AB')
    expect(monogram('Le Jardin des lettres')).toBe('JL')
    expect(monogram('Les Ombres')).toBe('O')
    expect(monogram("D'une rive inventée")).toBe('RI')
    expect(monogram('Revue inventée · Mai 2026')).toBe('RI')
    expect(monogram('Cahiers du cinéma · Mai 2026')).toBe('CC')
  })
  it('upper-cases accented letters and keeps digits', () => {
    expect(monogram('été inventé')).toBe('ÉI')
    expect(monogram('2046, une fable')).toBe('2F')
  })
  it('keeps the articles when nothing else is left, and gives nothing for no letters', () => {
    expect(monogram('Le La')).toBe('LL')
    expect(monogram('« … »')).toBe('')
  })
})

describe('issueLabel', () => {
  it('shows the month and the number when the issue has one', () => {
    expect(issueLabel({ title: 'Cahiers du cinéma · Avril 2026', number: '830', source: 'bundled' })).toBe('Avril 2026 · N° 830')
  })
  it('labels an imported issue without a number by its month and year only', () => {
    expect(issueLabel({ title: 'Cahiers du cinéma · Mai 2026', source: 'imported' })).toBe('Mai 2026 · 导入')
    expect(issueLabel({ title: 'Cahiers du Cinéma', source: 'imported' })).toBe('Cahiers du Cinéma · 导入')
  })
})

describe('issueEntry', () => {
  const article = (id: string) => ({ id, title: 'Un titre inventé', author: '', pages: [1], readMinutes: 2 })
  const bundled: CahiersIssue = { id: 'inv-9', title: 'Cahiers inventés · Mars', number: '9', source: 'bundled', articles: [article('inv-9-a1'), article('inv-9-a2')] }
  const imported: CahiersIssue = { id: 'book-1111111111111111', title: 'Revue inventée · Avril', source: 'imported', articles: [article('book-1111111111111111-a1')] }
  it('stays when the article shown is one of the issue’s', () => {
    expect(issueEntry(bundled, 'inv-9-a2')).toBeUndefined()
    expect(issueEntry(imported, 'book-1111111111111111-a1')).toBeUndefined()
  })
  it('opens the issue’s first article otherwise, an imported one in its own reader', () => {
    expect(issueEntry(bundled, 'inv-8-a3')).toBe('/library/cahiers/inv-9-a1?issue=inv-9')
    expect(issueEntry(bundled, undefined)).toBe('/library/cahiers/inv-9-a1?issue=inv-9')
    expect(issueEntry(imported, 'inv-9-a1')).toBe('/library/magazines/book-1111111111111111-a1?issue=book-1111111111111111')
  })
  it('stays when the issue has no articles', () => {
    expect(issueEntry({ ...imported, articles: [] }, 'inv-9-a1')).toBeUndefined()
  })
})
