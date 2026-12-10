import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyLigatureRepairs, cahiersRefreshErrorMessage, cleanText, findIssueFile, ocrPlainText, readableOcrLines, issueSortKey, issueTitle, lostLigatureCandidates, macFrenchSpellcheck, parseToc, readerText, refreshCahiersIndex, repairLostLigatures } from './cahiersIndex.mjs'

const directories = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cahiers-'))
  directories.push(root)
  const library = join(root, 'books')
  const indexPath = join(root, 'cahiers-articles.json')
  return { root, library, indexPath }
}

const issue = (fileName, articles = 2) => ({
  id: `id-${fileName}`, title: issueTitle(fileName), number: '835', fileName, bytes: 1, pageCount: 100, indexedThroughPage: 99,
  articles: Array.from({ length: articles }, (_, index) => ({ id: `${fileName}-${index}`, cadenceDays: 1 })),
})

describe('Cahiers index helpers', () => {
  it('orders and titles issues by month', () => {
    expect(issueSortKey('Cahiers du Cinéma - Octobre 2026.pdf')).toBe(202610)
    expect(issueTitle('Cahiers du Cinéma - Juillet-Août 2026.pdf')).toBe('Cahiers du cinéma · Juillet–Août 2026')
  })

  it('repairs lost ligatures from PDF text', () => {
    expect(cleanText('un ilm diicile, à la in')).toBe('un film difficile, à la fin')
  })

  it('prepares page text for continuous reading', () => {
    expect(readerText('CAHIER CRITIQUE 47 A vant de tourner trois ictions, une lente iniltration.')).toBe('Avant de tourner trois fictions, une lente infiltration.')
    expect(readerText('ÉDITORIAL 5 Récemment, une affaire.')).toBe('Récemment, une affaire.')
    expect(readerText('CAHIER CRITIQUE MAI 202648 Le film commence.')).toBe('Le film commence.')
    expect(readerText('lui murmure-telle, a-til dit, parle-ton')).toBe('lui murmure-t-elle, a-t-il dit, parle-t-on')
    expect(readerText('pas petitils de Bergman ; dans cette in semble ; vers la in du film ; un in connaisseur')).toBe('pas petit-fils de Bergman\u00a0; dans cette fin semble\u00a0; vers la fin du film\u00a0; un in connaisseur')
    expect(readerText('un téléphone por \u2011 table d’ori\u2011 gine ; si la vie s’ épuise, rendez\u2011vous')).toBe('un téléphone portable d’origine\u00a0; si la vie s’épuise, rendez\u2011vous')
    expect(readerText('transmettre. ■ Carnet de bord par Hugo Lambert www.cahiersducinema.com RÉDACTION Rédacteur en chef : Hugo Lambert Tarifs abonnements 75€ Dépôt légal à parution.')).toBe('transmettre. ■ Carnet de bord par Hugo Lambert')
    expect(readerText('La RÉDACTION Rédacteur en chef du journal a répondu.')).toBe('La RÉDACTION Rédacteur en chef du journal a répondu.')
    expect(readerText('aux cris de « Femme, vie » : oui ?')).toBe('aux cris de «\u00a0Femme, vie\u00a0»\u00a0: oui\u00a0?')
    expect(readerText('Une phrase ordinaire. Fiction et défi restent.')).toBe('Une phrase ordinaire. Fiction et défi restent.')
  })

  it('drops running heads that put the folio first and rejoins one-letter drop caps', () => {
    expect(readerText('42CAHIERS DU CINÉMA CAHIER CRITIQUE C omme toujours')).toBe('Comme toujours')
    expect(readerText('NOVEMBRE 202443 CAHIER CRITIQUE de ces films qui')).toBe('de ces films qui')
    expect(readerText('JUILLET-AOÛT 202415 ÉVÉNEMENT « cinéma des premiers temps »')).toBe('«\u00a0cinéma des premiers temps\u00a0»')
    expect(readerText('ÉVÉNEMENT 9CAHIERS DU CINÉMA Les surprises de la saison')).toBe('Les surprises de la saison')
    expect(readerText('JUILLET- Le mot résonne')).toBe('Le mot résonne')
    expect(readerText('L e film-essai')).toBe('Le film-essai')
    expect(readerText('C ’est une période')).toBe('C’est une période')
    expect(readerText('O n peut')).toBe('On peut')
    expect(readerText('À la suite')).toBe('À la suite')
    expect(readerText('Y a-t-il quelqu’un ? Y a des films')).toBe('Y a-t-il quelqu’un\u00a0? Y a des films')
  })

  it('restores ligatures exported as glyph names', () => {
    expect(readerText('le /f_ilm cherche en/f_in sa /f_igure, /f_f_l')).toBe('le film cherche enfin sa figure, ffl')
    expect(readerText('Paris/Berlin et/ou')).toBe('Paris/Berlin et/ou')
  })

  it('puts back an f before i, l or f as ligature repair candidates', () => {
    const words = (word) => lostLigatureCandidates(word).map(([candidate]) => candidate)
    expect(words('enin')).toEqual(['enfin', 'enffin'])
    expect(words('afamés')).toEqual(['affamés'])
    expect(words('Inalement')).toEqual(['Finalement', 'Inaflement', 'Inafflement'])
    expect(words('rouge')).toEqual([])
  })

  it('repairs only words with a single dictionary candidate and leaves names alone', () => {
    const report = {
      fixes: { inissent: ['finissent'], reloraison: ['refloraison'], ambigu: ['ambfigu', 'ambiffgu'], Trufaut: ['Truffaut'], Rain: ['Raffin'], Enin: ['Enfin'] },
      joins: { 'plusieur s': 'plusieurs' },
    }
    const attested = (word) => ['Truffaut', 'enfin'].includes(word)
    expect(applyLigatureRepairs('Ils inissent, ambigu. Enin, plusieur s choix : Trufaut, Black Rain et la reloraison. Finissent, inissent!', report, attested))
      .toBe('Ils finissent, ambigu. Enfin, plusieurs choix : Truffaut, Black Rain et la refloraison. Finissent, finissent!')
    expect(applyLigatureRepairs('Les mots inissent ici.', undefined)).toBe('Les mots inissent ici.')
  })

  it('checks all pages of an article in one dictionary pass', async () => {
    const calls = []
    const spellcheck = async (text) => { calls.push(text); return { fixes: { rélexion: ['réflexion'] }, joins: {} } }
    await expect(repairLostLigatures(['Une rélexion.', 'Puis la rélexion.'], { spellcheck })).resolves.toEqual(['Une réflexion.', 'Puis la réflexion.'])
    expect(calls).toHaveLength(1)
    await expect(repairLostLigatures(['Texte intact.'], { spellcheck: async () => undefined })).resolves.toEqual(['Texte intact.'])
  })

  it.runIf(process.platform === 'darwin')('asks the macOS French dictionary which words lost a ligature', async () => {
    const report = await macFrenchSpellcheck('Ils inissent par une reloraison des afamés ; plusieur s fils suit.')
    expect(report.fixes).toMatchObject({ inissent: ['finissent'], reloraison: ['refloraison'], afamés: ['affamés'] })
    expect(report.joins).toEqual({ 'plusieur s': 'plusieurs' })
    expect(Object.keys(report.fixes)).not.toContain('suit')
  }, 15_000)

  it.each(['-e ObjC.import("stdlib")', '- Bonjour, dit-elle.', '--', '-l AppleScript'])('passes article text %j after "--", never as an osascript option', async (text) => {
    const calls = []
    const run = (command, args, _options, done) => { calls.push({ command, args }); done(null, '{"fixes":{},"joins":{}}') }
    await expect(macFrenchSpellcheck(text, { run, platform: 'darwin' })).resolves.toEqual({ fixes: {}, joins: {} })
    const { args } = calls[0]
    expect(args.at(-1)).toBe(text)
    expect(args.at(-2)).toBe('--')
    expect(args.slice(0, 3)).toEqual(['-l', 'JavaScript', '-e'])
  })

  it.runIf(process.platform === 'darwin')('lets osascript treat text starting with "-e" or "- " as plain text', async () => {
    // A real run: without "--", "- …" fails option parsing and "-e…" would be a second script.
    for (const text of ['-e plusieur s', '- Ils inissent.']) await expect(macFrenchSpellcheck(text)).resolves.toMatchObject({ fixes: expect.any(Object), joins: expect.any(Object) })
  }, 30_000)

  it('reads a two-column table of contents', () => {
    const left = '8  Événement · Quatre réalisatrices'
    const lines = Array.from({ length: 12 }, (_, index) => `${String(10 + index * 2).padEnd(3)} Titre ${index}`.padEnd(80) + `${60 + index} Critique ${index}`)
    const toc = parseToc([left, ...lines].join('\n'), 100)
    expect(toc[0]).toEqual({ page: 8, title: 'Événement · Quatre réalisatrices' })
    expect(toc.some((item) => item.page === 71 && item.title === 'Critique 11')).toBe(true)
  })
})

