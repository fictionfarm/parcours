// Authored fixtures only; no RFI, magazine or private source text.
import { paragraphs, loadFixtureMaterial } from './materialQuestions.mjs'
export const rfiPageUrl = 'https://francaisfacile.rfi.fr/fr/podcasts/un-mot-une-histoire/20261105-atelier-invente'
export const rfiText = paragraphs.join('\n\n')
export const promptFixture = () => ({ prompts: [
  { kind: 'writing', questionFr: 'Décrivez un objet que vous utilisez pour une activité avec des amis.',
    explanationZh: '写你和朋友一起活动时使用的一件物品，不需要复述故事。', anglesZh: ['说说这件物品的颜色和用途。'], evidence: [paragraphs[0].split('. ')[0] + '.'] },
  { kind: 'speaking', questionFr: 'Quelle activité aimez-vous faire avec des amis ? Pourquoi ?',
    explanationZh: '说说你喜欢和朋友一起做的事。', anglesZh: ['你们在哪里见面？', '你会带什么物品？'], evidence: ['Elle ouvre la boîte avec une clé en bois.'] },
] })
export async function loadPhase8bMaterial(input) {
  return input.kind === 'rfi' ? { title: 'Un atelier inventé', accuracy: 'original', text: rfiText } : loadFixtureMaterial(input)
}
