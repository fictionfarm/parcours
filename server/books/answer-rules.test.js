// @vitest-environment node
// All sentences here are authored fixtures, not workbook transcriptions.
import { expect, it } from 'vitest'
import { compareAnswer, classifyAnswerType, classifyImageNeed, isMultipleChoice } from '../../scripts/content/books/answer-rules.mjs'
import { BLIND_VERSION, blindRequest, classifyResult, sampleExercises } from '../../scripts/content/books/blind-check.mjs'
import { rescoreState, answerTypeInventory } from '../../scripts/content/books/rescore.mjs'
import { summaryMarkdown } from '../../scripts/content/books/blind-results.mjs'

function exercise(instruction, kind = 'other', text = 'La fenêtre est ___ .', answer = 'ouverte') {
  return { id: 'authored:format', page: 1, number: 1, kind,
    itemAlignment: { status: 'items-aligned', instruction, items: [{ n: 1, text }], context: [], examples: [], choices: [],
      units: [{ id: '1', item: 1, mode: 'item', answer }] } }
}
const completion = (answer) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ status: 'answered', answers: [{ id: '1', answer }] }) } }] })

it.each([
  ['Complétez le message.', 'fill-blank', 'fill-blank'],
  ['Choisissez une couleur.', 'choose', 'single-choice'],
  ['Choisissez la ou les bonne(s) réponse(s).', 'choose', 'multiple-choice'],
  ['Associez les villes.', 'match', 'letters'],
  ['Vrai ou faux ?', 'choose', 'true-false'],
  ['Transformez au passé.', 'transform', 'sentence'],
  ['Répondez à la question.', 'other', 'sentence'],
])('sends a key-independent format for %s', (instruction, kind, format) => {
  const e = exercise(instruction, kind, 'Un texte à traiter.'), request = blindRequest(e), payload = JSON.parse(request.messages[1].content)
  expect(payload.items[0].answerFormat).toBe(format)
  expect(payload.responses[0].answerFormat).toBe(format)
  expect(request.messages[0].content).toContain(format)
  expect(request.messages[0].content).toContain('不猜图')
  expect(JSON.stringify(payload)).not.toContain('ouverte')
  e.itemAlignment.units[0].answer = 'DIFFERENT_SECRET'
  expect(blindRequest(e)).toEqual(request)
  expect(BLIND_VERSION).toBe(3)
})

it('labels letter options and each independently addressed blank without leaking key metadata', () => {
  const e = exercise('Choisissez.', 'choose', 'Un choix.')
  e.itemAlignment.choices = [{ text: 'a. Orange' }, { text: 'b. Violet' }]
  expect(JSON.parse(blindRequest(e).messages[1].content).responses[0].answerFormat).toBe('letters')
  const fill = exercise('Complétez.', 'fill-blank', 'La porte est ___ et ___ .')
  fill.itemAlignment.units = [1, 2].map((n) => ({ id: `1:b${n}`, item: 1, mode: 'blank', blank: n, answer: 'secret' }))
  expect(JSON.parse(blindRequest(fill).messages[1].content).responses).toEqual([1, 2].map((n) => ({ id: `1:b${n}`, item: 1, mode: 'blank', blank: n, answerFormat: 'fill-blank' })))
})

it.each([
  ['trois', 'Je prépare trois tartes.', 'Je prépare deux trois cinq tartes.', 'choose'],
  ['petite', 'petite cabane', 'Nous voyons une grande petite cabane.', 'choose'],
  ['revue', 'une page de revue', 'Je lis une page de roman revue carnet.', 'choose'],
  ['Nora étudie le grec.', 'grec', 'Nora étudie le ___ .', 'fill-blank'],
  ['Sam est libraire.', 'libraire', 'Sam est ___ .', 'fill-blank'],
])('anchors whole-word context in both directions: %s', (expected, actual, itemText, kind) => {
  const options = { itemText, kind }
  expect(compareAnswer(expected, actual, options).status).toBe('agree')
  expect(compareAnswer(actual, expected, { ...options, kind: 'other' }).status).toBe('agree')
})

