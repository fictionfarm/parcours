import { describe, expect, it } from 'vitest'
import { layoutCahiersPage } from './cahiers-layout.mjs'

const item = (str, x, y, width, height, transform = [height, 0, 0, height, x, y]) => ({ str, width, height, transform })

describe('layoutCahiersPage', () => {
  it('keeps an illustrated opener visual-only instead of inventing body copy', () => {
    const page = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 8,
      article: { title: 'Y a-t-il encore un public pour le muet ?', section: 'Événement' },
      items: [
        item('ÉVÉNEMENT', 252, 734, 47, 8), item('8', 31, 18, 4, 6.5),
        item('Y A-T-IL', 31, 212, 266, 85), item('ENCORE', 123, 127, 401, 85),
        item('Le Phare éteint de Jeanne Morel et Paul Ravier (2025).', 31, 28, 180, 7),
      ],
    })

    expect(page).toMatchObject({ page: 8, text: '', wordCount: 0, illustratedOpener: true, section: 'Événement' })
  })

  it('filters running furniture, rotated credits and oversized artwork from body copy', () => {
    const page = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 9,
      article: { title: 'Y a-t-il encore un public pour le muet ?' },
      items: [
        item('9', 526, 18, 4, 6.5), item('CAHIERS DU CINÉMA', 43, 17, 74, 6.5),
        item('La pluie tombe depuis trois jours, les salles restent pleines', 292, 709, 233, 10),
        item('du matin jusqu’au dernier métro.', 292, 697, 150, 10),
        item('PUBLIC POUR LE MUET ?', 30, 42, 500, 85),
        item('HBO', 269, 738, 8, 4, [0, 4, -4, 0, 269, 738]),
      ],
    })

    expect(page.text).toBe('La pluie tombe depuis trois jours, les salles restent pleines du matin jusqu’au dernier métro.')
    expect(page.text).not.toMatch(/CAHIERS|PUBLIC POUR|HBO|^9/u)
  })

  it('separates a full-width standfirst, restores a drop cap and repairs lost f ligatures', () => {
    const page = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 18,
      article: { title: 'Norvège : l’humour à froid', author: 'Camille Verdier' },
      items: [
        item('ÉVÉNEMENT', 252, 734, 47, 8), item('18', 31, 18, 8, 6.5),
        item('Depuis une dizaine d’années, les comédies venues du Nord remplissent les petites salles de province.', 60, 641, 431, 10),
        item('Alors que cet engouement ne fait que s’intensiier, personne ne l’avait prévu.', 49, 629, 452, 10),
        item('NORVÈGE : L’HUMOUR À FROID', 51, 573, 448, 32),
        item('par Camille Verdier', 231, 550, 89, 12),
        item('P', 30, 448, 12, 23), item('armi les comédies qui ont fait connaître ce cinéma', 43, 459, 227, 10),
        item('nordique, on compte peu de ilms de science-iction.', 43, 448, 210, 10),
        item('Cette boufonnerie trouve un soule et de nouvelles igures.', 281, 459, 220, 10),
      ],
    })

    expect(page.standfirst).toBe('Depuis une dizaine d’années, les comédies venues du Nord remplissent les petites salles de province. Alors que cet engouement ne fait que s’intensifier, personne ne l’avait prévu.')
    expect(page.text).toBe('Parmi les comédies qui ont fait connaître ce cinéma nordique, on compte peu de films de science-fiction. Cette bouffonnerie trouve un souffle et de nouvelles figures.')
    expect(page.text).not.toMatch(/JUILLET|NORVÈGE|Camille Verdier/u)
  })

  it('replaces a wrong legacy index title with the title printed beside its byline', () => {
    const page = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 5,
      article: { title: 'Éditorial et courrier des lecteurs', author: '' },
      items: [
        item('ÉDITORIAL', 252, 734, 47, 8), item('5', 526, 18, 4, 6.5),
        item('Les soirs d’été', 255, 670, 216, 30),
        item('par Hugo Lambert', 329, 641, 67, 11),
        item('R', 194, 584, 12, 23),
        item('écemment, un courrier de lecteur nous a fait sourire.', 206, 595, 230, 10),
      ],
    })

    expect(page).toMatchObject({
      detectedTitle: 'Les soirs d’été',
      detectedAuthor: 'Hugo Lambert',
      section: 'Éditorial',
    })
  })

  it('stops the final column at a signed article ending without cutting the other column', () => {
    const page = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 97,
      article: { title: 'Un burlesque, une passion tenace', author: 'Lucie Bernard' },
      items: [
        item('suite du texte de la colonne gauche.', 42, 40, 220, 10),
        item('fin de l’article.', 292, 130, 100, 10), item('■', 395, 119, 5, 6),
        item('Lucie Bernard', 459, 108, 71, 10),
        item('50€ de réduction sur les abonnements avec ce QR code', 306, 68, 210, 10),
      ],
    })

    expect(page.text).toContain('suite du texte de la colonne gauche.')
    expect(page.text).toContain('fin de l’article.')
    expect(page.text).not.toMatch(/Lucie Bernard|50€|QR code/u)
  })

  it('treats rating/subscription sheets and short uppercase ads as visual pages', () => {
    const ratings = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 98, article: {},
      items: [item('cotations : ★★★★★★★★ à voir absolument', 42, 712, 300, 10), item('JE M’ABONNE AUX CAHIERS DU CINÉMA', 172, 334, 230, 10)],
    })
    const advertisement = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 99, article: {},
      items: [item('NOUVELLE RESTAURATION 4K', 100, 650, 300, 10), item('UN FILM DE JEANNE MOREL AU CINÉMA', 100, 620, 300, 10)],
    })

    expect(ratings).toMatchObject({ text: '', wordCount: 0, illustratedOpener: true })
    expect(advertisement).toMatchObject({ text: '', wordCount: 0, illustratedOpener: true })
  })

  it('uses the article title block to exclude a narrow page-index sidebar', () => {
    const page = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 46,
      article: { title: 'Cahier critique · Les Marées lentes de Jeanne Morel', author: 'Nina Carrel' },
      items: [
        item('FILMS DU MOIS', 20, 733, 93, 14), item('EN SALLES', 20, 702, 43, 11), item('Le Verger de Paul Ravier 55', 20, 689, 160, 7.5),
        item('Le sel et la brume', 226, 654, 280, 32), item('par Nina Carrel', 328, 629, 75, 12),
        item('Les Marées lentes de Jeanne Morel', 270, 697, 191, 14),
        item('Au musée d’histoire naturelle, le récit commence.', 201, 596, 159, 10),
        item('La quête se poursuit.', 371, 596, 159, 10),
      ],
    })

    expect(page.text).toBe('Au musée d’histoire naturelle, le récit commence. La quête se poursuit.')
    expect(page.text).not.toMatch(/FILMS DU MOIS|EN SALLES|Marées lentes/u)
  })

  it('cuts a technical sheet introduced by the repeated uppercase title and repairs lost f words', () => {
    const page = layoutCahiersPage({
      width: 561, height: 760, pageNumber: 47,
      article: { title: 'Les Marées lentes de Jeanne Morel' },
      items: [
        item('sa ibre, les icelles de l’afabulation et ses ictions.', 201, 210, 159, 10),
        item('La quête d’une créature de légende.', 371, 176, 160, 10), item('■', 452, 176, 5, 6),
        item('LES MARÉES LENTES', 371, 153, 48, 8), item('États-Unis, 2025', 371, 142, 43, 8),
        item('Production Les Films du Quai', 371, 85, 130, 8), item('Durée 1h38 Sortie 1er juillet', 371, 51, 100, 8),
      ],
    })

    expect(page.text).toBe('sa fibre, les ficelles de l’affabulation et ses fictions. La quête d’une créature de légende.')
    expect(page.text).not.toMatch(/LES MARÉES LENTES|États-Unis|Production|Durée|Sortie/u)
  })
})
