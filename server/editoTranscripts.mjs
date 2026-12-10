// Édito B2 transcripts made on this Mac (练习册 has no official one): Whisper runs locally
// (transcription.mjs) and the text is kept in this profile's learn folder only
// (edito-transcripts.json), so it rides in this profile's backup and nowhere else.
//
// Nothing here sends Édito text or audio to a model service: the transcript is only ever
// produced by the local engine and only ever read back by the Édito pages for a local comparison.
import { join } from 'node:path'
import { readJsonTolerant, serialized, writeFileAtomic } from './safeFiles.mjs'
import { preferredInstalledModelId, transcribeEditoAudio } from './transcription.mjs'

export const EDITO_TRANSCRIPTS_FILE = 'edito-transcripts.json'
const COLLECTIONS = new Set(['student', 'workbook'])

/** Messages follow errorStatus.mjs's wording rules (无效 → 422, 尚未安装 → 409). */
export class EditoTranscriptError extends Error {
  constructor(message, statusCode = 422) { super(message); this.statusCode = statusCode }
}

function trackKey(collection, trackNumber) {
  if (!COLLECTIONS.has(collection)) throw new EditoTranscriptError('Édito B2 音频来源无效。')
  if (!Number.isInteger(trackNumber) || trackNumber < 1 || trackNumber > 999) throw new EditoTranscriptError('音轨编号无效。')
  return `${collection}:${trackNumber}`
}

/**
 * `directory` is the learn folder (learnStore.directory). `transcribe(collection, track, modelId)`
 * is the local Whisper call; `preferredModel()` names the installed model to use when none is given.
 */
const NEWER = '这里的转写记录是新版 Parcours 写的，这个版本不改动它。请更新 App 后再转写。'

export function createEditoTranscriptStore({ directory, transcribe = transcribeEditoAudio, preferredModel = () => preferredInstalledModelId() }) {
  const path = () => join(directory(), EDITO_TRANSCRIPTS_FILE)
  // Written by a newer Parcours: read what can be read, never written over (nor taken for damaged).
  const newer = (value) => Number.isInteger(value?.schemaVersion) && value.schemaVersion > 1
  // Not the expected shape counts as damaged too: kept beside itself before a transcription writes over it.
  const readAll = async (options) => readJsonTolerant(path(), { schemaVersion: 1, tracks: {} },
    { valid: (value) => newer(value) || (value.schemaVersion === 1 && value.tracks && typeof value.tracks === 'object' && !Array.isArray(value.tracks)), ...options })
  return {
    /** The saved transcript of one track, or `{ transcript: null }`. */
    async get(collection, trackNumber) {
      const key = trackKey(collection, trackNumber)
      const saved = (await readAll()).tracks?.[key]
      return typeof saved?.text === 'string' ? { transcript: saved.text, modelId: saved.modelId, at: saved.at } : { transcript: null }
    },
    /** Transcribes one track on this Mac and keeps the result in this profile. */
    async transcribe(collection, trackNumber, modelId) {
      const key = trackKey(collection, trackNumber)
      const model = modelId || preferredModel()
      if (!model) throw new EditoTranscriptError('尚未安装本机转写模型。可以在 设置 里下载。', 409)
      // Checked before Whisper runs (minutes of work), and again before the write.
      if (newer(await readAll())) throw new EditoTranscriptError(NEWER, 409)
      const result = await transcribe(collection, trackNumber, model)
      const text = String(result?.text ?? '').trim()
      if (!text) throw new EditoTranscriptError('本机转写没有听出内容。', 422)
      const entry = { text, modelId: result.modelId ?? model, at: new Date().toISOString() }
      await serialized(path(), async () => {
        const all = await readAll({ forWrite: true })
        if (newer(all)) throw new EditoTranscriptError(NEWER, 409)
        all.tracks[key] = entry
        await writeFileAtomic(path(), `${JSON.stringify(all, null, 2)}\n`)
      })
      return { transcript: entry.text, modelId: entry.modelId, at: entry.at }
    },
  }
}
