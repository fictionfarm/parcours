import { createHash } from 'node:crypto'
import { glyphKey, glyphSourcePriority } from './glyph-maps.mjs'

// Read only the OpenType tables needed by pdf2htmlEX: cmap, metrics, CFF outlines.
// No font registration, network access, or changes to the original fonts.
function tables(buffer) {
  const result = {}
  for (let i = 0; i < buffer.readUInt16BE(4); i++) {
    const p = 12 + i * 16
    result[buffer.toString('ascii', p, p + 4)] = buffer.readUInt32BE(p + 8)
  }
  return result
}

function cffIndex(b, offset) {
  const count = b.readUInt16BE(offset)
  if (!count) return { items: [], end: offset + 2 }
  const size = b[offset + 2], start = offset + 3
  const offsets = Array.from({ length: count + 1 }, (_, i) => b.readUIntBE(start + i * size, size))
  const data = start + (count + 1) * size - 1
  return { items: offsets.slice(0, -1).map((v, i) => b.subarray(data + v, data + offsets[i + 1])), end: data + offsets[count] }
}

function cffDict(b) {
  const values = [], result = {}
  for (let i = 0; i < b.length; i++) {
    const n = b[i]
    if (n <= 21) {
      result[n === 12 ? `12.${b[++i]}` : n] = values.splice(0)
    } else if (n === 28) { values.push(b.readInt16BE(i + 1)); i += 2 }
    else if (n === 29) { values.push(b.readInt32BE(i + 1)); i += 4 }
    else if (n === 30) {
      while (++i < b.length && (b[i] & 15) !== 15 && (b[i] >> 4) !== 15) { /* skip real */ }
      values.push(0)
    } else if (n <= 246) values.push(n - 139)
    else if (n <= 250) values.push((n - 247) * 256 + b[++i] + 108)
    else if (n <= 254) values.push(-(n - 251) * 256 - b[++i] - 108)
    else { values.push(b.readInt32BE(i + 1) / 65536); i += 4 }
  }
  return result
}