describe('incremental refresh', () => {
  it('adds only missing issues, keeps existing ones and backs up the previous index', async () => {
    const { library, indexPath } = fixture()
    const { mkdirSync } = await import('node:fs')
    mkdirSync(library)
    for (const name of ['Cahiers du Cinéma - Juin 2026.pdf', 'Cahiers du Cinéma - Octobre 2026.pdf', 'Cahiers du Cinéma - Septembre 2026.pdf', 'notes.pdf']) writeFileSync(join(library, name), 'x')
    const existing = issue('Cahiers du Cinéma - Juin 2026.pdf', 3)
    writeFileSync(indexPath, JSON.stringify({ schemaVersion: 1, issues: [existing], counts: { issues: 1, articles: 3, readingDays: 3 } }))
    const seen = []
    const result = await refreshCahiersIndex({
      root: library, indexPath, now: new Date('2026-10-15T10:00:00Z'),
      extract: async (_path, fileName) => {
        seen.push(fileName)
        if (fileName.includes('Septembre')) throw new Error('无法识别目录页。')
        return issue(fileName, 4)
      },
    })
    expect(seen.sort()).toEqual(['Cahiers du Cinéma - Octobre 2026.pdf', 'Cahiers du Cinéma - Septembre 2026.pdf'])
    expect(result.added).toEqual([{ title: 'Cahiers du cinéma · Octobre 2026', articles: 4 }])
    expect(result.failed).toMatchObject([{ title: 'Cahiers du cinéma · Septembre 2026' }])
    const next = JSON.parse(readFileSync(indexPath, 'utf8'))
    expect(next.issues.map((item) => item.fileName)).toEqual(['Cahiers du Cinéma - Octobre 2026.pdf', 'Cahiers du Cinéma - Juin 2026.pdf'])
    expect(next.issues[1]).toEqual(existing)
    expect(next.counts).toEqual({ issues: 2, articles: 7, readingDays: 7 })
    const { dirname } = await import('node:path')
    expect(readdirSync(dirname(indexPath)).some((name) => name.startsWith('cahiers-articles.json.before-'))).toBe(true)
  })

  it('reads issues from Apple Books and a Google Drive mirror, once per month', async () => {
    const { root, library, indexPath } = fixture()
    const { mkdirSync } = await import('node:fs')
    const drive = join(root, 'Google Drive')
    mkdirSync(library)
    mkdirSync(join(drive, '法语', '杂志'), { recursive: true })
    writeFileSync(join(library, 'Cahiers_du_Cinéma_2026_04_fr.pdf'), 'x')
    for (const name of ['Cahiers_du_Cinéma_2026_04_fr..pdf', 'Cahiers du Cinéma - Mai 2026.pdf', 'Cahiers_du_Cinéma_2024_01_fr..pdf']) writeFileSync(join(drive, '法语', '杂志', name), 'x')
    writeFileSync(indexPath, JSON.stringify({ schemaVersion: 1, issues: [issue('Cahiers_du_Cinéma_2024_01_fr.pdf')], counts: {} }))
    const seen = []
    await refreshCahiersIndex({ roots: [library, drive], indexPath, extract: async (path, fileName) => { seen.push(path); return issue(fileName) } })
    // April comes from Apple Books, May only exists on Drive, January 2024 is already indexed under another name.
    expect(seen.sort()).toEqual([join(drive, '法语', '杂志', 'Cahiers du Cinéma - Mai 2026.pdf'), join(library, 'Cahiers_du_Cinéma_2026_04_fr.pdf')])
    expect(findIssueFile([library, drive], 'Cahiers du Cinéma - Mai 2026.pdf')).toBe(join(drive, '法语', '杂志', 'Cahiers du Cinéma - Mai 2026.pdf'))
    expect(findIssueFile([library, drive], 'Cahiers du Cinéma - Juin 2026.pdf')).toBeUndefined()
  })

  it('creates the index folder of a fresh archive before the first write', async () => {
    const { root, library } = fixture()
    const { existsSync, mkdirSync } = await import('node:fs')
    mkdirSync(library)
    writeFileSync(join(library, 'Cahiers du Cinéma - Mai 2026.pdf'), 'x')
    const indexPath = join(root, 'profile', 'private-data', 'cahiers-articles.json')
    const result = await refreshCahiersIndex({ root: library, indexPath, extract: async (_path, fileName) => issue(fileName, 3) })
    expect(result.added).toEqual([{ title: 'Cahiers du cinéma · Mai 2026', articles: 3 }])
    const written = JSON.parse(readFileSync(indexPath, 'utf8'))
    expect(written).toMatchObject({ schemaVersion: 2, counts: { issues: 1, articles: 3, readingDays: 3 } })
    expect(existsSync(`${indexPath}.tmp`)).toBe(false)
  })

  it('reports a failed write without the archive path', () => {
    const { root } = fixture()
    let failure
    try { writeFileSync(join(root, 'no-such-folder', 'cahiers-articles.json.tmp'), '{}') } catch (error) { failure = error }
    expect(failure?.message).toContain(root)
    const message = cahiersRefreshErrorMessage(failure)
    expect(message).toBe('电影手册索引没有保存：无法写入本机档案的资料文件夹。')
    expect(message).not.toContain(root)
    expect(cahiersRefreshErrorMessage(new Error(`无法打开 ${join(root, 'a.pdf')}。`))).toBe('无法打开 …。')
    expect(cahiersRefreshErrorMessage(new Error('无法识别目录页。'))).toBe('无法识别目录页。')
  })

  it('does not write when nothing is new', async () => {
    const { library, indexPath } = fixture()
    const { mkdirSync, statSync } = await import('node:fs')
    mkdirSync(library)
    writeFileSync(indexPath, JSON.stringify({ schemaVersion: 1, issues: [], counts: {} }))
    const before = statSync(indexPath).mtimeMs
    expect((await refreshCahiersIndex({ root: library, indexPath, extract: async () => { throw new Error('should not run') } })).added).toEqual([])
    expect(statSync(indexPath).mtimeMs).toBe(before)
  })
})

