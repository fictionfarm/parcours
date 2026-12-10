// Explicit local Whisper check. No remote providers, downloads, or content writes.
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { textbookListeningText, resolveTextbookTrack } from '../../server/listeningMaterials.mjs'
import { safePath } from '../../server/textbooks/paths.mjs'
import { closeTranscriptionEngine, preferredInstalledModelId, transcribeAudioPath } from '../../server/transcription.mjs'
import { MIN_GIST_WORDS, listeningWords } from '../../server/listeningRules.mjs'

const { values } = parseArgs({ options: { content: { type: 'string' }, book: { type: 'string' }, media: { type: 'string' }, force: { type: 'boolean' } } })
if (!values.content || !values.book || !values.media) throw new Error('用法：node scripts/phase5/transcribe.mjs --content 内容库 --book 书编号 --media 媒体编号 [--force]')
const directory = await mkdtemp(join(tmpdir(), 'parcours-phase5-whisper-'))
try {
  const input = { textbook: values.book, media: values.media }, options = { content: values.content, directory }
  if (values.force) {
    const track = await resolveTextbookTrack(input, options), model = preferredInstalledModelId()
    if (!model) throw new Error('没有已安装的 Whisper 模型，不自动下载。')
    const audio = await safePath(join(values.content, 'textbooks', values.book), `media/${track.medium.file}`)
    const result = await transcribeAudioPath(audio, model)
    await writeFile(join(directory, 'whisper-check.json'), JSON.stringify(result), { mode: 0o600 })
    console.log(JSON.stringify({ directory, modelId: model, characters: result.text.length, truncated: result.truncated, segmentation: result.segmentation }, null, 2))
    if (result.truncated || !result.text.trim()) process.exitCode = 1
  } else {
    const result = await textbookListeningText(input, options)
    console.log(JSON.stringify({ directory, accuracy: result.accuracy, reliable: result.reliable, characters: result.text?.length,
      listenOnly: result.material.listenOnly || !result.reliable && listeningWords(result.text).length < MIN_GIST_WORDS, version: result.version }, null, 2))
  }
} finally { await closeTranscriptionEngine() }
