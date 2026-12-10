import prompts from '../../../content/mainline/prompts.json'
export const QUANTITIES = {
  A1: { grammar: 10, words: prompts.words.A1, speakingSeconds: prompts.speakingSeconds.A1, paragraphs: 2, fluency: 10 },
  A2: { grammar: 10, words: prompts.words.A2, speakingSeconds: prompts.speakingSeconds.A2, paragraphs: 3, fluency: 10 },
  B1: { grammar: 10, words: prompts.words.B1, speakingSeconds: prompts.speakingSeconds.B1, paragraphs: 4, fluency: 10 },
  B2: { grammar: 10, words: prompts.words.B2, speakingSeconds: prompts.speakingSeconds.B2, paragraphs: 5, fluency: 10 },
} as const
