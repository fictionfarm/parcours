// Authored here for automated checks. No source material or private excerpts.
import literature from './material-literature.json' with { type: 'json' }
export { literature }
export const paragraphs = literature.paragraphs
export const articleId = 'article-aaaaaaaaaaaaaa'
export const articleReading = {
  issue: { id: 'cahiers-fixture', title: 'Cahier inventé', number: 1 },
  article: { id: articleId, title: 'Les lanternes inventées', questionZh: '保留的自编思考题', readMinutes: 1, wordCount: 70, level: 'A1', pages: [2, 3],
    spreads: paragraphs.map((text, index) => ({ page: index + 2, text, wordCount: 35 })) },
}
const base = { evidence: paragraphs[0].split('. ')[0] + '.', explanationZh: '自编原文明说了时间和物品。' }
export function fixtureCandidates(level = 'A1') {
  const comprehension = [
    ['Quand Léa arrive-t-elle ?', ['À huit heures', 'À dix heures', 'À midi']],
    ['Combien de rubans Léa apporte-t-elle ?', ['Trois', 'Quatre', 'Cinq']],
    ['De quelle couleur sont les rubans ?', ['Bleus', 'Jaunes', 'Noirs']],
    ['Où Léa apporte-t-elle les rubans ?', ['Au petit atelier', 'À la gare', 'Au marché']],
    ['Qui apporte les rubans ?', ['Léa', 'Malik', 'Nora']],
    ['Que porte Léa ?', ['Des rubans', 'Des fleurs', 'Des lettres']],
    ['Quel objet Léa utilise-t-elle ?', ['Une clé en bois', 'Un couteau', 'Un bâton']],
    ['Que cherche Léa ?', ['Le ruban rouge', 'Un livre', 'Un chapeau']],
    ['Quelle matière est citée ?', ['Le bois', 'Le verre', 'Le métal']],
  ].map(([question, options], index) => ({ ...base, kind: 'comprehension', question, options, answer: 0,
    evidence: index < 6 ? base.evidence : index === 7 ? 'Elle a beau chercher, le ruban rouge reste introuvable.' : 'Elle ouvre la boîte avec une clé en bois.' }))
  const vocabulary = ['rubans', 'atelier', 'apporte', 'bleus', 'petit', 'trois'].map((term) => ({ ...base, kind: 'vocabulary', term,
    question: `Que signifie « ${term} » dans cette phrase ?`, options: ['A1', 'A2'].includes(level) ? ['此处的意思', '另一含义', '无关含义'] : ['Le sens ici', 'Un autre sens', 'Un sens différent'], answer: 0 }))
  const rewrites = [1, 2, 3].map((index) => ({ ...base, kind: 'rewrite', structure: 'a beau chercher',
    evidence: 'Elle a beau chercher, le ruban rouge reste introuvable.', question: `Récrivez la phrase ${index} avec « avoir beau ».`,
    sentence: `Paul travaille ${index} heures, mais il ne termine pas.`, referenceAnswer: `Paul a beau travailler ${index} heures, il ne termine pas.` }))
  return { questions: [...comprehension, ...vocabulary, ...rewrites] }
}
export async function loadFixtureMaterial(input) {
  if (input.kind === 'literature') return { title: literature.title, accuracy: 'original', paragraphs }
  return { title: articleReading.article.title, accuracy: input.id.endsWith('b') ? 'ocr' : 'original', pages: articleReading.article.spreads }
}
export const response = (value) => ({ choices: [{ message: { content: JSON.stringify(value) } }] })
