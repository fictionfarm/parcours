// Authored sentences and synthetic sine waves only. Never reads private-data/.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createPhase4Fixture } from '../phase4/create-fixture.mjs'

export const sentences = [
  'Mina entre dans le jardin.', 'Elle apporte un livre.', 'Elle regarde la fenêtre.', 'Elle porte une chemise.',
  'Elle cherche une chaise.', 'Elle invite sa voisine.', 'Elle prépare une soupe.', 'Elle revient dimanche.',
]
export const answers = ['jardin', 'livre', 'fenêtre', 'chemise', 'chaise', 'voisine', 'soupe', 'dimanche']
export const transcript = sentences.join(' ')
export const candidates = {
  gist: [
    { question: 'Que fait Mina au début ?', options: ['Elle arrive.', 'Elle dort.', 'Elle danse.'], answer: 0, evidence: sentences[0], explanationZh: '她走进花园。' },
    { question: 'Que fait-elle avec une autre personne ?', options: ['Elle lui propose de venir.', 'Elle lui téléphone.', 'Elle lui écrit.'], answer: 0, evidence: sentences[5], explanationZh: '她邀请邻居。' },
  ],
  gaps: answers.map((answer, i) => ({ sentence: sentences[i].replace(answer, '___'), answer, explanationZh: '自编测试的词义。' })),
}
export function fixtureQuestions(level = 'A1', dictation = true) {
  const early = ['A1', 'A2'].includes(level)
  return { filtered: true, level, transcript: { text: transcript, accuracy: dictation ? 'ocr-verified' : 'asr' }, transcriptVersion: 'authored-v1',
    questions: [...candidates.gist.slice(0, early ? 1 : 2).map((q) => ({ kind: 'gist', ...q })),
      ...(dictation ? candidates.gaps.slice(0, early ? 5 : 8).map((q) => ({ kind: 'gap', ...q, evidence: q.sentence.replace('___', q.answer) })) : [])] }
}
export async function createPhase5Fixture(destination) {
  const root = await createPhase4Fixture(destination)
  for (const id of ['latelier-a1', 'latelier-b1', 'latelier-b2', 'latelier-b1-cahier']) {
    const dir = join(root, 'textbooks', id)
    const book = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
    const medium = book.media[0]
    book.media = [medium]
    const short = { ...medium, id: 'phase5-short', file: 'phase5-short.wav', title: '音轨 2 · 自编短音轨', piste: 2 }
    if (id === 'latelier-a1') book.media.push(short)
    if (id === 'latelier-b1-cahier') medium.unit = null
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(book))
    const reliable = { kind: 'audio', mediaFile: medium.file, page: 2, text: transcript, accuracy: id === 'latelier-a1' ? 'ocr-verified' : 'joined', gradingEligible: true }
    // Two additional occurrences make the eight test word forms frequent.
    const corpus = { text: `Autres mots inventés : ${answers.join(', ')}. Encore : ${answers.join(', ')}.`, accuracy: 'ocr-verified', gradingEligible: true }
    await writeFile(join(dir, 'transcripts.json'), JSON.stringify(id.endsWith('cahier') ? [] : [reliable, ...(id === 'latelier-a1' ? [corpus,
      { ...reliable, mediaFile: short.file, text: 'Mina ouvre la porte.' },
    ] : [])]))
    if (id.endsWith('cahier')) await writeFile(join(dir, 'asr-drafts.json'), JSON.stringify([{ file: medium.file, text: transcript, accuracy: 'asr', segmentation: 'chunked-v2', truncated: false }]))
    // Four seconds lets Chromium observe real playback coverage without seeking.
    const rate = 8000, samples = rate * 4, wav = Buffer.alloc(44 + samples * 2)
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40)
    for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(Math.sin(i / rate * Math.PI * 440) * 1000), 44 + i * 2)
    await mkdir(join(dir, 'media'), { recursive: true }); await writeFile(join(dir, 'media', medium.file), wav)
    if (id === 'latelier-a1') await writeFile(join(dir, 'media', short.file), wav)
  }
  await writeFile(join(root, '.parcours-phase5-fixture'), 'authored-only\n')
  return root
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { to: { type: 'string' } } })
  if (!values.to) throw new Error('必须指定 --to 临时目录')
  console.log(await createPhase5Fixture(values.to))
}
