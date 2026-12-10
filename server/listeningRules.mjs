// Catalogue eligibility and question validation must share these thresholds.
export const MIN_GIST_WORDS = 12
export const SECOND_GIST_WORDS = 40
// Each gap needs its own context; denser blanking turns dictation into retyping the whole track.
export const WORDS_PER_GAP = 4
export const MIN_GIST_CANDIDATES = 4
export const LISTENING_COUNTS = {
  A1: { gaps: 5, minGaps: 3 },
  A2: { gaps: 5, minGaps: 3 },
  // RFI B1/B2 needed 8 of 8: the blind filter rightly drops context-guessable gaps, so it was never met (11-05 sampling).
  // Textbook tracks keep 8, which also sets their dictation eligibility (four words per required gap).
  B1: { gaps: 8, minGaps: 8, rfiMinGaps: 5 },
  B2: { gaps: 8, minGaps: 8, rfiMinGaps: 5 },
}
export const listeningWords = (text = '') => [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[’'ʼ-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu)]
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

// 用户 2026-11-05 定：RFI 按节目等级（范围下限）出题，不随主线等级变化。
export function programmeListeningLevel(levelRange) {
  const level = /^\s*(A[12]|B[12])(?:\s*(?:[–—-]|至)\s*(?:A[12]|B[12]))?\s*$/u.exec(levelRange ?? '')?.[1]
  if (!level) throw new Error('节目没有有效的盲听等级。')
  return level
}

function retellPoints(reliable, textbook, usableWords) {
  if (!reliable) return { points: 0, minPoints: 0 }
  const points = clamp(Math.round(usableWords / 80), textbook ? 1 : 4, 8)
  return { points, minPoints: textbook ? Math.ceil(points / 2) : 4 }
}

export function questionCounts(level, { gist = true, dictation = true, reliable = true, textbook = true } = {}, usableWords = 0) {
  const counts = LISTENING_COUNTS[level]
  const early = ['A1', 'A2'].includes(level)
  const short = early && usableWords < SECOND_GIST_WORDS
  // Preserve short textbook tracks; a short RFI programme still gets sentence dictation.
  const extended = !short || !textbook
  const targetGist = gist ? short ? 1 : clamp(Math.round(usableWords / 70), 3, 8) : 0
  const gaps = reliable && dictation && (!early || textbook) ? counts.gaps : 0
  const sentences = reliable && extended ? early ? clamp(Math.round(usableWords / 160), 2, 3) : clamp(Math.round(usableWords / 280), 1, 2) : 0
  const discrimination = reliable && extended ? clamp(Math.round(usableWords / 140), 2, 4) : 0
  // A short track's single target still gets four drafts: the blind check and evidence rules remove some (12-04: 0/2 left).
  return { gist: targetGist, minGist: Math.ceil(targetGist / 2), gistCandidates: targetGist ? Math.max(MIN_GIST_CANDIDATES, targetGist * 2) : 0,
    gaps, minGaps: gaps ? textbook ? counts.minGaps : counts.rfiMinGaps ?? counts.minGaps : 0, gapCandidates: gaps * 2,
    sentences, minSentences: sentences ? early ? 2 : 1 : 0, sentenceCandidates: sentences * 2,
    // RFI drafts three per target (12-04: the blind check removed 2–6 of 8, twice leaving 1 of the minimum 2).
    discrimination, minDiscrimination: discrimination ? 2 : 0, discriminationCandidates: discrimination * (textbook ? 2 : 3),
    // RFI episodes run 300–600 words: 4–8 points. Textbook tracks can be a few sentences, so they scale down to 1.
    ...retellPoints(reliable, textbook, usableWords),
    sentenceMaxWords: early ? 12 : 25 }
}
