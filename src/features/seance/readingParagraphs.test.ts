import { describe, expect, it } from 'vitest'
import { pageParagraphs, readingParagraphs } from './readingParagraphs'

describe('readingParagraphs', () => {
  it('keeps a closing guillemet with its sentence', () => {
    const text = `${'Une phrase assez longue pour remplir le paragraphe. '.repeat(10)}Il dit «\u00a0je pars.\u00a0» Pas de rapport familial.`
    expect(readingParagraphs(text).some((paragraph) => paragraph.startsWith('»'))).toBe(false)
  })
})

describe('pageParagraphs', () => {
  it('keeps a sentence that crosses a page break on the page where it starts', () => {
    const pages = pageParagraphs(['Au travail, l’aléatoire s’exerce en roue «', 'libre\u00a0», ne serait-ce que dans un titre. Cette question reste en suspens.'])
    expect(pages[0].at(-1)).toBe('Au travail, l’aléatoire s’exerce en roue « libre\u00a0», ne serait-ce que dans un titre.')
    expect(pages[1]).toEqual(['Cette question reste en suspens.'])
  })

  it('leaves pages that end on a full stop alone, and skips empty pages', () => {
    expect(pageParagraphs(['Fin de page.', 'Début de page.'])).toEqual([['Fin de page.'], ['Début de page.']])
    expect(pageParagraphs(['Une phrase coupée', '', 'qui continue. Puis autre chose.'])).toEqual([['Une phrase coupée qui continue.'], [], ['Puis autre chose.']])
  })
})
