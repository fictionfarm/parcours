import { readFile } from 'node:fs/promises'
import { digest } from './files.mjs'

export const glyphSourcePriority = (source) => source === 'shape-match' ? 0 : source === 'learned' ? 1 : 2

export const glyphKey = (hash, cp) => hash ? `${hash}:${cp.toString(16)}` : null

export function mergeGlyphMaps(maps) {
  const glyphs = {}, details = {}
  // Reviewed tables (including legacy maps) outrank voting, then shape matches.
  // The reviewer identity remains in details; reviewed does not imply human acceptance.
  for (const map of [...maps].sort((a, b) => glyphSourcePriority(a.source) - glyphSourcePriority(b.source))) {
    if (map.schemaVersion !== 1 || !map.glyphs || typeof map.glyphs !== 'object' || Array.isArray(map.glyphs)) throw new Error('无效的字形映射 schemaVersion/glyphs')
    for (const [key, text] of Object.entries(map.glyphs)) {
      const detail = map.details?.[key] ?? {}
      if (!/^[a-f0-9]{64}(?::[a-f0-9]{4,6})?$/u.test(key) || typeof text !== 'string' || text.length > 8 || !text && detail.type !== 'icon') throw new Error(`无效的字形映射：${key}；空值必须标 type: icon`)
      if (!key.includes(':')) {
        for (const existing of Object.keys(glyphs)) if (existing.startsWith(`${key}:`)) { delete glyphs[existing]; delete details[existing] }
      }
      glyphs[key] = text; details[key] = { ...detail, source: ['learned', 'shape-match'].includes(map.source) ? map.source : 'reviewed' }
    }
  }
  return { glyphs, details }
}

export async function loadGlyphMaps(paths = []) {
  const files = Array.isArray(paths) ? paths : [paths], maps = [], raw = []
  for (const path of files) { const text = await readFile(path, 'utf8'); maps.push(JSON.parse(text)); raw.push(text) }
  return { ...mergeGlyphMaps(maps), maps, fingerprint: raw.length ? digest(raw.join('\n')) : null }
}
