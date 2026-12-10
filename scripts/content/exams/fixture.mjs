// Entirely authored here. No official exam text, images or recordings.
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { importExams } from './import.mjs'

export const fixtureId = 'delf-a1-sujet-fixture-tp'
export const candidateText = (section = 'co') => `${section === 'co' ? "Compréhension de l'oral" : 'Compréhension des écrits'} 25 points
Durée : 30 minutes
EXERCICE 1 15 points
1. Choisissez la couleur du carnet. 5 points
A. Bleu. B. Rouge. C. Vert.
2. Choisissez le lieu du rendez-vous. 4 points
A. Le parc. B. La gare. C. La mairie.
3. Le carnet est neuf ? 1 point
Vrai / Faux
4. Inventez une phrase pour demander ce carnet. 5 points
EXERCICE 2 10 points
Image A : un arbre
Image B : une maison
Image C : un nuage
Situations 1 et 2. Une image ne correspond pas.`
export const answerText = (section = 'co') => `${section === 'co' ? "Compréhension de l'oral" : 'Compréhension des écrits'} 25 points
EXERCICE 1 15 points
1 A. Bleu. 5 points
2 B. 4 points
3 Vrai 1 point
4 Toute formulation cohérente est acceptée. 5 points
EXERCICE 2 10 points
5 points par réponse
Image A : situation n° 2
Image B : situation n° 1
Image C : xxxxxxxxxxx`

// Minimal valid PDF with an original Helvetica text layer, built without a new dependency.
export function fixturePdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  const kids = []
  for (const text of pages) {
    const pageId = objects.length + 1, streamId = pageId + 1; kids.push(`${pageId} 0 R`)
    const ascii = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/n°/gu, '').replace(/[’]/gu, "'")
    const escaped = ascii.split('\n').map((s) => s.replace(/[\\()]/gu, '\\$&'))
    const stream = `BT /F1 11 Tf 40 795 Td 17 TL ${escaped.map((s, i) => `${i ? 'T* ' : ''}(${s}) Tj`).join('\n')} ET`
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`
  let pdf = '%PDF-1.4\n', offsets = [0]
  objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${obj}\nendobj\n` })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}

export async function writeFixtureSource(root, { audio = false } = {}) {
  const directory = join(root, fixtureId); await mkdir(directory, { recursive: true })
  for (const [file, pages] of Object.entries({
    'candidat.pdf': [candidateText(), candidateText('ce'), 'Production écrite\nDurée : 20 minutes\nÉcrivez une carte pour inviter un ami.', 'Production orale\nPrésentez votre objet préféré.'],
    'corrige.pdf': [answerText(), answerText('ce')],
    'transcription.pdf': ["Transcription\nLe carnet bleu est neuf. Le rendez-vous est à la gare."],
    'grille-pe.pdf': ['Production écrite\nGrille\nClarté inventée, Détails inventés, Cohérence inventée : 25 points.'],
    'grille-po.pdf': ['Production orale\nGrille\nParler de son objet : 25 points.'],
  })) await writeFile(join(directory, file), fixturePdf(pages))
  if (audio) await promisify(execFile)(process.env.FFMPEG_PATH ?? 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-codec:a', 'libmp3lame', join(directory, 'integral.mp3')])
  return directory
}


export const mixedFixtureId = 'delf-a1-sujet-mixed-tp'
export async function writeReviewFixtures(root) {
  const mixed = join(root, mixedFixtureId); await mkdir(mixed, { recursive: true })
  const candidate = candidateText().split('EXERCICE 2')
  await writeFile(join(mixed, 'candidat.pdf'), fixturePdf([candidate[0], 'EXERCICE 2' + candidate[1]]))
  await writeFile(join(mixed, 'corrige.pdf'), fixturePdf([answerText().replace('5 points par réponse', 'Vérifiez le score global de cet exercice.')]))
  const materials = join(root, 'delf-a1-grilles-fixture'); await mkdir(materials, { recursive: true })
  await writeFile(join(materials, 'grille-pe.pdf'), fixturePdf(['Production écrite\nGrille de la fiction : la consigne vaut 25 points.']))
  const browse = join(root, 'delf-a1-sujet-browse-tp'); await mkdir(browse, { recursive: true })
  await writeFile(join(browse, 'candidat.pdf'), fixturePdf(['Production écrite\nInventez une petite histoire de votre choix.']))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv[2]
  if (!root) throw new Error('用法：node scripts/content/exams/fixture.mjs <新临时目录>')
  await writeFixtureSource(join(root, 'source'), { audio: true })
  await writeReviewFixtures(join(root, 'source'))
  const result = await importExams({ from: join(root, 'source'), to: join(root, 'content'), report: join(root, 'import-report.md') })
  if (result.failures.length) throw new Error(JSON.stringify(result.failures))
  console.log(`自编夹具：${resolve(root, 'content')}；${result.manifests.find((m) => m.id === fixtureId).sections.co.autoPoints} 分可自动判分`)
}
