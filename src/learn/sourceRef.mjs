// Where a piece of learning content came from. Every new record that points at
// content (a collected example, a word form, a question, a reading step) stores
// one of these, so progress and review can be computed
// from the records alone.

export class SourceRefError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SourceRefError'
  }
}

export const SOURCE_KINDS = Object.freeze(['textbook', 'book', 'exam', 'literature', 'magazine', 'rfi', 'acfle', 'free', 'frhelper'])

const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/u
const UNIT = /^[0-9a-z][0-9a-z.-]{0,19}$/iu

const positive = (value, field) => {
  if (value === undefined || value === null) return undefined
  if (!Number.isInteger(value) || value < 0 || value > 100_000) throw new SourceRefError(`出处的${field}无效。`)
  return value
}

/** Validates and normalizes a source reference; unknown fields are dropped. */
export function sourceRef(input) {
  if (!input || typeof input !== 'object') throw new SourceRefError('出处无效。')
  const { kind, id, unit, page, paragraph, media, label } = input
  if (!SOURCE_KINDS.includes(kind)) throw new SourceRefError('出处的类型无效。')
  if (typeof id !== 'string' || !ID.test(id)) throw new SourceRefError('出处的编号无效。')
  if (unit !== undefined && unit !== null && (typeof unit !== 'string' || !UNIT.test(unit))) throw new SourceRefError('出处的单元无效。')
  if (typeof label !== 'string' || !label.trim() || label.length > 200) throw new SourceRefError('出处的名称无效。')
  const ref = { kind, id, label: label.trim() }
  if (unit) ref.unit = unit
  if (media !== undefined) {
    if (typeof media !== 'string' || !/^[a-zA-Z0-9._-]{1,200}$/u.test(media)) throw new SourceRefError('出处的媒体编号无效。')
    ref.media = media
  }
  const pageNumber = positive(page, '页码')
  if (pageNumber !== undefined) ref.page = pageNumber
  const paragraphNumber = positive(paragraph, '段落')
  if (paragraphNumber !== undefined) ref.paragraph = paragraphNumber
  return ref
}

/** A stable string for grouping and deduplicating, e.g. `textbook:latelier-b2#u3#p54`. */
export function sourceKey(ref) {
  const clean = sourceRef(ref)
  return `${clean.kind}:${clean.id}${clean.unit ? `#u${clean.unit}` : ''}${clean.page !== undefined ? `#p${clean.page}` : ''}${clean.paragraph !== undefined ? `#¶${clean.paragraph}` : ''}${clean.media ? `#m${clean.media}` : ''}`
}

/** The human label shown in the interface, e.g. « L'atelier B2 · U3 · p.54 ». */
export function sourceLabel(ref) {
  const clean = sourceRef(ref)
  return [clean.label, clean.unit ? `U${clean.unit}` : '', clean.page !== undefined ? `p.${clean.page}` : ''].filter(Boolean).join(' · ')
}
