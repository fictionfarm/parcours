import { describe, expect, it } from 'vitest'
import { joinHyphenatedLines, joinPrintedLines, keepsLineHyphen } from './lineHyphens.mjs'

// Every line below is made up for the test.
describe('line-end hyphens', () => {
  it('drops a hyphen the typesetter added to break a word', () => {
    expect(joinPrintedLines('Le tra-', 'vail de la caméra reste discret.')).toBe('Le travail de la caméra reste discret.')
    expect(joinPrintedLines('un plan très con-', 'trasté')).toBe('un plan très contrasté')
    expect(joinPrintedLines('il faut sous-', 'traire deux minutes')).toBe('il faut soustraire deux minutes')
    expect(joinPrintedLines('dit mer-', 'ci au public')).toBe('dit merci au public')
    expect(joinPrintedLines('une for-', 'ce tranquille')).toBe('une force tranquille')
    expect(joinPrintedLines('une bel-', 'le image')).toBe('une belle image')
    expect(joinPrintedLines('il est vê-', 'tu de noir')).toBe('il est vêtu de noir')
  })

  it('keeps the hyphen before a capital, inside a compound and before a joined pronoun', () => {
    expect(joinPrintedLines('le film de Jean-', 'Luc Exemple')).toBe('le film de Jean-Luc Exemple')
    expect(joinPrintedLines('c\'est-à-', 'dire un plan fixe')).toBe('c\'est-à-dire un plan fixe')
    expect(joinPrintedLines('Mais que dit-', 'il vraiment ?')).toBe('Mais que dit-il vraiment ?')
    expect(joinPrintedLines('Est-', 'ce un rêve ?')).toBe('Est-ce un rêve ?')
    expect(joinPrintedLines('celui-', 'ci est plus lent')).toBe('celui-ci est plus lent')
    expect(joinPrintedLines('c\'est peut-', 'être le plus beau')).toBe('c\'est peut-être le plus beau')
    expect(joinPrintedLines('regarde au-', 'delà du cadre')).toBe('regarde au-delà du cadre')
    expect(joinPrintedLines('Dis-', 'le-moi encore')).toBe('Dis-le-moi encore')
  })

  it('keeps the hyphen of a known first word and of a listed compound', () => {
    expect(joinPrintedLines('un après-', 'midi au cinéma')).toBe('un après-midi au cinéma')
    expect(joinPrintedLines('sa grand-', 'mère le filme')).toBe('sa grand-mère le filme')
    expect(joinPrintedLines('une voix hors-', 'champ')).toBe('une voix hors-champ')
    expect(joinPrintedLines('les sous-', 'titres jaunes')).toBe('les sous-titres jaunes')
    expect(joinPrintedLines('un long plan-', 'séquence')).toBe('un long plan-séquence')
    expect(joinPrintedLines('un film de science-', 'fiction')).toBe('un film de science-fiction')
  })

  it('leaves lines without a hyphen and dashes between words alone', () => {
    expect(joinPrintedLines('Le plan', 'suivant')).toBe('Le plan suivant')
    expect(joinPrintedLines('Paris -', 'une ville')).toBe('Paris - une ville')
    expect(joinPrintedLines('', 'seul')).toBe('seul')
    expect(keepsLineHyphen('fin-', '2024')).toBe(true)
  })

  it('applies the same rules to text whose lines are still separated by newlines', () => {
    const text = 'Le tra-\nvail du son, peut-\nêtre, et une voix hors-\nchamp que Jean-\nLuc entend.\nFin.'
    expect(joinHyphenatedLines(text)).toBe('Le travail du son, peut-être, et une voix hors-champ que Jean-Luc entend.\nFin.')
  })
})
