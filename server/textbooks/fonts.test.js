// @vitest-environment node
import { expect, it } from 'vitest'
import { readFont, buildGlyphDecoder } from '../../scripts/content/textbooks/fonts.mjs'

// A minimal authored OpenType/CFF fixture. It contains one drawn glyph, no
// publisher font bytes or outlines. The same charstring calls different subrs.
function index(items) {
  if (!items.length) return Buffer.from([0, 0])
  const offsets = [1]
  for (const item of items) offsets.push(offsets.at(-1) + item.length)
  return Buffer.concat([Buffer.from([0, items.length, 1, ...offsets]), ...items])
}
function syntheticFont(codepoint, direction = 'horizontal') {
  const name = index([Buffer.from('AuthoredFixture')]), strings = index([])
  const global = index([Buffer.from(direction === 'horizontal' ? [189, 139, 5, 11] : [139, 189, 5, 11])])
  const dictionary = Buffer.alloc(6); dictionary[0] = 29; dictionary[5] = 17
  const topLength = index([dictionary]).length
  dictionary.writeInt32BE(4 + name.length + topLength + strings.length + global.length, 1)
  const cff = Buffer.concat([Buffer.from([1, 0, 4, 4]), name, index([dictionary]), strings, global, index([Buffer.from([14]), Buffer.from([139, 139, 21, 32, 29, 14])])])
  const cmap = Buffer.alloc(40)
  cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(10, 6); cmap.writeUInt32BE(12, 8)
  cmap.writeUInt16BE(12, 12); cmap.writeUInt32BE(28, 16); cmap.writeUInt32BE(1, 24); cmap.writeUInt32BE(codepoint, 28); cmap.writeUInt32BE(codepoint, 32); cmap.writeUInt32BE(1, 36)
  const head = Buffer.alloc(54); head.writeUInt16BE(1000, 18)
  const hhea = Buffer.alloc(36); hhea.writeUInt16BE(2, 34)
  const hmtx = Buffer.alloc(8); hmtx.writeUInt16BE(500, 4)
  const tables = { 'CFF ': cff, cmap, head, hhea, hmtx }, header = Buffer.alloc(12 + Object.keys(tables).length * 16)
  header.write('OTTO'); header.writeUInt16BE(Object.keys(tables).length, 4)
  let offset = header.length
  Object.entries(tables).forEach(([tag, data], i) => { const p = 12 + i * 16; header.write(tag, p); header.writeUInt32BE(offset, p + 8); header.writeUInt32BE(data.length, p + 12); offset += data.length })
  return Buffer.concat([header, ...Object.values(tables)])
}

it('decodes private glyphs only when their interpreted outlines match Unicode glyphs', () => {
  const known = readFont(syntheticFont(65)), same = readFont(syntheticFont(0xe000)), different = readFont(syntheticFont(0xe000, 'vertical'))
  const decode = buildGlyphDecoder(new Map([['known', known], ['same', same], ['different', different]]))
  expect(decode('\ue000', same)).toBe('A')
  expect(decode('\ue000', different)).toBe('\ue000')
  expect(same.width(0xe000)).toBe(0.5)
})

it('applies a reviewed mapping to a glyph fingerprint, not globally to its codepoint', () => {
  const first = readFont(syntheticFont(0xe000)), second = readFont(syntheticFont(0xe000, 'vertical'))
  const decode = buildGlyphDecoder(new Map(), { [first.outlines[1]]: 'fi' })
  expect(decode('\ue000', first)).toBe('fi')
  expect(decode('\ue000', second)).toBe('\ue000')
})
