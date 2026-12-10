import { similarity, words } from './alignment.mjs'

export const countBy = (items, key) => items.reduce((counts, item) => { const name = key(item); counts[name] = (counts[name] ?? 0) + 1; return counts }, {})

export function diagnoseUnpaired(transcript, drafts, pairing) {
  const ranked = drafts.filter((d) => !d.truncated).map((d) => ({ piste: d.piste, similarity: similarity(transcript.text, d.comparisonText ?? d.text) })).sort((a, b) => b.similarity - a.similarity || a.piste - b.piste)
  const assumedPiste = transcript.piste + (pairing?.dominantOffset ?? 0), reference = drafts.find((d) => d.piste === assumedPiste)
  const printedWords = words(transcript.text).length, asrWords = words(reference?.comparisonText ?? reference?.text ?? '').length
  let reason = 'low-content-similarity'
  if (!transcript.text) reason = 'empty-transcript'
  else if (pairing?.issues.some((i) => i.type === 'ambiguous-pair' && i.oldPiste === transcript.piste)) reason = 'ambiguous-content-pair'
  else if (/^\s*(?:\[[^\]]+\]|\/[^/]+\/)(?:\s*[-–—]\s*(?:\[[^\]]+\]|\/[^/]+\/))*\s*$/u.test(transcript.text)) reason = 'phonetic-notation'
  else if (!reference || reference.truncated) reason = 'asr-unavailable'
  else if (printedWords >= 8 && words(reference.text).length > 0 && asrWords / printedWords < 0.35) reason = 'asr-shorter-than-print'
  else if (printedWords >= 5 && asrWords <= 1) reason = 'asr-body-missing'
  else if (words(reference.comparisonText ?? reference.text).filter((w) => /^\d/u.test(w.text)).length / Math.max(asrWords, 1) >= 0.4) reason = 'number-format-difference'
  return { reason, best: ranked[0] ?? null, runnerUp: ranked[1] ?? null, comparison: { assumedPiste, basis: 'dominant-offset-hypothesis-not-a-pair', printedWords, asrWords, asrPrefixRemoved: reference?.announcement ?? '' } }
}

export function scanAudit({ candidates, media, drafts, pairing, review, partial = false }) {
  const missingTranscripts = media.filter((m) => m.kind === 'audio' && m.piste && !candidates.some((t) => t.piste === m.piste)).map((m) => {
    const reviewed = review?.missingTranscripts?.find((r) => r.piste === m.piste), draft = drafts.find((d) => d.piste === m.piste)
    return { piste: m.piste, reason: partial ? 'outside-selected-pages-or-unresolved' : reviewed?.reason ?? 'unresolved-missing-number', explanation: reviewed?.explanation ?? '未切出该编号；不能据此断言原书没有印。', evidence: reviewed?.evidence ?? [], asrExcerpt: draft?.text.slice(0,400) ?? null, status: partial ? 'partial-import' : reviewed ? 'image-and-cache-reviewed' : 'needs-review' }
  })
  const transitions = []
  for (let i = 1; i < (pairing?.matches.length ?? 0); i++) {
    const before = pairing.matches[i - 1], after = pairing.matches[i]
    if (before.offset === after.offset) continue
    transitions.push({ before, after, status: 'needs-review', explanation: '偏移变化本身不能证明新版插段，须核对下列双版文本。', evidence: [before, after].map((m) => ({ oldPiste: m.oldPiste, newPiste: m.newPiste, printed: candidates.find((t) => t.piste === m.oldPiste)?.text, asr: drafts.find((d) => d.piste === m.newPiste)?.text })) })
  }
  const findings = (review?.pairingFindings ?? []).map((finding) => ({ ...finding, currentMatches: pairing?.matches.filter((m) => finding.evidence.oldPistes.includes(m.oldPiste)) ?? [] }))
  return { missingTranscripts, missingReasons: countBy(missingTranscripts, (m) => m.reason), recoveredTranscripts: review?.recoveredTranscripts ?? [], quarantineReasons: countBy(candidates.filter((t) => t.incomplete), (t) => t.reviewReason ?? 'incomplete-or-undecoded'), offsets: pairing?.offsets ?? null, transitions, findings }
}