it('does not use another item or absent words as context, nor match inside a word', () => {
  expect(compareAnswer('port', 'porte', { itemText: 'Une porte.', kind: 'choose' }).status).toBe('disagree')
  expect(compareAnswer('bleue', 'vraiment bleue', { itemText: 'La lampe est ___ .' }).status).toBe('disagree')
  expect(compareAnswer('bleue', 'La lampe est bleue.', { itemText: 'Le rideau est ___ .' }).status).toBe('disagree')
  expect(compareAnswer('bleue', 'La lampe est verte.', { itemText: 'La lampe est bleue verte.', kind: 'choose' }).status).toBe('disagree')
  const e = exercise('Complétez.', 'fill-blank', 'La lampe est ___ .', 'bleue')
  e.itemAlignment.context.push({ text: 'Vraiment.' })
  e.itemAlignment.items.push({ n: 2, text: 'Vraiment.' })
  expect(classifyResult(e, completion('vraiment bleue')).items[0].status).toBe('disagree')
})

it.each(['le jardin', 'un jardin', 'la maison', 'une maison', 'les fleurs', 'des fleurs', "l'atelier", 'du pain', 'de la farine', "de l'huile"])('ignores only a leading article outside article exercises: %s', (withArticle) => {
  const noun = withArticle.replace(/^(?:de la |de l'|l'|(?:le|la|les|un|une|des|du) )/u, '')
  expect(compareAnswer(withArticle, noun, { instruction: 'Nommez un objet.' }).status).toBe('agree')
  expect(compareAnswer(noun, withArticle, { instruction: 'Nommez un objet.' }).status).toBe('agree')
})

it('preserves article tests, even when a wrong article is in the prompt', () => {
  expect(compareAnswer('le manteau', 'un manteau', { instruction: 'Nommez un vêtement.' }).status).toBe('agree')
  for (const instruction of ['Complétez les articles.', 'Trouvez le déterminant.', 'Choisissez « le, la, les ».', 'Complétez avec « un « ou » une ».']) {
    expect(compareAnswer('la veste', 'une veste', { instruction, itemText: 'la une veste', kind: 'choose' }).status).toBe('disagree')
    expect(compareAnswer('la veste', 'veste', { instruction, itemText: 'la veste' }).status).toBe('disagree')
  }
  expect(compareAnswer('le bus', 'les bus', { instruction: 'Choisissez le, la, les.' }).status).toBe('disagree')
  expect(compareAnswer('Il prend le bus.', 'Il prend un bus.').status).toBe('disagree')
  expect(compareAnswer('Elle est couturière.', 'une couturière', { itemText: 'Elle est ___ .' }).status).toBe('agree')
})

it.each([
  ['.. la boulan- gerie ...', 'la boulangerie'],
  ['… intéres- sante ..', 'intéressante'],
  ['. extraordi- naire …', 'extraordinaire'],
  ['arrivé(e)', 'arrivé'], ['arrivé(e)', 'arrivée'],
  ['prêt(s)', 'prêts'], ['prêt(s)', 'prêt'],
  ['bleu(es)', 'bleues'], ['bleu(es)', 'bleu'],
  ['gardien(ne)', 'gardienne'], ['gardien(ne)', 'gardien'],
  ['arrivé(e)(s)', 'arrivées'],
])('cleans OCR and optional gender/number: %s', (expected, actual) => {
  expect(compareAnswer(expected, actual).status).toBe('agree')
})

it('keeps accents, internal hyphens and non-optional parentheses meaningful', () => {
  expect(compareAnswer('arrivé(e)', 'arrivee').status).toBe('close-accent')
  expect(compareAnswer('porte-monnaie', 'portemonnaie').status).toBe('disagree')
  expect(compareAnswer('Paris- Lyon', 'ParisLyon').status).toBe('disagree')
  expect(compareAnswer('bleu(es)', 'bleue').status).toBe('disagree')
  expect(compareAnswer('arrivé(er)', 'arrivé').status).toBe('disagree')
})

