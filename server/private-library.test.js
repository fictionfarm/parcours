import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { authorName, indexedIssuePath, normalizeCahiersArticle, relocateCahiersHeading, leadingContinuation, splitFilmCredits, spaceGluedNames, rejoinSplitCapitals, rejoinShortSplits, dropPhotoCreditFolio } from './private-library.mjs'

describe('indexedIssuePath', () => {
  it('maps only the indexed PDF filename inside the library root', () => {
    const fileName = 'Cahiers du Cinéma - Juillet-Août 2026.pdf'
    const id = `cahiers-${createHash('sha1').update(fileName.normalize('NFC')).digest('hex').slice(0, 12)}`
    expect(indexedIssuePath({ id, fileName }, '/missing-library')).toBe(join('/missing-library', fileName))
    expect(indexedIssuePath({ id, fileName: `../${fileName}` }, '/missing-library')).toBeUndefined()
  })
})

describe('normalizeCahiersArticle', () => {
  it.each([
    ['Courrier des lecteurs · Sous la polis des U.S.', 'Courrier des lecteurs', 'Sous la polis des U.S.'],
    ['Courrier des lectrices : Réponse', 'Courrier des lectrices', 'Réponse'],
    ['Evénement Y a-t-il encore un public pour le muet ?', 'Événement', 'Y a-t-il encore un public pour le muet ?'],
    ['Événements : Cannes 2024', 'Événements', 'Cannes 2024'],
    ['Films du mois · Soudain', 'Films du mois', 'Soudain'],
    ['Film du mois - Miroirs No. 3', 'Film du mois', 'Miroirs No. 3'],
    ['Cahier critique – L’Inconnue', 'Cahier critique', 'L’Inconnue'],
    ['Journal — Enquête', 'Journal', 'Enquête'],
    ['Archives · Jerry Lewis', 'Archives', 'Jerry Lewis'],
    ['Archive: Les Cahiers avant les Cahiers', 'Archive', 'Les Cahiers avant les Cahiers'],
    ['Disparitions Robert Duvall', 'Disparitions', 'Robert Duvall'],
  ])('moves the controlled rubric out of %s without changing article identity', (source, section, title) => {
    const article = {
      id: 'article-1234567890abcd',
      title: source,
      pages: [8, 9],
    }

    expect(normalizeCahiersArticle(article)).toEqual({
      ...article,
      section,
      title,
    })
  })

  it.each(['Archiver, vivre', 'Disparitions', 'Films du mois', 'Journal'])('keeps a real or rubric-only title unchanged: %s', (title) => {
    const article = { id: 'article-1234567890abcd', title }
    expect(normalizeCahiersArticle(article)).toBe(article)
  })

  // 12-05: « Titre par la bande par Auteur » was cut at the first « par » when the index was built.
  it('puts a « par » cut from the title back and keeps the name after the last « par »', () => {
    const article = { id: 'article-1234567890abcd', title: 'Lumière', author: 'la bande par Claire Inventée', pages: [92, 93] }
    expect(normalizeCahiersArticle(article)).toEqual({ ...article, title: 'Lumière par la bande', author: 'Claire Inventée' })
  })

  it('repairs the title before moving a rubric out of it', () => {
    const article = { id: 'article-1234567890abcd', title: 'Archives · Voyage', author: 'le menu par Paul Fictif' }
    expect(normalizeCahiersArticle(article)).toEqual({ ...article, section: 'Archives', title: 'Voyage par le menu', author: 'Paul Fictif' })
  })

  it('leaves the author alone with one « par », and the title with no name after the last « par »', () => {
    const article = { id: 'article-1234567890abcd', title: 'Lumière', author: 'Claire Inventée' }
    expect(normalizeCahiersArticle(article)).toBe(article)
    // Not a name: no author (12-05 复验, indexAuthor).
    const loose = { id: 'article-1234567890abcd', title: 'Lumière', author: 'la bande par la suite' }
    expect(normalizeCahiersArticle(loose)).toEqual({ ...loose, author: '' })
  })
})

