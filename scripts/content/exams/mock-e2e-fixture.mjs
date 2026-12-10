// Standalone authored mock paper. Fixture-only clock shortening: production code
// still reads manifest durations and the fixed DELF/DALF fallback table.
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { writeFixtureSource, fixturePdf, candidateText, fixtureId } from './fixture.mjs'
import { importExams } from './import.mjs'
const root = process.argv[2]
if (!root) throw new Error('需要一个新临时目录')
await writeFixtureSource(join(root, 'source'), { audio: true })
await writeFile(join(root, 'source', fixtureId, 'candidat.pdf'), fixturePdf([
  candidateText(), candidateText('ce'),
  'Production écrite\nEXERCICE 1 10 points\nInventez une invitation pour une fête imaginaire.\nEXERCICE 2 15 points\nImaginez une réponse à cette invitation.',
  'Production orale\nEXERCICE 1 10 points\nDécrivez un objet imaginaire.\nEXERCICE 2 15 points\nInventez une conversation au sujet de cet objet.',
]))
const { manifests, failures } = await importExams({ from: join(root, 'source'), to: join(root, 'content'), report: join(root, 'import-report.md') })
if (failures.length) throw new Error('自编夹具导入失败')
for (const manifest of manifests) {
  manifest.sections.co.durationMinutes = 12 / 60
  manifest.sections.ce.durationMinutes = 120 / 60
  manifest.sections.pe.durationMinutes = 120 / 60
  manifest.sections.po.preparationMinutes = 3 / 60
  manifest.sections.po.durationMinutes = 60 / 60
  manifest.fingerprint += '-mock-clock-fixture'
  await writeFile(join(root, 'content', 'exams', manifest.id, 'manifest.json'), JSON.stringify(manifest))
}
await mkdir(join(root, 'screenshots'), { recursive: true })
console.log(`阶段 6b-1 自编夹具：${resolve(root)}`)
