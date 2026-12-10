import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  APP_SUPPORT_EDITO_ROOT,
  buildEditoFeed,
  DEFAULT_EDITO_ROOT,
  getEditoAudioPath,
  getEditoTranscript,
  parseByteRange,
  parseStudentTrackNumber,
  parseWorkbookTrackNumber,
  resolveEditoLibraryRoot,
} from './edito.mjs'

const temporaryRoots = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixtureLibrary() {
  const root = mkdtempSync(join(tmpdir(), 'parcours-edito-'))
  temporaryRoots.push(root)
  const student = join(root, 'Édito B2 学生用书音频')
  const workbook = join(root, 'Édito B2 练习册音频')
  const print = join(root, '打印', '练习题-打印单面')
  mkdirSync(student)
  mkdirSync(workbook)
  mkdirSync(print, { recursive: true })
  writeFileSync(join(student, 'edito_b2_piste001.mp3'), 'audio-1')
  writeFileSync(join(student, 'edito_b2_piste003.mp3'), 'audio-3')
  writeFileSync(join(workbook, '01_Edito_B2_Cahier.mp3'), 'workbook-1')
  writeFileSync(join(root, 'Édito B2 学生用书.pdf'), 'student')
  writeFileSync(join(root, 'Édito B2 练习册.pdf'), 'workbook')
  writeFileSync(join(print, '练习题.pdf'), 'practice')
  const transcriptPath = join(root, 'private-transcripts.json')
  writeFileSync(transcriptPath, JSON.stringify({
    schemaVersion: 1,
    tracks: [{ trackNumber: 1, page: 13, title: 'L’écologie', transcript: 'Bonjour, voici le texte officiel de cette piste.' }],
  }))
  return { root, transcriptPath }
}

describe('Édito B2 local library', () => {
  it('prefers the private App Support library and keeps explicit overrides authoritative', () => {
    expect(resolveEditoLibraryRoot(undefined, {
      environment: {},
      pathExists: (path) => path === APP_SUPPORT_EDITO_ROOT,
    })).toBe(APP_SUPPORT_EDITO_ROOT)
    expect(resolveEditoLibraryRoot(undefined, {
      environment: {},
      pathExists: () => false,
    })).toBe(APP_SUPPORT_EDITO_ROOT)
    expect(DEFAULT_EDITO_ROOT).toBe(APP_SUPPORT_EDITO_ROOT)
    expect(resolveEditoLibraryRoot('/private/edito', {
      environment: { PARCOURS_LIBRARY_ROOT: '/ignored' },
      pathExists: () => false,
    })).toBe('/private/edito')
  })

  it('recognizes only the expected audio naming schemes', () => {
    expect(parseStudentTrackNumber('edito_b2_piste065.mp3')).toBe(65)
    expect(parseStudentTrackNumber('notes.mp3')).toBeUndefined()
    expect(parseWorkbookTrackNumber('44_Edito_B2_Cahier.mp3')).toBe(44)
    expect(parseWorkbookTrackNumber('44_other.mp3')).toBeUndefined()
  })

  it('builds a private local feed and exposes transcript availability honestly', () => {
    const options = fixtureLibrary()
    const feed = buildEditoFeed(options)
    expect(feed.available).toBe(true)
    expect(feed.documents).toEqual({ student: true, workbook: true, practice: true })
    expect(feed.collections[0].episodes).toHaveLength(2)
    expect(feed.collections[0].episodes[0]).toMatchObject({
      id: 'edito-student-001', title: 'L’écologie', transcriptAvailable: true, pageLabel: '教材第 13 页',
    })
    expect(feed.collections[0].episodes[1]).toMatchObject({ id: 'edito-student-003', transcriptAvailable: false })
    expect(feed.collections[1].episodes[0]).toMatchObject({ id: 'edito-workbook-01', transcriptAvailable: false })
    expect(JSON.stringify(feed)).not.toContain(options.root)
  })

  it('returns only a requested official local transcript', () => {
    const options = fixtureLibrary()
    expect(getEditoTranscript(1, options)).toMatchObject({ page: 13, title: 'L’écologie', source: expect.stringContaining('官方转录') })
    expect(() => getEditoTranscript(3, options)).toThrow('没有可用')
    expect(() => getEditoTranscript(0, options)).toThrow('编号无效')
  })

  it('resolves only whitelisted local audio collections and track numbers', () => {
    const options = fixtureLibrary()
    expect(getEditoAudioPath('student', 1, options)).toMatch(/piste001\.mp3$/)
    expect(getEditoAudioPath('workbook', 1, options)).toMatch(/01_Edito_B2_Cahier\.mp3$/)
    expect(() => getEditoAudioPath('other', 1, options)).toThrow(/来源无效/)
    expect(() => getEditoAudioPath('student', 999, options)).toThrow(/没有找到/)
  })

  it('parses browser byte ranges for seekable private media', () => {
    expect(parseByteRange(undefined, 100)).toBeUndefined()
    expect(parseByteRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
    expect(parseByteRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 })
    expect(parseByteRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseByteRange('bytes=100-101', 100)).toBeNull()
    expect(parseByteRange('items=0-2', 100)).toBeNull()
  })
})
