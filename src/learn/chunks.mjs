import { itemExcluded } from './pruning.mjs'
import { normalizeAnswer } from './conjugation.mjs'
import { levelAllows } from './unitSteps.mjs'

export const CHUNK_BASE_MS = 4000
export const CHUNK_CHARACTER_MS = 150
export const CHUNK_DAILY_NEW = 5
export const CHUNK_ROUND_SIZE = 10
export const CHUNK_MAINLINE_SIZE = 5
export const chunkLimitMs = (fr) => CHUNK_BASE_MS + [...fr].length * CHUNK_CHARACTER_MS
/** Keep case and word joins; single-letter parts of contractions/compounds stay intact. */
// Elisions keep their short left part (l’, d’, qu’, lorsqu’); any other apostrophe joins one word (aujourd’hui).
const ELISION = /^(?:\p{L}\p{M}*|\p{L}*qu)$/iu
export function chunkInitials(fr) {
  return fr.normalize('NFC').trim().replace(/[,，]+$/u, '').trim().replace(/\p{L}[\p{L}\p{M}]*(?:[’'ʼ\-‐‑]\p{L}[\p{L}\p{M}]*)*/gu, (word) => {
    const pieces = word.split(/([’'ʼ\-‐‑])/u), parts = []
    for (let i = 0; i < pieces.length; i += 2) {
      const sep = i ? pieces[i - 1] : ''
      if (i && /[’'ʼ]/u.test(sep) && !ELISION.test(parts.at(-1).text)) parts.at(-1).text += sep + pieces[i]
      else parts.push({ sep, text: pieces[i] })
    }
    return parts.map(({ sep, text }) => sep + (parts.length > 1 && [...text].length === 1 ? text : `${text.match(/^\p{L}\p{M}*/u)[0]}…`)).join('')
  })
}
export const normalizeChunkAnswer = (value) => normalizeAnswer(String(value).normalize('NFKC')).replace(/[\p{P}\s]+$/gu, '').trim()
const bare = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/’/gu, '')
// Inner commas, semicolons and colons are not part of recalling the chunk.
const looseChunkAnswer = (value) => normalizeChunkAnswer(value).replace(/\s*[,;:]\s*/gu, ' ').replace(/\s+/gu, ' ').trim()
/** The chunk alone is the answer. When the prompt shows it inside a sentence frame, the whole sentence is accepted too. */
export function gradeChunk(fr, answer, exampleFr) {
  const expected = looseChunkAnswer(fr), actual = looseChunkAnswer(answer)
  const frame = exampleFr && clozeExample({ fr, exampleFr }) ? looseChunkAnswer(exampleFr) : undefined
  if (actual === expected || frame && actual === frame) return { correct: true }
  return actual && (bare(actual) === bare(expected) || frame && bare(actual) === bare(frame)) ? { correct: false, nearMiss: 'accents' } : { correct: false }
}

// Content-derived identity, shared by Node and the browser. No ordinal or wording of the hint.
export function connecteurId(group, fr) {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(`${group}\0${normalizeChunkAnswer(fr)}`)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  return `connecteur-${hash.toString(16).padStart(16, '0')}`
}
const functionWords = new Set('a à au aux de du des le la les l un une d que qu qui quoi dont où en y et ou mais ni car si se s ce cet cette ces c il elle ils elles on nous vous je j tu me m te t ne n pas par pour avec sans sur sous dans'.split(' '))
const frenchWords = (value) => normalizeChunkAnswer(value).match(/\p{Script=Latin}+/gu) ?? []
export function hintLeaksAnswer({ fr, zh }) {
  const hint = new Set(frenchWords(zh))
  return frenchWords(fr).some((word) => !functionWords.has(word) && hint.has(word))
}
export function connecteurChunks(files) {
  const chunks = files.flatMap((file) => file.groups.flatMap((group) => group.items.map((item) => ({
    ...item, id: connecteurId(group.key, item.fr), source: { kind: 'connecteur', group: group.key },
  }))))
  const unique = new Map()
  for (const chunk of chunks) {
    const previous = unique.get(chunk.id)
    // A connector repeated in a later-level list remains available at its first level.
    if (!previous || levelAllows(previous.level, chunk.level) && previous.level !== chunk.level) unique.set(chunk.id, chunk)
  }
  return [...unique.values()]
}

export function newChunkCount(records, today, dateOf) {
  const firstSeen = new Map()
  for (const r of [...records].filter((r) => r.kind === 'chunk' && !r.retry).sort((a, b) => a.at.localeCompare(b.at))) {
    if (!firstSeen.has(r.chunkId)) firstSeen.set(r.chunkId, dateOf(r.at))
  }
  return [...firstSeen.values()].filter((day) => day === today).length
}
function chunkPattern(fr, flags) {
  const phrase = fr.normalize('NFKC').trim().replace(/[,，]+$/u, '').trim()
  if (!phrase) return undefined
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/[’'ʼ`´]/gu, '[’\x27ʼ`´]')
  return new RegExp(`(?<!\\p{L})${escaped}(?!\\p{L})`, flags)
}
export function clozeExample({ fr, exampleFr }) {
  if (!exampleFr) return undefined
  const pattern = chunkPattern(fr, 'giu')
  if (!pattern) return undefined
  const example = exampleFr.normalize('NFKC')
  return pattern.test(example) ? example.replace(pattern, '_____') : undefined
}
/** The example split around the first occurrence of the chunk, so feedback can mark the part to type. */
export function exampleParts({ fr, exampleFr }) {
  if (!exampleFr) return undefined
  const example = exampleFr.normalize('NFKC'), match = chunkPattern(fr, 'iu')?.exec(example)
  return match ? { before: example.slice(0, match.index), chunk: match[0], after: example.slice(match.index + match[0].length) } : undefined
}

const object = (value) => value && typeof value === 'object' && !Array.isArray(value)
const string = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f]/u.test(value)
export const validChunkId = (id) => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,199}$/u.test(id)
export function validChunkSource(source) {
  return Boolean(object(source) && (source.kind === 'connecteur' ? string(source.group, 100)
    : source.kind === 'textbook' && /^[a-z0-9-]+$/u.test(source.bookId) && string(source.bookId, 100) && string(source.unit, 80)
      && (source.page === undefined || Number.isInteger(source.page) && source.page > 0)))
}
/** All-or-nothing: bad units, duplicate IDs or a single malformed row disable the file. */
export function validateTextbookChunks(value, { bookId, level, units }) {
  if (!object(value) || value.version !== 1 || value.bookId !== bookId || !object(value.units) || !['A1', 'A2', 'B1', 'B2'].includes(level)) throw new Error('语块文件无效')
  const seen = new Set(), chunks = []
  for (const [unit, rows] of Object.entries(value.units)) {
    const section = units.find((entry) => String(entry.unit) === unit)
    if (!section || !Array.isArray(rows)) throw new Error('语块单元无效')
    for (const row of rows) {
      if (!object(row) || !validChunkId(row.id) || seen.has(row.id) || !string(row.fr, 300) || !string(row.zh, 1000)
        || !normalizeChunkAnswer(row.fr) || row.exampleFr !== undefined && !string(row.exampleFr, 2000)
        || row.page !== undefined && (!Number.isInteger(row.page) || row.page < section.startPage || row.page > section.endPage)) throw new Error('语块条目无效')
      const id = `textbook:${bookId}:${row.id}`
      if (!validChunkId(id)) throw new Error('语块编号过长')
      seen.add(row.id)
      chunks.push({ id, fr: row.fr, zh: row.zh, ...(row.exampleFr === undefined ? {} : { exampleFr: row.exampleFr }), level,
        source: { kind: 'textbook', bookId, unit, ...(row.page === undefined ? {} : { page: row.page }) } })
    }
  }
  return chunks
}

/** Current unit first, completed units next, level-appropriate connectors last. */
export function eligibleChunks(chunks, { bookId, unit, level, studiedUnits = [], decisions = [] }) {
  const rank = (chunk) => chunk.source.kind === 'connecteur' ? 2 : chunk.source.bookId === bookId && chunk.source.unit === unit ? 0 : 1
  return [...new Map(chunks.filter((chunk) => !itemExcluded(decisions, chunk.id) && !hintLeaksAnswer(chunk) && (chunk.source.kind === 'connecteur' ? levelAllows(level, chunk.level)
    : chunk.source.bookId === bookId && chunk.source.unit === unit || studiedUnits.some((ref) => ref.bookId === chunk.source.bookId && ref.unit === chunk.source.unit)))
    .map((chunk) => [chunk.id, chunk])).values()].sort((a, b) => rank(a) - rank(b))
}

/** A slow/wrong first answer is finished only after an accurate copy in that session. */
export function chunkFinished(records, chunkId) {
  const first = records.find((r) => r.kind === 'chunk' && r.chunkId === chunkId && !r.retry)
  return Boolean(first && (first.right && first.inTime || records.some((r) => r.kind === 'chunk' && r.chunkId === chunkId && r.retry && r.right && r.sessionId === first.sessionId && r.at >= first.at)))
}
export function chunkTaskDone(task, records) {
  const own = records.filter((r) => r.activityId === task.activityId)
  return (task.chunkIds ?? []).every((id) => chunkFinished(own, id))
}

/** Monotonic visible time; both the clock and visibility are injectable in tests. */
export function activeRecallClock(now = () => performance.now(), hidden = false) {
  let started = now(), paused = hidden, total = 0
  return {
    visibility(isHidden) {
      if (isHidden === paused) return
      const time = now()
      if (!paused) total += time - started
      started = time; paused = isHidden
    },
    elapsed: () => Math.max(0, Math.round(total + (paused ? 0 : now() - started))),
  }
}