// 12-05 复验: photo and distribution credits, and a photographer's name run on after the author's.
describe('index authors that are not an author', () => {
  it.each([
    ['Rêve Films', ''],
    ['Photo Claire Inventée', ''],
    ['Photos : Paul Fictif', ''],
    ['Courtesy Of Maison Imaginaire', ''],
    ['Songe Inventé distribution', ''],
    ['Lumière Productions', ''],
    ['Rêve Pictures', ''],
    ['Studio Imaginaire', ''],
    ['Collection Paul Fictif', ''],
    ['Paul Fictif DR', ''],
    ['© Claire Inventée', ''],
    ['Claire Inventée Paul Fictif', 'Claire Inventée'],
    ['Claire Inventée Paul Fictif Anne Fable', 'Claire Inventée'],
    ['Marc Songe Lopez', 'Marc Songe Lopez'],
    ['Claire Inventée et Paul Fictif', 'Claire Inventée et Paul Fictif'],
    ['Marie-Claude de la Tour Fictive', 'Marie-Claude de la Tour Fictive'],
    ['Paul Dr Fictif', 'Paul Dr Fictif'],
  ])('reads « %s » as « %s »', (indexed, shown) => {
    expect(authorName(indexed)).toBe(shown)
  })

  it('applies to the index author when read, without changing the article id', () => {
    const credit = { id: 'article-1234567890abcd', title: 'Lumière', author: 'Rêve Films', pages: [3] }
    expect(normalizeCahiersArticle(credit)).toEqual({ ...credit, author: '' })
    const runOn = { id: 'article-1234567890abcd', title: 'Lumière', author: 'Claire Inventée Paul Fictif' }
    expect(normalizeCahiersArticle(runOn)).toEqual({ ...runOn, author: 'Claire Inventée' })
    // After a « par » put back into the title too.
    expect(normalizeCahiersArticle({ id: 'article-1234567890abcd', title: 'Lumière', author: 'la bande par Rêve Films' }))
      .toEqual({ id: 'article-1234567890abcd', title: 'Lumière par la bande', author: '' })
    const plain = { id: 'article-1234567890abcd', title: 'Lumière', author: 'Marc Songe Lopez' }
    expect(normalizeCahiersArticle(plain)).toBe(plain)
  })

  it('does not take a credit from the page as the reader’s byline', () => {
    const source = { id: 'article-1234567890abcd', title: 'Le Voyage de Paul Fictif', author: '', spreads: [{ page: 70, text: 'Une fin. ■ Le Voyage de Paul Fictif Un rêve par Courtesy Maison' }] }
    expect(relocateCahiersHeading(source)).toMatchObject({ title: 'Un rêve', author: '' })
  })
})

describe('relocateCahiersHeading', () => {
  const article = (title, texts, author = '') => ({ id: 'article-1234567890abcd', title, author, spreads: texts.map((text, index) => ({ page: 70 + index, text })) })

  it('moves a review headline and byline from after the credits to the heading', () => {
    const source = article('Le Retour du printemps de Cédric Morel', [
      'Quand un film se demande ce qu’il lui reste à dire. ■ LE RETOUR DU PRINTEMPS France, 2025 Durée 2h04 Sortie 22 mai Le Retour du printemps de Cédric Morel Terre promise par Léo Marchand © STUDIO FICTIF/TEMPS CLAIR',
    ])
    expect(relocateCahiersHeading(source)).toEqual({
      ...source,
      title: 'Terre promise',
      film: 'Le Retour du printemps de Cédric Morel',
      author: 'Léo Marchand',
      spreads: [{ page: 70, text: 'Quand un film se demande ce qu’il lui reste à dire. ■ LE RETOUR DU PRINTEMPS France, 2025 Durée 2h04 Sortie 22 mai' }],
    })
  })

  it('finds the heading mid-page and tolerates the credits spelling the director differently', () => {
    const moved = relocateCahiersHeading(article('Le Grand Rivage de Lin Baoming', [
      'Oui, le film est Le Grand Rivage de Baoming Lin Contre-jour par Rose Durand FILMS DU MOIS Les autres sorties.',
      'Sortie 4 février',
    ]))
    expect(moved).toMatchObject({ title: 'Contre-jour', author: 'Rose Durand', film: 'Le Grand Rivage de Baoming Lin' })
    expect(moved.spreads.map((spread) => spread.text)).toEqual(['Oui, le film est FILMS DU MOIS Les autres sorties.', 'Sortie 4 février'])
    expect(relocateCahiersHeading(article('Une ville aujourd’hui de Robert Mérigian', ['Sortie 21 octobre Une ville aujourd’hui de Robert Mériguian Lignes claires par Jean Tessier'])))
      .toMatchObject({ title: 'Lignes claires', author: 'Jean Tessier' })
  })

  it('keeps the index spelling of the film when the page only splits a word', () => {
    expect(relocateCahiersHeading(article('Mai Décembre de Tom Hardel', ['la remise du bac Mai Décembre de T om Hardel Jouer leur rôle par Claire Inventée'])))
      .toMatchObject({ title: 'Jouer leur rôle', film: 'Mai Décembre de Tom Hardel', author: 'Claire Inventée' })
  })

  it('drops a signature that repeats the title at the foot of an editorial', () => {
    const moved = relocateCahiersHeading(article('Carnet de bord', ['pour regarder et transmettre. ■ Carnet de bord par Hugo Lambert'], 'Hugo Lambert'))
    expect(moved).toMatchObject({ title: 'Carnet de bord', author: 'Hugo Lambert' })
    expect(moved.spreads[0].text).toBe('pour regarder et transmettre. ■')
    expect(moved.film).toBeUndefined()
  })

  it('stops a byline before the next title or sentence', () => {
    expect(relocateCahiersHeading(article('Le Nigaud de Marcel Pignol', ['Le Nigaud de Marcel Pignol Un rire par Nina Carrel Le Nigaud est ressorti.'])))
      .toMatchObject({ author: 'Nina Carrel' })
    expect(relocateCahiersHeading(article('Tout feu de Pete Orr', ['Tout feu de Pete Orr Tout flamme par Marc Songe Lopez'])))
      .toMatchObject({ author: 'Marc Songe Lopez' })
    expect(relocateCahiersHeading(article('Avicenne de Nicolas Philippot', ['Avicenne de Nicolas Philippot Écoute toujours par Jean-Marie Tessier Avicenne et la suite.'])))
      .toMatchObject({ author: 'Jean-Marie Tessier' })
  })

  it.each([
    ['prose naming an actor', 'Deux violons d’Arnaud Delmas', 'jouée avec entrain par Laure Denis, dissipe la fatigue.'],
    ['a match across a full stop', 'Choisir, programmer', 'le devoir de programmer. CHOISIR, PROGRAMMER par Rémi Fontaine'],
    ['a capitalised rubric after a capitalised title', 'Rey tout tracé', 'Éditions du Songe, 2026 REY TOUT TRACÉ CINÉMA RETROUVÉ par Louis Besson'],
    ['an interview caption', 'Tous dehors Entretien avec Tiago Reis', 'Tous dehors Entretien avec Tiago Reis Autoportraits réalisés par Tiago Reis Lopes'],
  ])('leaves %s alone', (_, title, text) => {
    const source = article(title, [text])
    expect(relocateCahiersHeading(source)).toBe(source)
  })
})

