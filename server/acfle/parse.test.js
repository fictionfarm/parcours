// @vitest-environment node
import { expect, it } from 'vitest'
import { plainText, parseGaps, parsePage, deduplicate } from '../../scripts/content/acfle/parse.mjs'
import { pageMetadata, inferLevel, inferTopic, buildCandidates } from '../../scripts/content/acfle/metadata.mjs'

const page = (slug, h5p, title = 'Un exercice inventé') => ({ url: `https://example.test/${slug}/`, title, h5p })
const blank = (questions) => ({ id: 'cid-fixture', library: 'H5P.Blanks 1.12', title: 'Les articles partitifs', content: { text: '<p>Complétez.</p>', questions } })

it('decodes entities and removes markup while preserving French punctuation and NBSP', () => {
  expect(plainText('<p>L&#039;été&nbsp;: <strong>ça</strong> &amp; ceci&#8239;!</p><p>Suite<br>fin.</p><script>bad()</script>'))
    .toBe("L'été\u00a0: ça & ceci\u202f!\nSuite\nfin.")
})

it('parses Blanks alternatives, multiple blanks, tips and source coordinates without splitting context', () => {
  const source = page('jardin', [blank(["<p>Nous allons *au/à l&#039;* jardin. Il est *fermé:indice*.</p>", '<p>Le *petit* banc.</p>'])])
  const result = parsePage(source)
  expect(result.items).toHaveLength(2)
  expect(result.items[0]).toMatchObject({ id: 'acfle:jardin:1', kind: 'blank', prompt: 'Nous allons {{1}} jardin. Il est {{2}}.', blanks: 2, answers: [['au', "à l'"], ['fermé']], hints: [null, 'indice'], instruction: 'Complétez.', accuracy: 'original', blindCheck: { status: 'pending' } })
  expect(result.items[1].sources[0]).toMatchObject({ h5pId: 'cid-fixture', h5pIndex: 0, questionIndex: 1, sourceRef: { kind: 'acfle', id: 'jardin' } })
  expect(source.h5p[0].content.questions[0]).toContain('*au/')
})

it('parses SingleChoiceSet using the first option and removes HTML from every field', () => {
  const result = parsePage(page('choix', [{ library: 'H5P.SingleChoiceSet 1.11', content: { choices: [{ question: '<p>Le banc est ___.</p>', answers: ['<p>bleu</p>', '<p>bleue</p>'] }] } }]))
  expect(result.items[0]).toMatchObject({ kind: 'choice', blanks: 0, choices: ['bleu', 'bleue'], correctChoiceIndex: 0, answers: [['bleu']] })
})

it('parses DragText with repeated draggable words and literal slashes', () => {
  const result = parsePage(page('glisser', [{ library: 'H5P.DragText 1.8', content: { taskDescription: '<p>Glissez.</p>', textField: 'Le *bleu* ici.\nLe *bleu* là. Le *et/ou* reste.' } }]))
  expect(result.items[0]).toMatchObject({ kind: 'drag', blanks: 3, answers: [['bleu'], ['bleu'], ['et/ou']], choices: ['bleu', 'bleu', 'et/ou'], instruction: 'Glissez.' })
})

it('records unsupported libraries and rejects malformed source tasks', () => {
  expect(parsePage(page('ignored', [{ library: 'H5P.MarkTheWords 1.9' }])).skipped).toHaveLength(1)
  expect(() => parseGaps('Un *trou')).toThrow('未闭合')
  expect(() => parseGaps('Un ** vide')).toThrow('缺少答案')
  expect(() => parseGaps('Pas de trou.')).toThrow('没有空位')
  expect(() => parsePage(page('bad', [blank([])]))).toThrow('数组')
})

it('quarantines missing source answers and unscored dialogue, preserving sequence IDs', () => {
  const parsed = parsePage(page('incomplet', [blank(['Le ** banc.', 'Une pause.', 'Un *petit* banc.'])]))
  expect(parsed.rejected).toHaveLength(2)
  expect(parsed.items[0].id).toBe('acfle:incomplet:3')
  expect(parsed.attempted).toBe(3)
  expect(parsed.rejected[0].original).toBe('Le ** banc.')
})

it('deduplicates normalized sentences across pages, keeping every original locator', () => {
  const first = parsePage(page('premier', [blank(["<p>1. Il voit *l’*oiseau.</p>"])])).items[0]
  const second = parsePage(page('second', [blank(["<p>2. Il voit *l&#039;*oiseau.</p>"])])).items[0]
  const result = deduplicate([first, second])
  expect(result.removed).toBe(1)
  expect(result.items[0].sources.map((s) => s.id)).toEqual(['acfle:premier:1', 'acfle:second:1'])
  expect(first.sources).toHaveLength(1)
})

