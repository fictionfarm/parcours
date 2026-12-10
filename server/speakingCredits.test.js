import { describe, expect, it } from 'vitest'
import { stripSubtitleCredits } from './speaking.mjs'

describe('Whisper 在边缘编出的字幕署名', () => {
  it.each([
    ['Sous-titrage MFP. Bonjour tout le monde et bienvenue.', 'Bonjour tout le monde et bienvenue.'],
    ["Bonjour, je m'appelle Lina. Sous-titres réalisés par la communauté d'Amara.org", "Bonjour, je m'appelle Lina."],
    ["Sous-titrage ST' 501", ''],
    ["J'aime les sous-titres. Sous-titrage FR.", "J'aime les sous-titres."],
  ])('删掉开头或结尾整句的署名：%s', (input, output) => expect(stripSubtitleCredits(input)).toBe(output))
  it.each([
    'Je regarde des films avec des sous-titres en français.',
    'Merci. Au revoir.',
    "Mon site est lina.fr et j'aime lire.",
    'Bonjour. Sous-titrage MFP. Je suis étudiante.',
  ])('真实的话不动，中间的句子也不动：%s', (input) => expect(stripSubtitleCredits(input)).toBe(input))
})
