// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { extractPage, paragraphsFromLines, readingOrder, mergeLineFragments } from '../../scripts/content/textbooks/layout.mjs'
import { parseSpine, parseNavigation, parseResources, assToVtt, splitTranscripts, parseScanContents, splitAnswers } from '../../scripts/content/textbooks/parsers.mjs'
import { correctOcrLine } from '../../scripts/content/ocr/corrections.mjs'
import { alignWords, pairA1 } from '../../scripts/content/textbooks/alignment.mjs'
import { pageSelection } from '../../scripts/content/textbooks/import.mjs'
import { matchTranscripts } from '../../scripts/content/textbooks/manifest.mjs'

const line = (text, x = 10, y = 30, extra = {}) => ({ id: text, text, bbox: { x, y, width: 160, height: 20 }, fontSize: 20, accuracy: 'joined', column: 0, ...extra })

describe('pdf2htmlEX authored fixture', () => {
  it('joins nested tags without spaces, retains literal spaces and interprets wide empty spans', () => {
    const html = `<meta name="viewport" content="width=600,height=800"><style>.t{width:7550px}.fs1{font-size:20px}.h1{height:20px}.x1{left:20px}.y1{bottom:700px}._k{margin-left:-1px}._s{width:2px}._w{width:10px}.m1{transform:matrix(0.5,0,0,0.5,0,0)}</style><div class="t fs1 h1 x1 y1 m1">Le tra<span class="_ _k"></span>v<span class="_ _s"></span>ail<span> </span>est<span class="_ _w"></span>utile.</div>`
    const result = extractPage(html)
    expect(result.lines[0].text).toBe('Le travail est utile.')
    expect(result.lines[0]).toMatchObject({ fontSize: 10, accuracy: 'joined', bbox: { x: 20, y: 90, height: 10 } })
    expect(result.gapStatistics.inserted).toBe(1)
  })
  it('does not inherit a parent div width into a margin-only span', () => {
    const result = extractPage('<style>.t{width:7550px}.fs{font-size:20px}._kern{margin-left:-0.5px}</style><div class="t fs">bon<span class="_ _kern"></span>jour</div>')
    expect(result.lines[0].text).toBe('bonjour')
    expect(result.gapStatistics.inserted).toBe(0)
  })
  it('retains the geometric width of a spacer while separating its two blocks', () => {
    const result = extractPage('<style>.fs{font-size:20px}._wide{width:100px}</style><div class="t fs">a<span class="_ _wide"> </span>b</div>')
    expect(result.lines.map((l) => l.text)).toEqual(['a', 'b'])
    expect(result.lines[1].bbox.x + result.lines[1].bbox.width - result.lines[0].bbox.x).toBe(120)
  })
  it('orders columns vertically instead of interleaving their rows', () => {
    expect(readingOrder([line('right2', 350, 60), line('left2', 10, 60), line('right1', 350), line('left1')], 600).map((l) => l.text)).toEqual(['left1', 'left2', 'right1', 'right2'])
  })
  it('joins only supported hyphenation and never joins across columns', () => {
    const result = paragraphsFromLines([line('Une promenade.', 10, 0), line('Une prome-', 10, 25), line('nade agréable.', 10, 50), line('un porte-', 10, 75), line('monnaie.', 10, 100), line('À droite.', 350, 30, { column: 1 })])
    expect(result[0].text).toContain('Une promenade agréable.')
    expect(result[0].text).toContain('porte- monnaie.')
    expect(result).toHaveLength(2)
  })
  it('merges superscript fragments in horizontal reading order', () => {
    const lines = [line('Au XXI', 10, 30, { bbox: { x: 10, y: 30, width: 60, height: 20 } }), line('e', 70, 28, { fontSize: 12, bbox: { x: 70, y: 28, width: 7, height: 12 } }), line(' siècle.', 83, 30)]
    expect(mergeLineFragments(lines)[0].text).toBe('Au XXIe siècle.')
    lines[2].text = 'siècle.'; lines[2].leadingSpace = true; lines[2].bbox.x = 77
    expect(mergeLineFragments(lines)[0].text).toBe('Au XXIe siècle.')
  })
})

it('uses the OPF spine, excludes interactions and preserves physical order', () => {
  const result = parseSpine('<package><metadata><title>Invented book</title></metadata><manifest><item id="a" href="page8.xhtml"/><item id="b" href="assets/ud-conso/page9.xhtml"/><item id="c" href="page2.xhtml"/></manifest><spine><itemref idref="c"/><itemref idref="b"/><itemref idref="a"/></spine></package>')
  expect(result.pages.map((p) => [p.href, p.order, p.spineOrder])).toEqual([['page2.xhtml', 1, 1], ['page8.xhtml', 2, 3]])
})

