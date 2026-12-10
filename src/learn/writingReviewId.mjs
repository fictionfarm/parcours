/** Existing FNV-1a identity, shared with utility statistics. No sentence is exported. */
export function writingReviewId(record, index, correction) {
  let hash = 0xcbf29ce484222325n
  const text = JSON.stringify([record.sessionId, record.text, index, correction.original, correction.corrected])
  for (const byte of new TextEncoder().encode(text)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  return `wc-${hash.toString(16).padStart(16, '0').slice(-12)}`
}
