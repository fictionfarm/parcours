// Authored material only. No reads from the learner's content or records.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { noSymlinks } from '../../server/textbooks/paths.mjs'
import authored from '../../tests/fixtures/chunks.json' with { type: 'json' }
export const authoredChunks = authored.units['0']
const json = (value) => `${JSON.stringify(value, null, 2)}\n`
export const sourceRef = { kind: 'textbook', id: 'latelier-a1', unit: '0', label: 'Livre inventé' }
async function freshDirectory(directory) {
  const root = resolve(directory)
  if (![resolve(tmpdir()) + sep, '/private/tmp/', '/tmp/'].some((prefix) => root.startsWith(prefix))) throw new Error('夹具只能写临时目录')
  await noSymlinks(root, { missing: true })
  const entries = await readdir(root).catch((e) => { if (e.code === 'ENOENT') return []; throw e })
  if (entries.length) throw new Error('夹具需要空目录')
  await mkdir(root, { recursive: true })
  return root
}
export async function createChunkFixture(content, learn) {
  const root = await freshDirectory(content), directory = await freshDirectory(learn), textbook = join(root, 'textbooks/latelier-a1')
  await mkdir(textbook, { recursive: true })
  await writeFile(join(textbook, 'manifest.json'), json({ schemaVersion: 1, id: sourceRef.id, sourceRef, title: 'Livre inventé', format: 'scan', pageCount: 2,
    pages: [2, 3].map((page) => ({ key: String(page), page, order: page, width: 600, height: 800, sourceRef: { ...sourceRef, page } })),
    units: [{ unit: '0', title: 'Unité inventée', startPage: 2, endPage: 3, sections: [] }], sections: [], media: [] }))
  await writeFile(join(textbook, 'chunks.json'), json(authored))
  await writeFile(join(directory, '.phase9b-fixture'), 'authored-only\n')
  await resetChunkLearning(directory)
}
export async function resetChunkLearning(directory) {
  await noSymlinks(directory)
  if (await readFile(join(directory, '.phase9b-fixture'), 'utf8') !== 'authored-only\n') throw new Error('只能重置本次自编夹具档案')
  for (const file of ['attempts.jsonl', 'fluency.jsonl', 'mainline.jsonl', 'textbook.jsonl', 'flags.jsonl', 'reading.jsonl', 'listening.jsonl', 'writing.jsonl', 'speaking.jsonl']) await writeFile(join(directory, file), '')
}