// Canonical Type 2 outlines. Hinting and width operands do not change the shape.
// Subroutines must be interpreted in each font's own context; hashing their raw
// call numbers would incorrectly equate unrelated letters in subset fonts.
export function normalizedOutlineHash(path, units = 100000) {
  if (!path.length) return null
  const points = path.flatMap((command) => command.slice(1).reduce((pairs, value, i, values) => i % 2 ? pairs : [...pairs, [value, values[i + 1]]], []))
  const left = Math.min(...points.map(([x]) => x)), bottom = Math.min(...points.map(([, y]) => y))
  // The interpreter uses 100000 units per em. Translate first, then quantize
  // at 1/1000 em; width, hinting and subset codepoints are not part of the key.
  const normalized = path.map(([op, ...coordinates]) => [op, ...coordinates.map((v, i) => Math.round((v - (i % 2 ? bottom : left)) / (units / 1000)))])
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

function outline(program, local, global, units) {
  const stack = [], path = []
  let x = 0, y = 0, stems = 0, first = true
  const point = () => [Math.round(x / units * 100000), Math.round(y / units * 100000)]
  const move = (dx, dy) => { x += dx; y += dy; path.push(['M', ...point()]) }
  const line = (dx, dy) => { x += dx; y += dy; path.push(['L', ...point()]) }
  const curve = (a, b, c, d, e, f) => { x += a; y += b; const p1 = point(); x += c; y += d; const p2 = point(); x += e; y += f; path.push(['C', ...p1, ...p2, ...point()]) }
  const bias = (list) => list.length < 1240 ? 107 : list.length < 33900 ? 1131 : 32768
  function run(b, depth = 0) {
    if (!b || depth > 20) throw new Error('Invalid Type 2 subroutine')
    for (let i = 0; i < b.length; i++) {
      const n = b[i]
      if (n === 28) { stack.push(b.readInt16BE(i + 1)); i += 2; continue }
      if (n >= 32 && n <= 246) { stack.push(n - 139); continue }
      if (n >= 247 && n <= 250) { stack.push((n - 247) * 256 + b[++i] + 108); continue }
      if (n >= 251 && n <= 254) { stack.push(-(n - 251) * 256 - b[++i] - 108); continue }
      if (n === 255) { stack.push(b.readInt32BE(i + 1) / 65536); i += 4; continue }
      if (n === 10 || n === 29) { const list = n === 10 ? local : global; run(list[stack.pop() + bias(list)], depth + 1); continue }
      if (n === 11) return
      if (n === 12) {
        const op = b[++i], a = stack
        if (op === 34) { curve(a[0], 0, a[1], a[2], a[3], 0); curve(a[4], 0, a[5], -a[2], a[6], 0) }
        else if (op === 35) { curve(...a.slice(0, 6)); curve(...a.slice(6, 12)) }
        else if (op === 36) { curve(a[0], a[1], a[2], a[3], a[4], 0); curve(a[5], 0, a[6], a[7], a[8], -(a[1] + a[3] + a[7])) }
        else if (op === 37) {
          const dx = a[0] + a[2] + a[4] + a[6] + a[8], dy = a[1] + a[3] + a[5] + a[7] + a[9]
          curve(...a.slice(0, 6)); curve(...a.slice(6, 10), Math.abs(dx) > Math.abs(dy) ? a[10] : -dx, Math.abs(dx) > Math.abs(dy) ? -dy : a[10])
        } else throw new Error(`Unsupported Type 2 operator 12 ${op}`)
        stack.length = 0; continue
      }
      if ([1, 3, 18, 23, 19, 20].includes(n)) {
        if (first && stack.length % 2) stack.shift()
        stems += stack.length / 2; stack.length = 0; first = false
        if (n === 19 || n === 20) i += Math.ceil(stems / 8)
        continue
      }
      if (first && ((n === 21 && stack.length > 2) || ([4, 22].includes(n) && stack.length > 1) || (n === 14 && stack.length % 2))) stack.shift()
      first = false
      const a = stack.splice(0)
      if (n === 14) { if (a.length) throw new Error('Type 2 seac needs review'); return }
      if (n === 21) move(a[0], a[1])
      else if (n === 4) move(0, a[0])
      else if (n === 22) move(a[0], 0)
      else if (n === 5) { for (let j = 0; j < a.length; j += 2) line(a[j], a[j + 1]) }
      else if (n === 6 || n === 7) { a.forEach((v, j) => ((j + (n === 7 ? 1 : 0)) % 2) ? line(0, v) : line(v, 0)) }
      else if (n === 8) { for (let j = 0; j < a.length; j += 6) curve(...a.slice(j, j + 6)) }
      else if (n === 24) { for (let j = 0; j < a.length - 2; j += 6) curve(...a.slice(j, j + 6)); line(...a.slice(-2)) }
      else if (n === 25) { for (let j = 0; j < a.length - 6; j += 2) line(a[j], a[j + 1]); curve(...a.slice(-6)) }
      else if (n === 26 || n === 27) {
        let extra = a.length % 4 ? a.shift() : 0
        for (let j = 0; j < a.length; j += 4) {
          if (n === 26) curve(extra, a[j], a[j + 1], a[j + 2], 0, a[j + 3])
          else curve(a[j], extra, a[j + 1], a[j + 2], a[j + 3], 0)
          extra = 0
        }
      } else if (n === 30 || n === 31) {
        let horizontal = n === 31
        while (a.length >= 4) {
          const [p, q, r, s] = a.splice(0, 4), extra = a.length === 1 ? a.shift() : 0
          if (horizontal) curve(p, 0, q, r, extra, s)
          else curve(0, p, q, r, s, extra)
          horizontal = !horizontal
        }
      } else throw new Error(`Unsupported Type 2 operator ${n}`)
    }
  }
  run(program)
  if (path.some((p) => p.slice(1).some((n) => !Number.isFinite(n)))) throw new Error('Invalid glyph outline')
  return { path, legacy: createHash('sha256').update(JSON.stringify(path)).digest('hex'), normalized: normalizedOutlineHash(path) }
}

export function readFont(buffer) {
  const t = tables(buffer), cmap = new Map()
  if (!t.cmap) throw new Error('字体没有 cmap')
  for (let i = 0; i < buffer.readUInt16BE(t.cmap + 2); i++) {
    const rec = t.cmap + 4 + i * 8, platform = buffer.readUInt16BE(rec), encoding = buffer.readUInt16BE(rec + 2)
    if (platform !== 0 && !(platform === 3 && [1, 10].includes(encoding))) continue
    const p = t.cmap + buffer.readUInt32BE(rec + 4), format = buffer.readUInt16BE(p)
    if (format === 4) {
      const n = buffer.readUInt16BE(p + 6) / 2, ends = p + 14, starts = ends + 2 * n + 2, deltas = starts + 2 * n, ranges = deltas + 2 * n
      for (let s = 0; s < n; s++) {
        const end = buffer.readUInt16BE(ends + 2 * s), start = buffer.readUInt16BE(starts + 2 * s), delta = buffer.readInt16BE(deltas + 2 * s), range = buffer.readUInt16BE(ranges + 2 * s)
        for (let cp = start; cp <= end && cp !== 65535; cp++) {
          let gid = range ? buffer.readUInt16BE(ranges + 2 * s + range + 2 * (cp - start)) : cp
          if (!range || gid) gid = (gid + delta) & 65535
          if (gid) cmap.set(cp, gid)
        }
      }
    } else if (format === 12) {
      for (let s = 0; s < buffer.readUInt32BE(p + 12); s++) {
        const q = p + 16 + s * 12, start = buffer.readUInt32BE(q), end = buffer.readUInt32BE(q + 4), gid = buffer.readUInt32BE(q + 8)
        for (let cp = start; cp <= end; cp++) cmap.set(cp, gid + cp - start)
      }
    }
  }
  const units = t.head ? buffer.readUInt16BE(t.head + 18) : 1000
  const metricCount = t.hhea ? buffer.readUInt16BE(t.hhea + 34) : 0
  const width = (cp) => {
    const gid = cmap.get(cp)
    return gid !== undefined && t.hmtx && metricCount ? buffer.readUInt16BE(t.hmtx + 4 * Math.min(gid, metricCount - 1)) / units : 0.5
  }
  let outlines = []
  if (t['CFF ']) {
    const p = t['CFF '], names = cffIndex(buffer, p + buffer[p + 2]), top = cffIndex(buffer, names.end)
    const dict = cffDict(top.items[0])
    const strings = cffIndex(buffer, top.end), globals = cffIndex(buffer, strings.end).items
    const [privateSize, privateOffset] = dict[18] ?? [0, 0]
    const privateDict = cffDict(buffer.subarray(p + privateOffset, p + privateOffset + privateSize))
    const locals = privateDict[19] ? cffIndex(buffer, p + privateOffset + privateDict[19][0]).items : []
    outlines = cffIndex(buffer, p + dict[17][0]).items.map((data) => { try { return outline(data, locals, globals, units) } catch { return null } })
  }
  const os2 = t['OS/2'], extended = os2 && buffer.readUInt16BE(os2) >= 2
  const metrics = { ascender: t.hhea ? buffer.readInt16BE(t.hhea + 4) / units : 0.8, descender: t.hhea ? buffer.readInt16BE(t.hhea + 6) / units : -0.2, capHeight: extended ? buffer.readInt16BE(os2 + 88) / units : 0, xHeight: extended ? buffer.readInt16BE(os2 + 86) / units : 0 }
  return { cmap, width, metrics, outlines: outlines.map((o) => o?.legacy ?? null), outlineHashes: outlines.map((o) => o?.normalized ?? null), paths: outlines.map((o) => o?.path ?? null), buffer }
}

export const isPrivateCodepoint = (cp) => cp >= 0xe000 && cp <= 0xf8ff

/** Match exact canonical outlines, never guess from French context. */
export function buildGlyphDecoder(fonts, reviewedGlyphs = {}, details = {}) {
  const known = new Map(), knownOutlines = new Map()
  for (const font of fonts.values()) for (const [cp, gid] of font.cmap) {
    if (cp < 32 || isPrivateCodepoint(cp) || !font.outlines[gid]) continue
    for (const [table, hash] of [[known, font.outlines[gid]], [knownOutlines, font.outlineHashes?.[gid] ?? font.outlines[gid]]]) {
      const set = table.get(hash) ?? new Set()
      set.add(String.fromCodePoint(cp).normalize('NFKC')); table.set(hash, set)
    }
  }
  return (character, font) => {
    if (!isPrivateCodepoint(character.codePointAt(0))) return character
    const hash = font?.outlines[font?.cmap.get(character.codePointAt(0))]
    const key = glyphKey(hash, character.codePointAt(0))
    const outlineHash = font?.outlineHashes?.[font?.cmap.get(character.codePointAt(0))] ?? hash
    const mapped = [key, hash, outlineHash].filter((k) => k && Object.hasOwn(reviewedGlyphs, k)).sort((a, b) => glyphSourcePriority(details[b]?.source) - glyphSourcePriority(details[a]?.source))
    if (mapped.length && glyphSourcePriority(details[mapped[0]]?.source) === 2 && (mapped[0] !== outlineHash || details[mapped[0]]?.source === 'reviewed')) return reviewedGlyphs[mapped[0]]
    // Comma and apostrophe can share a translated contour. Preserve the exact
    // positioned-outline evidence before trying the normalized shape fallback.
    const exact = known.get(hash)
    if (exact?.size === 1) return [...exact][0]
    if (mapped.length) return reviewedGlyphs[mapped[0]]
    const choices = knownOutlines.get(outlineHash)
    return choices?.size === 1 ? [...choices][0] : character
  }
}