it.each([' - ', ' … ', '...', ', ', '; '])('compares multi-blank separators in order: %s', (separator) => {
  expect(compareAnswer(['Nous ici.', 'Vous là.', 'Elles ailleurs.'].join(separator), 'Nous ici. … Vous là. … Elles ailleurs.').status).toBe('agree')
  expect(compareAnswer(['avancent', 'reculent'].join(separator), 'avancent … reculent').status).toBe('agree')
  expect(compareAnswer(['avancent', 'reculent'].join(separator), 'reculent … avancent').status).toBe('disagree')
  expect(compareAnswer(['avancent', 'reculent'].join(separator), 'avancent … reculent … restent').status).toBe('disagree')
})

it.each(['Choisissez la ou les bonne(s) réponse(s).', 'Choisissez les termes possibles.', 'Choisissez une, deux ou trois réponses.', 'Choisissez les deux réponses possibles.', 'Cochez les bonnes réponses.'])('requires all multi-choice options: %s', (instruction) => {
  expect(isMultipleChoice(instruction)).toBe(true)
  const options = { instruction, kind: 'choose', itemText: 'Au marché : poires, prunes, pommes, noix.' }
  expect(compareAnswer('poires / prunes', 'prunes', options).status).toBe('disagree')
  expect(compareAnswer('poires / prunes', 'poires / prunes / noix', options).status).toBe('disagree')
  expect(compareAnswer('poires / prunes', 'prunes / poires', options).status).toBe('agree')
  expect(compareAnswer('poires / prunes', 'Au marché : poires et prunes.', options).status).toBe('disagree') // et absent from this item
  expect(compareAnswer('poires / prunes', 'Au marché : poires, prunes.', options).status).toBe('agree')
})

it('keeps single-choice alternatives and true/false labels while detecting a wholesale option copy', () => {
  expect(compareAnswer('poires / prunes', 'prunes', { instruction: 'Choisissez une réponse.', kind: 'choose' }).status).toBe('agree')
  const options = { instruction: 'Choisissez la ou les bonne(s) réponse(s).', kind: 'choose', itemText: 'Ce drapeau est rouge blanc vert.' }
  expect(compareAnswer('rouge / blanc', options.itemText, options)).toMatchObject({ status: 'unclear', reason: 'copied-all-options' })
  expect(compareAnswer('rouge', options.itemText, { ...options, instruction: 'Choisissez.' }).status).toBe('unclear')
  expect(compareAnswer('b / d', 'b', { instruction: 'Choisissez les termes possibles.', kind: 'choose' }).status).toBe('disagree')
  expect(compareAnswer('b / d', 'd, b', { instruction: 'Choisissez les termes possibles.', kind: 'choose' }).status).toBe('agree')
  expect(compareAnswer('b / d', 'b', { instruction: 'Choisissez une réponse.', kind: 'choose' }).status).toBe('agree')
  expect(compareAnswer('b / d', 'b', { instruction: 'Associez.', kind: 'match' }).status).toBe('disagree')
  expect(compareAnswer('avancent, reculent', 'avancent … reculent', { instruction: 'Choisissez les termes possibles.', kind: 'choose', itemText: 'Les robots avancent reculent volent.' }).status).toBe('agree')
  expect(compareAnswer('avancent, reculent', 'avancent', { instruction: 'Choisissez les termes possibles.', kind: 'choose' }).status).toBe('disagree')
  expect(compareAnswer('vous', 'Bonjour, heureux de vous voir !', { instruction: 'Choisissez les termes possibles.', kind: 'choose', itemText: 'Bonjour, heureux de vous te nous voir !' }).status).toBe('agree')
  const inline = { instruction: 'Choisissez la bonne réponse.', kind: 'choose', itemText: 'Pour Pâques mon mariage mon voyage, nous sommes partis.' }
  expect(compareAnswer('Pâques', 'Pour Pâques mon mariage mon voyage', inline)).toMatchObject({ status: 'unclear', reason: 'choice-echoes-options' })
  expect(compareAnswer('Pâques', 'Pour Pâques, nous sommes partis.', inline).status).toBe('agree')
  const several = { ...inline, instruction: 'Choisissez la ou les bonne(s) réponse(s).' }
  expect(compareAnswer('Pâques', 'Pour Pâques mon mariage mon voyage', several)).toMatchObject({ status: 'unclear', reason: 'choice-echoes-options' })
  expect(compareAnswer('mon voyage', 'Pour mon voyage, nous sommes partis.', inline).status).toBe('agree')
  const middle = { instruction: 'Choisissez la bonne réponse.', kind: 'choose', itemText: 'Tu connais la radio le cinéma la télé ?' }
  expect(compareAnswer('le cinéma', 'connais la radio le cinéma la télé', middle)).toMatchObject({ status: 'unclear', reason: 'choice-echoes-options' })
  expect(compareAnswer('le cinéma', 'Tu connais le cinéma ?', middle).status).toBe('agree')
  for (const [key, value] of [['V', 'VRAI'], ['Vrai', 'V'], ['F', 'FAUX'], ['Faux', 'F']]) expect(compareAnswer(key, value, { instruction: 'Vrai ou faux ?' }).status).toBe('agree')
})

