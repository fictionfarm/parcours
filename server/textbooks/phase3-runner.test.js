// @vitest-environment node
import { afterEach, expect, it } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { prepareImport } from '../../scripts/phase3/reimport.mjs'
import { digest } from '../../scripts/content/textbooks/files.mjs'
import { ASR_MODEL } from '../../scripts/content/textbooks/scans.mjs'

const roots = []
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }) })
async function put(root, file, value) { const path = join(root, file); await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value)) }
it('reads all round-6 inputs from an explicit external cache and confines outputs to this worktree tmp', async () => {
  const root = await mkdtemp(join(tmpdir(), 'phase3-cache-')); roots.push(root)
  const cacheRoot = join(root, 'cache'), privateRoot = join(root, 'private'), book = 'latelier-b1', text = 'Une phrase inventée.', audio = 'invented audio'
  for (const map of ['round4/shape-glyphs.json', 'round3/learned-glyphs.json', 'reviewed-glyphs.json', 'round3/reviewed-glyphs.json', 'round4/reviewed-glyphs.json']) await put(cacheRoot, map, {})
  await put(privateRoot, `textbook-review/${book}-joined.json`, {})
  await put(privateRoot, 'lexique/Lexique4.1/Lexique4.1.tsv', 'ortho\tphon\n')
  await mkdir(join(privateRoot, 'educadhoc-backup/9782278096121/9782278096121'), { recursive: true })
  for (const kind of ['render', 'ocr']) await mkdir(join(cacheRoot, kind, book), { recursive: true })
  const library = `round5-content/textbooks/${book}`
  await put(cacheRoot, `${library}/manifest.json`, { pages: [{ key: '1' }], media: [{ kind: 'audio', file: 'one.mp3', piste: 1 }] })
  await put(cacheRoot, `${library}/text/1.json`, { text }); await put(cacheRoot, `${library}/media/one.mp3`, audio)
  const name = `round6-native-cache/${book}/epub-asr/${digest(audio)}-${ASR_MODEL}-chunked-v2.json`
  await put(cacheRoot, name, { segmentation: 'chunked-v2', referenceHash: digest(text), text, dropped: [], continuations: [], audioSeconds: 1, segments: [{ t0Ms: 0, t1Ms: 1000 }] })
  const to = resolve('tmp/phase3/runner-test-output')
  const result = await prepareImport({ book, cacheRoot, privateRoot, to })
  expect(result.audioCount).toBe(1)
  expect(result.options.to).toBe(to)
  expect(result.options.renderDirectory).toBe(join(cacheRoot, 'render', book))
  expect((await result.options.transcribe(join(cacheRoot, library, 'media/one.mp3'), ASR_MODEL)).text).toBe(text)
  await expect(prepareImport({ book, cacheRoot, privateRoot, to: privateRoot })).rejects.toThrow('当前工作目录')
  await rm(join(cacheRoot, name))
  await expect(prepareImport({ book, cacheRoot, privateRoot, to })).rejects.toMatchObject({ code: 'ENOENT' })
})