it('groups unit sections and does not attach appendices to the last unit', () => {
  const nav = parseNavigation('<nav><a href="page2.xhtml">Unité 0 - Bonjour</a><a href="page3.xhtml">Situation 1</a><a href="page6.xhtml">Unité 1 - Jardin</a><a href="page7.xhtml">Mémo</a><a href="page7.xhtml">Mission</a><a href="page9.xhtml">Transcriptions des audios</a><a href="page12.xhtml">Transcriptions des vidéos</a></nav>', 14)
  expect(nav.units.map((u) => [u.unit, u.startPage, u.endPage])).toEqual([['0', 2, 5], ['1', 6, 8]])
  expect(nav.units[1].sections.map((s) => s.endPage)).toEqual([8, 8])
  expect(nav.sections[0]).toMatchObject({ startPage: 9, endPage: 11 })
})

it('reads resource identities, locations, entities and widget links', () => {
  expect(parseResources('<ressources><ressource id="x" href="assets/sound/one.mp3" type="audio" lien-page="Page_7"><titre>Son &amp; jardin</titre></ressource></ressources>')).toEqual([{ id: 'x', href: 'assets/sound/one.mp3', type: 'audio', publisherPage: 7, title: 'Son & jardin' }])
})

it('converts ASS timestamps and strips override tags without losing commas or line breaks', () => {
  const vtt = assToVtt('[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.20,0:00:03.04,Default,,0,0,0,,{\\i1}Salut, ami.\\NVoici <un> jardin.')
  expect(vtt).toContain('00:00:01.200 --> 00:00:03.040\nSalut, ami.\nVoici &lt;un&gt; jardin.')
})

it('carries transcripts across consecutive pages and excludes footer text', () => {
  const result = splitTranscripts([{ order: 10, page: 10, height: 800, lines: [line('Piste 2 Activité 1 .... p. 4'), line('Le jardin est ouvert.', 10, 60), line('10', 10, 790)] }, { order: 11, page: 11, height: 800, lines: [line('Il accueille tout le monde.'), line('3 Exercice .... p. 5', 10, 90), line('Nous plantons un arbre.', 10, 120)] }])
  expect(result.transcripts).toHaveLength(2)
  expect(result.transcripts[0]).toMatchObject({ piste: 2, page: 4, sourcePages: [10, 11], text: 'Le jardin est ouvert.\nIl accueille tout le monde.' })
})

it('reads wrapped transcript headings and marks the last segment of an incomplete slice', () => {
  const result = splitTranscripts([{ order: 10, page: 10, height: 800, lines: [line('9 La fabrique de la grammaire,'), line('Appliquez ........... p. 4', 10, 55), line('Une phrase inventée.', 10, 80)] }], 'audio', { endOrder: 12 })
  expect(result.transcripts[0]).toMatchObject({ piste: 9, page: 4, text: 'Une phrase inventée.', incomplete: true })
})

it('does not interpret an arithmetic dialogue line as a wrapped Piste heading', () => {
  const result = splitTranscripts([{ order: 10, page: 10, height: 800, lines: [line('Piste 7 Activité .... p. 4'), line('11 x 2, 22.', 10, 55), line('8 L’opinion .... p. 5', 10, 80), line('Une autre voix.', 10, 105)] }])
  expect(result.transcripts.map((t) => t.piste)).toEqual([7, 8])
  expect(result.transcripts[0].text).toBe('11 x 2, 22.')
})

it('allows wrapped grammar-topic headings without hardcoded topic names', () => {
  const result = splitTranscripts([{ order: 10, page: 10, height: 800, lines: [line('12 Conditionnel présent, Activité 1'), line('........... p. 6', 10, 55), line('Je voudrais venir.', 10, 80)] }])
  expect(result.transcripts[0]).toMatchObject({ piste: 12, page: 6, text: 'Je voudrais venir.' })
})

it('quarantines undecoded/duplicate transcripts and unique unmatched numbers', () => {
  const ref = () => ({ kind: 'textbook', id: 'latelier-b2', label: 'Fixture' })
  const candidates = [{ kind: 'audio', piste: 1, text: 'Bonjour.' }, { kind: 'audio', piste: 2, text: 'Un mot.', incomplete: true }, { kind: 'audio', piste: 3, text: 'Autre.' }, { kind: 'audio', piste: 3, text: 'Encore.' }]
  const result = matchTranscripts(candidates, [{ kind: 'audio', piste: 1, file: 'one.mp3' }], ref)
  expect(result.published.map((t) => t.piste)).toEqual([1])
  expect(result.quarantined).toHaveLength(3)
})