it.each([
  "D'après vous, que représente ce geste ?", 'Quels objets pourraient convenir ici ?', 'Quel accessoire pourrait aider ?',
  'Ce groupe pourrai(en)t proposer quoi ?', 'Répondez puis interrogez votre voisine.', 'Répondez par le contraire.',
  'Quelles caractéristiques décrivent ces adjectifs ?', 'De quel(s) outil(s) auront-elles besoin ?', 'De quels outils auront-elles besoin ?',
])('centralizes newly open instructions: %s', (instruction) => {
  expect(classifyAnswerType(exercise(instruction)).answerType).toBe('open')
  expect(classifyAnswerType(exercise(instruction), [], { version: 1 }).answerType).toBe('closed')
})

it('excludes image dependence and textless items from sampling and all grading candidates', () => {
  for (const instruction of ['Décrivez ces photos.', 'Nommez ces dessins.', 'Comparez ces images.', 'Observez la pièce.', 'Regardez ce plan.']) {
    const e = exercise(instruction)
    expect(classifyImageNeed(e)).toMatchObject({ needsImage: true, needsImageReasons: ['image-instruction'] })
    expect(sampleExercises([e]).selected).toEqual([])
    const r = classifyResult(e, completion('ouverte'))
    expect(r).toMatchObject({ reason: 'needs-image', status: 'unclear' })
    expect(r.items.every((i) => !i.candidate)).toBe(true)
  }
  for (const text of ['', '1.', '2) ___ …']) expect(classifyImageNeed(exercise('Complétez.', 'fill-blank', text)).needsImage).toBe(true)
  expect(classifyImageNeed(exercise('Complétez.', 'fill-blank', 'Le sac est ___ .')).needsImage).toBe(false)
})

it('keeps old request fingerprints and separates original-round statistics from comparable cohorts', () => {
  const e = exercise("D'après vous, que manque-t-il ?", 'other', 'Une idée : ___ .', 'un détail')
  const question = JSON.parse(blindRequest(e).messages[1].content)
  for (const item of [...question.items, ...question.responses]) delete item.answerFormat
  const previous = { version: 2, fingerprint: 'ORIGINAL_REQUEST_FINGERPRINT', results: [{ exerciseId: e.id, question, expected: e.itemAlignment.units,
    answerType: 'closed', modelText: completion('un détail').choices[0].message.content, images: [],
    comparisons: [{ id: '1', item: 1, status: 'agree' }], items: [{ id: '1', status: 'agree', candidate: true }] }] }
  const saved = JSON.stringify(previous), state = rescoreState(previous)
  expect(state.fingerprint).toBe(previous.fingerprint)
  expect(state.results[0].question).toEqual(question)
  expect(state.rescore.comparison).toMatchObject({ sourceStatistics: { closedItems: { total: 1, agree: 1 } }, before: { closedItems: { total: 0 } }, after: { closedItems: { total: 0 } } })
  expect(JSON.stringify(previous)).toBe(saved)
  const pictured = exercise('Observez ces photos.', 'other', '1.', 'ouverte')
  const inventory = answerTypeInventory([e, pictured], [])
  state.answerTypes = inventory
  const md = summaryMarkdown(state)
  expect(inventory).toMatchObject({ open: 1, needsImage: 1 })
  expect(md).toContain(e.itemAlignment.instruction)
  expect(md).toContain(pictured.itemAlignment.instruction)
  expect(md).toContain('item-without-text')
})
