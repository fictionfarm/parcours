// All pages, audio, questions and records are authored; inherited writer checks empty temporary roots.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createListeningTaskFixture, listeningRow, listeningCache } from '../phase10b2/fixture.mjs'
import { transcript } from '../listening-v2/fixture.mjs'
export async function createContinuityFixture(root, profile) {
  const directory = join(root, profile, 'learn'), content = join(root, profile, 'content')
  await createListeningTaskFixture(content, directory, false)
  await mkdir(join(root, profile, 'evidence'), { recursive: true })
  // Start at A1 unit zero, without any personal or completed-unit records.
  for (const file of ['textbook', 'attempts', 'writing', 'speaking', 'fluency', 'mainline']) await writeFile(join(directory, `${file}.jsonl`), '')
  const bookRoot = join(content, 'textbooks/latelier-a1')
  for (const page of [2, 3]) await writeFile(join(bookRoot, `text/${page}.json`), JSON.stringify({ paragraphs: [{ text: '2. Écoutez toutes les phrases puis associez les couleurs et les nombres aux images de cette page. '.repeat(5) }] }))
  if (profile === 'empty') {
    const book = JSON.parse(await readFile(join(bookRoot, 'manifest.json'), 'utf8')); book.media = []
    await writeFile(join(bookRoot, 'manifest.json'), JSON.stringify(book))
  }
  if (profile === 'redo') await writeFile(join(directory, 'listening.jsonl'), JSON.stringify(listeningRow({ sessionId: 'legacy-11c', sourceId: 'latelier-a1', episodeId: 'latelier-a1:audio-1',
    at: '2026-11-06T00:00:00.000Z', sourceRef: { kind: 'textbook', id: 'latelier-a1', media: 'audio-1', unit: '0', label: 'Livre inventé A1 · audio-1' }, questionCacheKey: listeningCache.cacheKey })) + '\n')
  if (profile === 'zero') {
    const file = join(bookRoot, 'transcripts.json'), rows = JSON.parse(await readFile(file, 'utf8'))
    rows[0].text = transcript
    await writeFile(file, JSON.stringify(rows))
  }
}
