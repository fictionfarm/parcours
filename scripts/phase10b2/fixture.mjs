// All text/audio is authored test data, stored only in guarded temporary directories.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createTaskFixture, taskFixtureDraft } from '../phase10a/fixture.mjs'
export { taskFixtureDraft }
export const listeningText = 'Dans notre village imaginaire les voisins préparent une émission ensemble. Mina présente une promenade au jardin. Nino explique comment réparer une petite lampe. Zoé invite les enfants à dessiner des arbres. Le soir chacun raconte une découverte et remercie les participants. La prochaine rencontre aura lieu dans la salle municipale.'
export const listeningKey = createHash('sha256').update('phase10b2-authored-cache').digest('hex')
export const listeningVersion = createHash('sha256').update(listeningText).digest('hex')
export const listeningQuestions = Array.from({ length: 5 }, (_, i) => ({ kind: 'gist', focus: i ? 'detail' : 'gist', itemId: `phase10b2-${i}`,
  question: `Quel projet est présenté à l’étape ${i + 1} ?`, options: [`Le projet du groupe ${i + 1}.`, `Le projet du village ${i + 2}.`, `Le projet de la classe ${i + 3}.`],
  answer: i % 3, evidence: 'Mina présente une promenade au jardin.', explanationZh: '自编听力要点。' }))
  .concat([{ kind: 'gap', itemId: 'phase10b2-gap', sentence: 'Le soir chacun raconte une ___ et remercie les participants.', answer: 'découverte',
    evidence: 'Le soir chacun raconte une découverte et remercie les participants.', explanationZh: '自编听写词。' }])
export const listeningCache = { questions: listeningQuestions, points: [], filtered: true, level: 'A1', levelSource: 'unit',
  transcript: { text: listeningText, accuracy: 'original' }, transcriptVersion: listeningVersion, cacheKey: listeningKey }
export function listeningRow({ sessionId = 'prior-listening', episodeId = 'prior-episode', sourceId = 'rfi-un-mot', score = 3, total = 6, ...rest } = {}) {
  return { kind: 'blind', sourceId, episodeId, sessionId, title: 'Épisode entièrement inventé', correct: score, total,
    comprehension: { correct: score, total }, discrimination: { correct: 0, total: 0 }, sentenceDictation: { correct: 0, total: 0 }, gaps: 0, gapsCorrect: 0,
    seconds: 5, replayed: false, ...rest }
}
export function silentWav() {
  const bytes = 8000 * 2, wav = Buffer.alloc(44 + bytes)
  wav.write('RIFF'); wav.writeUInt32LE(36 + bytes, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(bytes, 40)
  return wav
}
export async function createListeningTaskFixture(content, directory, weak = true, now = new Date()) {
  await createTaskFixture(content, directory)
  const folder = join(content, 'textbooks/latelier-a1'), path = join(folder, 'manifest.json')
  const book = JSON.parse(await readFile(path, 'utf8'))
  // Two eligible completed-unit tracks, a listen-only track, and one current-unit track.
  book.media = [1, 2, 3, 4].map((n) => ({ id: `audio-${n}`, kind: 'audio', file: `audio-${n}.wav`, page: n === 4 ? 4 : 2,
    unit: n === 4 ? '1' : '0', piste: n, title: `Audio inventé ${n}` }))
  await writeFile(path, JSON.stringify(book))
  await mkdir(join(folder, 'media'))
  for (const m of book.media) await writeFile(join(folder, 'media', m.file), silentWav())
  await writeFile(join(folder, 'transcripts.json'), JSON.stringify(book.media.map((m) => ({ kind: 'audio', mediaFile: m.file,
    sourceRef: { kind: 'textbook', id: book.id, media: m.id, unit: m.unit }, text: m.id === 'audio-3' ? 'Bonjour.' : listeningText,
    accuracy: 'original', gradingEligible: true, pairingConfirmed: true }))))
  const at = new Date(now.getTime() - 86400000).toISOString()
  await appendFile(join(directory, 'mainline.jsonl'), book.media.filter((m) => m.unit === '0').map((m) => JSON.stringify({ type: 'listened', at,
    sourceRef: { kind: 'textbook', id: book.id, media: m.id, unit: m.unit, label: book.title }, played: 1, duration: 1, sessionId: `fixture-play-${m.id}` })).join('\n') + '\n')
  if (weak) {
    const attempts = Array.from({ length: 6 }, (_, i) => ({ at, id: `reading-${i}`, sessionId: 'prior-reading', groupId: 'prior-group', questionId: `q-${i}`,
      questionType: 'comprehension', level: 'B2', grading: 'auto', accuracy: 'original', answer: '0', correct: true,
      material: { kind: 'cahiers', id: 'prior-fixture', label: 'Texte inventé', range: { unit: 'character', from: 0, to: 50 } } }))
    await writeFile(join(directory, 'material-attempts.jsonl'), attempts.map((r) => JSON.stringify(r)).join('\n') + '\n')
    await writeFile(join(directory, 'listening.jsonl'), JSON.stringify(listeningRow({ at })) + '\n')
  }
  await mkdir(join(directory, 'listening-questions'))
  await writeFile(join(directory, 'listening-questions', `${listeningKey}.json`), JSON.stringify(listeningCache))
  await writeFile(join(directory, '.phase10b2-fixture'), 'authored-only\n')
}