it('requires scan TOC page headings to confirm units', () => {
  const toc = { order: 3, page: 3, height: 800, lines: [line('Unité 1 Jardin .... p. 6'), line('Unité 2 Ville .... p. 12', 10, 80)] }
  const result = parseScanContents([toc], [{ page: 6, lines: [line('Unité 1 Jardin')] }])
  expect(result.units.map((u) => u.unit)).toEqual(['1'])
  expect(result.candidates).toHaveLength(2)
  expect(result.issues[0].type).toBe('toc-heading-unverified')
})

it('extracts answers separately and does not turn exercises into questions', () => {
  const result = splitAnswers([{ order: 50, page: 96, height: 800, lines: [line('Corrigés'), line('Unité 2'), line('Exercice 3. Une réponse.'), line('Suite de la réponse.')] }])
  expect(result.answers).toEqual([{ unit: '2', exercise: 3, text: 'Une réponse.\nSuite de la réponse.', page: 96, order: 50, accuracy: 'ocr' }])
})

describe('OCR corrections and dual-source accuracy', () => {
  it('records conservative bullet, quote and century corrections', () => {
    expect(correctOcrLine({ text: 'Il' }).text).toBe('■')
    expect(correctOcrLine({ text: '- Bonjour' }, { bullet: true }).text).toBe('■ Bonjour')
    expect(correctOcrLine({ text: 'Il travaille ici.' }).text).toBe('Il travaille ici.')
    expect(correctOcrLine({ text: '» Bonjour « au xxf siècle' })).toMatchObject({ text: '« Bonjour » au XXIᵉ siècle', rawText: '» Bonjour « au xxf siècle', accuracy: 'ocr' })
    expect(correctOcrLine({ text: 'Le code xxf' }).text).toBe('Le code xxf')
  })
  it('marks only agreeing OCR words and retains offsets and inserted ASR words', () => {
    const result = alignWords('Le jardin est vert.', 'Le petit jardin est ouvert.')
    expect(result.tokens.map((w) => w.accuracy)).toEqual(['ocr-verified', 'ocr-verified', 'ocr-verified', 'ocr'])
    expect(result.agreement).toBe(3 / 5)
    expect(result.differences.map((d) => d.type)).toEqual(['extra-in-asr', 'substitution'])
    expect(result.tokens[1]).toMatchObject({ text: 'jardin', start: 3, end: 9 })
  })
  it('does not equate different accented words', () => { expect(alignWords('Il a parlé.', 'Il a parle.').tokens.at(-1).accuracy).toBe('ocr') })
  it('pairs shifted A1 audio around inserted tracks and reports offset changes', () => {
    const old = ['Le jardin ouvre le matin.', 'Nous achetons deux grandes maisons.', 'Tu prépares une soupe chaude.', 'Elle visite la plage dimanche.'].map((text, i) => ({ piste: i + 1, text }))
    const newer = [{ piste: 1, text: 'Introduction.' }, { piste: 2, text: 'Alphabet.' }, ...old.slice(0, 2).map((t) => ({ ...t, piste: t.piste + 2 })), { piste: 5, text: 'Un nouveau dialogue sur les trains.' }, ...old.slice(2).map((t) => ({ ...t, piste: t.piste + 3 }))]
    const result = pairA1(old, newer)
    expect(result.matches.map((m) => [m.oldPiste, m.newPiste])).toEqual([[1, 3], [2, 4], [3, 6], [4, 7]])
    expect(result.unmatchedNew).toEqual([1, 2, 5])
    expect(result.issues.some((i) => i.type === 'offset-anomaly')).toBe(true)
  })
  it('does not force ambiguous duplicate dialogues into a pair', () => {
    const result = pairA1([{ piste: 1, text: 'Bonjour.' }, { piste: 2, text: 'Bonjour.' }], [{ piste: 4, text: 'Bonjour.' }])
    expect(result.matches).toEqual([])
    expect(result.issues[0].type).toBe('ambiguous-pair')
  })
})

it('validates physical page-range syntax', () => {
  const select = pageSelection('1-3,7')
  expect([1, 3, 4, 7].filter(select)).toEqual([1, 3, 7])
  for (const invalid of ['0-2', '3-1', '../1', '1.5']) expect(() => pageSelection(invalid)).toThrow()
})
