import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { APP_SUPPORT_EDITO_ROOT, editoContentLocation } from './edito.mjs'
import { createEditoTranscriptStore, EDITO_TRANSCRIPTS_FILE } from './editoTranscripts.mjs'

const folders = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
function learnFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'parcours-edito-learn-'))
  folders.push(folder)
  return folder
}

describe('editoContentLocation', () => {
  it('names the library folder and the transcript index in one place', () => {
    expect(editoContentLocation({ environment: {} }).root).toBe(resolve(APP_SUPPORT_EDITO_ROOT))
    expect(editoContentLocation({ environment: { PARCOURS_LIBRARY_ROOT: '/tmp/edito-elsewhere' } }).root).toBe('/tmp/edito-elsewhere')
    expect(editoContentLocation({ root: '/tmp/a', transcriptPath: '/tmp/b.json', environment: {} })).toEqual({ root: '/tmp/a', transcriptIndex: '/tmp/b.json', materialsRoot: '/tmp/a' })
    expect(editoContentLocation({ environment: { PARCOURS_EDITO_TRANSCRIPTS: '/tmp/index.json' } }).transcriptIndex).toBe('/tmp/index.json')
  })
})

describe('Édito transcripts made on this Mac', () => {
  it('runs the local engine once, keeps the text in this profile and reads it back', async () => {
    const directory = learnFolder()
    const transcribe = vi.fn().mockResolvedValue({ text: ' Une phrase inventée. ', modelId: 'demo-base' })
    const store = createEditoTranscriptStore({ directory: () => directory, transcribe, preferredModel: () => 'demo-base' })
    expect(await store.get('workbook', 3)).toEqual({ transcript: null })
    const made = await store.transcribe('workbook', 3)
    expect(transcribe).toHaveBeenCalledWith('workbook', 3, 'demo-base')
    expect(made).toMatchObject({ transcript: 'Une phrase inventée.', modelId: 'demo-base' })
    expect(await store.get('workbook', 3)).toMatchObject({ transcript: 'Une phrase inventée.' })
    const file = JSON.parse(readFileSync(join(directory, EDITO_TRANSCRIPTS_FILE), 'utf8'))
    expect(file.tracks['workbook:3'].text).toBe('Une phrase inventée.')
  })

  it('reads an index written by a newer Parcours but never writes over it', async () => {
    const directory = learnFolder()
    const newer = '{"schemaVersion": 2, "tracks": {"workbook:1": {"text": "Gardée."}}, "extra": true}'
    writeFileSync(join(directory, EDITO_TRANSCRIPTS_FILE), newer)
    let whisper = 0
    const store = createEditoTranscriptStore({ directory: () => directory, transcribe: async () => { whisper++; return { text: 'Nouvelle.' } }, preferredModel: () => 'demo-base' })
    expect(await store.get('workbook', 1)).toMatchObject({ transcript: 'Gardée.' })
    await expect(store.transcribe('workbook', 3)).rejects.toMatchObject({ statusCode: 409 })
    expect(whisper).toBe(0) // refused before the minutes of local transcription, not after
    expect(readFileSync(join(directory, EDITO_TRANSCRIPTS_FILE), 'utf8')).toBe(newer)
    expect(readdirSync(directory).some((name) => name.includes('.damaged-'))).toBe(false)
  })

  it('keeps a transcript index of another shape beside itself before writing a new one', async () => {
    const directory = learnFolder()
    writeFileSync(join(directory, EDITO_TRANSCRIPTS_FILE), '{"schemaVersion": 0, "tracks": {"workbook:1": {"text": "Gardée."}}}')
    const store = createEditoTranscriptStore({ directory: () => directory, transcribe: async () => ({ text: 'Nouvelle.' }), preferredModel: () => 'demo-base' })
    await store.transcribe('workbook', 3)
    const copy = readdirSync(directory).find((name) => name.startsWith(`${EDITO_TRANSCRIPTS_FILE}.damaged-`))
    expect(copy && readFileSync(join(directory, copy), 'utf8')).toContain('Gardée.')
  })

  it('refuses a bad track, and says when no local model is installed', async () => {
    const directory = learnFolder()
    const transcribe = vi.fn()
    const store = createEditoTranscriptStore({ directory: () => directory, transcribe, preferredModel: () => undefined })
    await expect(store.get('other', 1)).rejects.toThrow('无效')
    await expect(store.get('workbook', 0)).rejects.toThrow('无效')
    await expect(store.transcribe('workbook', 2)).rejects.toMatchObject({ statusCode: 409 })
    expect(transcribe).not.toHaveBeenCalled()
  })
})