describe('article boundaries and film sheets', () => {
  const credits = 'LA VIE SELON ZOÉ (THE WAITING) États-Unis, 2023 Réalisation Joanna Arden Montage SalomeCherrier Durée 1h27 Sortie 8 mai'
  const rest = 'Depuis votre premier court métrage, vous avez tourné deux documentaires très brefs. '.repeat(4)

  it('finds the tail of the previous article at the start of the next one', () => {
    const found = leadingContinuation(`libre, ne serait-ce que dans le changement soudain. ■ ${credits} ${rest}`)
    expect(found).toMatchObject({ continuation: 'libre, ne serait-ce que dans le changement soudain. ■', credits })
    expect(found?.rest.startsWith('Depuis votre premier')).toBe(true)
    // A normal opening is left alone.
    expect(leadingContinuation(`Depuis votre premier film. ■ ${credits}`)).toBeUndefined()
    expect(leadingContinuation('libre, sans marque de fin')).toBeUndefined()
  })

  it('keeps the film sheet apart only when nothing but the sheet follows the end mark', () => {
    expect(splitFilmCredits(`Le film finit ici. ■ ${credits}`)).toEqual({ text: 'Le film finit ici. ■', credits })
    expect(splitFilmCredits(`Le film finit ici. ■ ${credits} ${rest}`).credits).toBeUndefined()
    expect(splitFilmCredits('Pas de fiche.').credits).toBeUndefined()
  })

  it('repairs names split or glued by the text layer', () => {
    expect(spaceGluedNames('Montage SalomeCherrier, Image Barton Cartwell, Son Maxwell DiMarco')).toBe('Montage Salome Cherrier, Image Barton Cartwell, Son Maxwell DiMarco')
    const attested = (word) => ['mon', 'tenir', 'enir'].includes(word)
    expect(rejoinSplitCapitals('Kasan (T orikhu A. Sangma), une New-Y orkaise. T enir au corps. A mon avis.', attested))
      .toBe('Kasan (Torikhu A. Sangma), une New-Yorkaise. Tenir au corps. A mon avis.')
    expect(rejoinSplitCapitals('T el un cheval. A la fin. Y en a.', (word) => ['tel', 'la', 'en', 'el'].includes(word))).toBe('Tel un cheval. A la fin. Y en a.')
    expect(rejoinShortSplits('Tenir au cor ps, il en a un.', (word) => ['corps', 'il', 'en', 'a', 'un', 'cor'].includes(word))).toBe('Tenir au corps, il en a un.')
    expect(rejoinShortSplits('une r éticence, y aller', (word) => ['réticence', 'aller'].includes(word))).toBe('une réticence, y aller')
    expect(rejoinShortSplits('Tenir au cor ps, il en a un.', (word) => ['corps', 'il', 'en', 'a', 'un'].includes(word))).toBe('Tenir au corps, il en a un.')
  })

  it('drops a photo credit run into this page’s folio and reads the OCR end mark', () => {
    expect(dropPhotoCreditFolio('une petite DULAC DISTRIBUTION 38 fille', 38)).toBe('une petite fille')
    expect(dropPhotoCreditFolio('en 1938 PARIS 38 ans', 12)).toBe('en 1938 PARIS 38 ans')
    expect(splitFilmCredits(`jusqu’à faire histoire. • cana ${credits}`)).toEqual({ text: 'jusqu’à faire histoire. ■', credits })
  })
})