it('does not silently union conflicting answers or merge different gap positions', () => {
  const a = parsePage(page('a', [blank(['Le *bleu* ici.'])])).items[0]
  const b = parsePage(page('b', [blank(['Le *vert* ici.'])])).items[0]
  const c = parsePage(page('c', [blank(['*Le* bleu ici.'])])).items[0]
  const result = deduplicate([a, b, c])
  expect(result.items).toHaveLength(3)
  expect(result.conflicts).toHaveLength(1)
  expect(result.items[0].answers).toEqual([['bleu']])
  expect(result.items[0].reviewIssues).toContain('duplicate-answer-conflict')
})

it('retains different choice tasks with the same short stem', () => {
  const make = (slug, answers) => parsePage(page(slug, [{ library: 'H5P.SingleChoiceSet 1.11', content: { choices: [{ question: 'Une ___', answers }] } }])).items[0]
  const result = deduplicate([make('a', ['amie', 'ami']), make('b', ['fleur', 'fleure']), make('c', ['amie', 'ami'])])
  expect(result.items).toHaveLength(2)
  expect(result.conflicts).toEqual([])
  expect(result.removed).toBe(1)
})

it('carries a section instruction to later choices without treating question sentences as instructions', () => {
  const result = parsePage(page('section', [{ library: 'H5P.SingleChoiceSet 1.11', title: 'Les adjectifs', content: { choices: [
    { question: '<p><strong>Indiquez la place de l’adjectif.</strong></p><p>Un jardin vert.</p>', answers: ['après', 'avant'] },
    { question: '<p>Un petit jardin.</p>', answers: ['avant', 'après'] },
  ] } }]))
  expect(result.items[1].instruction).toBe('Les adjectifs\nIndiquez la place de l’adjectif.')
})

const category = (level) => `<ol class="breadcrumbs"><a href="/category/exercices/${level.toLowerCase()}/">${level}</a></ol>`
it('takes title then own exercise category; does not classify from navigation or exam directories', () => {
  const p = page('niveau', [], 'Une activité A2')
  const meta = pageMetadata(p, `<nav>${category('C1')}</nav>${category('B1')}`)
  expect(inferLevel(p, meta).level).toBe('A2')
  expect(inferLevel({ ...p, title: 'Une activité' }, meta).level).toBe('B1')
  const navOnly = pageMetadata(p, `<nav>${category('C1')}</nav><a href="/examens/delf/a1/">A1</a>`)
  expect(inferLevel({ ...p, title: 'Une activité' }, navOnly).level).toBeNull()
})

it('uses exercise directory links as fallback and retains ambiguous levels as evidence', () => {
  const p = page('petit-test', [], 'Test A1-A2')
  expect(inferLevel(p).level).toBeNull()
  const directory = { url: 'https://example.test/category/exercices/a2/', title: 'A2', h5p: [] }
  const meta = pageMetadata(directory, '<main><a href="/petit-test/">Test</a></main>')
  expect(inferLevel(p, {}, [{ ...meta, url: directory.url }])).toMatchObject({ level: 'A2', levelEvidence: [{ kind: 'title', levels: ['A1', 'A2'] }, { kind: 'directory', levels: ['A2'] }] })
})

it('makes explainable candidates from the supplied grammar, excluding advanced adjective special cases', () => {
  const source = page('partitifs', [blank(['Je mange *du* pain.'])], 'Exercice: Les articles partitifs')
  const parsed = parsePage(source, { topic: inferTopic(source), level: 'B1' })
  const rows = [{ ...parsed, topic: inferTopic(source), level: 'B1' }]
  const grammar = { book: 'invented-a1', units: { 0: { title: 'Début', grammar: ['les pronoms sujets'], verbs: [] }, 4: { title: 'Repas', grammar: ['les articles partitifs'], verbs: [] } } }
  const result = buildCandidates(rows, parsed.items, grammar)
  expect(result.counts).toEqual({ 'invented-a1:0': 0, 'invented-a1:4': 1 })
  expect(result.pages[0].candidates[0]).toMatchObject({ status: 'candidate', unit: 'invented-a1:4', caution: expect.stringContaining('B1') })
  const special = parsePage(page('special', [{ ...blank(['Le *bleu* ici.']), title: 'Accord des adjectifs de couleur' }], 'Accord des adjectifs de couleur'))
  const other = buildCandidates([{ ...special, topic: special.title }], special.items, { book: 'a1', units: { 3: { title: 'Accords', grammar: ["l'accord des adjectifs"], verbs: [] } } })
  expect(other.counts['a1:3']).toBe(0)
})

it('does not equate general adjective agreement with nationality agreement', () => {
  const parsed = parsePage(page('accord', [{ ...blank(['La robe *bleue*.']), title: 'Accord des adjectifs' }], 'Accord des adjectifs'))
  const result = buildCandidates([{ ...parsed, topic: parsed.title }], parsed.items, { book: 'a1', units: {
    1: { title: 'Origines', grammar: ["l'accord des adjectifs de nationalité"], verbs: [] },
    3: { title: 'Descriptions', grammar: ["l'accord des adjectifs"], verbs: [] },
  } })
  expect(result.counts).toEqual({ 'a1:1': 0, 'a1:3': 1 })
})
