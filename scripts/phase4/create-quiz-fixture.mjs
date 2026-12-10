// Extends the authored phase-4 fixture, never reads a trial profile or private-data.
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { createPhase4Fixture } from './create-fixture.mjs'

export async function createQuizFixture(destination) {
  const root = await createPhase4Fixture(destination), folder = join(root, 'acfle')
  const exercises = JSON.parse(await readFile(join(folder, 'exercises.json'), 'utf8'))
  exercises.push(...Array.from({ length: 50 }, (_, index) => ({
    id: `acfle:quiz-invente:${index + 1}`, kind: 'blank', prompt: `Phrase inventée ${index + 1} : le jardin est {{1}}.`,
    blindCheck: { status: 'agree' }, instruction: 'Complétez avec un adjectif.', blanks: 1, answers: [['calme']],
    sourceRef: { kind: 'acfle', id: 'quiz-invente', label: '单元测验 · 自编夹具' }, level: 'A1',
  })))
  const raw = `${JSON.stringify(exercises, null, 2)}\n`
  const map = JSON.parse(await readFile(join(folder, 'unit-map.json'), 'utf8'))
  map.units['latelier-a1:0'] = exercises.map((item) => item.id)
  map.exercisesSha256 = createHash('sha256').update(raw).digest('hex')
  await writeFile(join(folder, 'exercises.json'), raw)
  await writeFile(join(folder, 'unit-map.json'), JSON.stringify(map))
  return root
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { to: { type: 'string' } } })
  if (!values.to) throw new Error('必须指定 --to 临时目录')
  console.log(await createQuizFixture(values.to))
}