describe('scanned page reading order', () => {
  const line = (text, x, y, w = 0.28, h = 0.0148, confidence = 1) => ({ text, x, y, w, h, confidence })
  const column = (x, words, from = 0.2) => words.map((text, index) => line(text, x, from + index * 0.016))

  it('reads the heading first, then each column, then the film sheet; drops margins and image text', () => {
    const lines = [
      line('CAHIER CRITIQUE', 0.43, 0.027, 0.12, 0.010),
      line('La Rive bleue de Marie Dumont', 0.34, 0.07, 0.32, 0.017),
      line('Fenêtres sur mer', 0.29, 0.11, 0.42, 0.045),
      ...column(0.06, ['On avait laissé', 'une trilogie', 'lorsqu’une petite']),
      ...column(0.36, ['fille qui demandait', 'quelques minutes', 'ter au camp']),
      ...column(0.65, ['premier temps', 'les lumières', 'faire histoire. ■']),
      line('DULAC DISTRIBUTION', 0.047, 0.69, 0.006, 0.05),
      line('OCCUPATION', 0.52, 0.87, 0.085, 0.042),
      line('cana', 0.57, 0.73, 0.043, 0.010, 0.3),
      line('LA LIGNE BLEUE', 0.71, 0.69, 0.08, 0.009),
      line('Sortie 16 septembre', 0.71, 0.80, 0.1, 0.009),
      line('38', 0.055, 0.967, 0.02, 0.012, 0.5),
    ]
    expect(ocrPlainText(readableOcrLines(lines)).split('\n')).toEqual([
      'La Rive bleue de Marie Dumont', 'Fenêtres sur mer',
      'On avait laissé', 'une trilogie', 'lorsqu’une petite',
      'fille qui demandait', 'quelques minutes', 'ter au camp',
      'premier temps', 'les lumières', 'faire histoire. ■',
      'LA LIGNE BLEUE', 'Sortie 16 septembre',
    ])
  })
})
