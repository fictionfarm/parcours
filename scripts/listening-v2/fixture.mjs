// Entirely authored for automated checks. No RFI, textbook or learner text.
import { numberedSentences } from '../../server/listeningEvidence.mjs'
export const events = [
  ['Le lundi, Mina organise une rencontre pour réparer les objets du quartier.', 'Elle transporte une valise.', 'Mina a pris le premier train.', 'a pris', 'prenait', 'prendra'],
  ['À midi, Nino accueille les participants dans une ancienne salle municipale.', 'Il installe une étagère.', 'Nino attendait devant le bâtiment.', 'attendait', 'attendra', 'a attendu'],
  ['Après le repas, Zoé explique comment fabriquer un petit outil collectif.', 'Elle dessine un triangle.', 'Les pièces sont posées ici.', 'posées', 'posés', 'posée'],
  ['Dans la cour, Malo demande de changer le lieu de la démonstration.', 'Il apporte une bougie.', 'Malo viendra avec son équipe.', 'viendra', 'venait', 'est venu'],
  ['Plus tard, Anna annonce que la prochaine réunion aura lieu en novembre.', 'Elle montre un bracelet.', 'Anna écrivait près de la fenêtre.', 'écrivait', 'écrit', 'écrira'],
  ['Le soir, Jade raconte pourquoi elle préfère travailler avec des voisins.', 'Elle prépare une orange.', 'Jade avait terminé son travail.', 'avait terminé', 'terminera', 'termine'],
  ['Avant la fermeture, Paul propose une nouvelle activité pour les enfants.', 'Il répare une horloge.', 'Paul choisira une autre date.', 'choisira', 'choisissait', 'a choisi'],
  ['À la fin, Lina remercie chaque personne pour sa contribution au projet.', 'Elle garde une enveloppe.', 'Lina reste pourtant très calme.', 'pourtant', 'donc', 'ensuite'],
]
export const sentenceAnswers = ['Demain, nous ouvrirons plus tôt.', 'Cette petite porte reste fermée.', 'Les voisins reviendront après le déjeuner.']
const connective = 'Chaque personne décrit ensuite son expérience avec précision pour aider le groupe à comprendre les difficultés rencontrées. Le responsable écoute les propositions puis inscrit les décisions dans un carnet commun. Tous les invités peuvent ensuite consulter ces notes avant de repartir ensemble vers leur maison.'
export const transcript = events.map((event, i) => [event[0], event[1], event[2], connective,
  i < sentenceAnswers.length ? sentenceAnswers[i] : 'La discussion continue tranquillement.'].join(' ')).join('\n\n')
export const fixtureInput = (sourceId = 'rfi-un-mot', id = 'invented-v2') => ({ sourceId, episodeId: `${sourceId}-${id}`,
  title: 'La rencontre imaginaire', pageUrl: `https://francaisfacile.rfi.fr/fr/podcasts/${sourceId}/${id}` })
/** The draft as a model wrote it before 12-04: gaps, discrimination and dictation quote the transcript. */
export function quotedFixtureCandidates() {
  return {
    gist: events.flatMap((event, i) => [0, 1].map((variant) => ({ focus: i < 2 ? 'gist' : 'detail',
      question: variant ? `Quel fait est décrit à l’étape ${i + 1} ?` : `Pourquoi évoque-t-on l’étape ${i + 1} ?`,
      options: [`Pour présenter la contribution du groupe ${i + 1}.`, `Pour annuler la rencontre ${i + 1}.`, `Pour annoncer une compétition ${i + 1}.`],
      answer: 0, evidence: event[0], explanationZh: `自编故事第 ${i + 1} 步。` }))),
    gaps: events.map((event) => { const answer = event[1].split(' ').at(-1).slice(0, -1); return { sentence: event[1].replace(answer, '___'), answer, explanationZh: '自编物品名。' } }),
    discrimination: events.map((event) => ({ sentence: event[2].replace(event[3], '___'), options: event.slice(3), answer: 0, evidence: event[2], explanationZh: '辨认自编句中实际使用的形式。' })),
    sentences: sentenceAnswers.map((answer, i) => ({ answer, cue: `听第 ${i + 1} 段最后的短句。`, explanationZh: '对照自编短句逐词核对。' })),
    points: events.map((event, i) => ({ summaryZh: `第 ${i + 1} 步的参与者与行动`, evidence: [event[0]] })),
  }
}
/** The current draft shape: gaps, discrimination and sentence dictation point at numbered sentences and words. */
export function fixtureCandidates() {
  const numbered = numberedSentences(transcript), quoted = quotedFixtureCandidates()
  const sentence = (text) => numbered.find((s) => s.text === text)
  const wordAt = (s, words) => s.words.findIndex((_, i) => s.words.slice(i, i + words.length).map((w) => w.text).join(' ') === words.join(' '))
  return { ...quoted,
    gaps: events.map((event) => { const s = sentence(event[1]), word = s.words.at(-1).text
      return { sentenceId: s.id, wordIndex: s.words.length - 1, word, explanationZh: '自编物品名。' } }),
    discrimination: events.map((event) => { const s = sentence(event[2]), key = event[3].split(' ')
      return { sentenceId: s.id, wordIndex: wordAt(s, key), wordCount: key.length, options: event.slice(3), answer: 0, explanationZh: '辨认自编句中实际使用的形式。' } }),
    sentences: sentenceAnswers.map((answer, i) => ({ sentenceId: sentence(answer).id, cue: `听第 ${i + 1} 段最后的短句。`, explanationZh: '对照自编短句逐词核对。' })),
  }
}
export const response = (raw) => ({ choices: [{ message: { content: JSON.stringify(raw) } }] })
export const provider = { complete: async () => response(fixtureCandidates()) }
export const guessProvider = { complete: async (body) => {
  const visible = JSON.parse(body.messages[1].content)
  // Two guessed comprehension candidates are discarded; the other fourteen survive.
  return response({ gist: visible.gist.map((_, i) => i < 2 ? 0 : 2), discrimination: visible.discrimination.map(() => 2), gaps: visible.gaps.map(() => 'inconnu') })
} }
export const retellText = 'Mina organise une rencontre. Nino accueille les participants. Zoé part avant le repas. Paul propose une activité.'
export const retellConnection = { complete: async (body) => {
  const { points, text } = JSON.parse(body.messages[1].content)
  return response({ items: points.map((point, i) => ({ pointId: point.id, status: ['covered', 'partial', 'wrong', 'missed'][i % 4],
    quote: i % 4 === 3 ? '' : text.split('. ')[Math.min(i % 4, 2)].replace(/\.$/u, ''), explanationZh: i % 4 === 2 ? '原文说的是解释制作过程。' : '' })) })
} }
