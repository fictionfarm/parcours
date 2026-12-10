export * from '../../server/listening.mjs'
export * from '../../server/blindListening.mjs'
export * from '../../server/listeningQuestions.mjs'
import { rfiPageUrl, rfiText } from '../../tests/fixtures/materialPrompts.mjs'
export const nextBlindListening = async () => ({ source: { id: 'rfi-un-mot', name: 'Atelier inventé', minutes: 1 },
  episode: { id: 'phase8b-rfi-invented', title: 'Une rencontre inventée', pageUrl: rfiPageUrl, audioUrl: '/__phase8b-audio.wav', publishedAt: '2026-11-05', duration: '00:01' } })
export const fetchRfiTranscript = async () => rfiText
export const listeningQuestions = async () => ({ filtered: true, level: 'A1', questions: [
  { kind: 'gist', question: 'Où Léa arrive-t-elle ?', options: ['Au petit atelier', 'À la gare', 'Au marché'], answer: 0,
    evidence: rfiText.split('. ')[0] + '.', explanationZh: '自编故事发生在工作室。' },
  { kind: 'gap', sentence: 'Elle ouvre la boîte avec une clé en ___.', answer: 'bois', evidence: 'Elle ouvre la boîte avec une clé en bois.', explanationZh: '钥匙用木头制作。' },
] })
