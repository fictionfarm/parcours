// @vitest-environment node
import { expect, it } from 'vitest'
import { applyScanReview, orderLetteredItems, scanReadingOrder } from '../../scripts/content/textbooks/scan-structure.mjs'
import { audioComparison, pairA1 } from '../../scripts/content/textbooks/alignment.mjs'
import { scanAudit, diagnoseUnpaired } from '../../scripts/content/textbooks/scan-audit.mjs'
import { audioRecheckPlan } from '../../scripts/content/textbooks/recheck-scan-audio.mjs'
import { importReport } from '../../scripts/content/textbooks/report.mjs'

it('binds scan corrections and inserted headings to image hash and exact original rows', () => {
  const lines = [{ id: 'line-1', text: 'Piste 8g Activité 1', bbox: { x: 10, y: 10, width: 200, height: 20 }, accuracy: 'ocr' }]
  const review = { reviewer: 'codex-image-reviewed', pages: [{ key: '160', pngHash: 'a', lines: [{ id: 'line-1', before: lines[0].text, after: 'Piste 89 Activité 1 p. 42', evidence: '160.png' }], insertions: [{ id: 'line-10001', text: 'Piste 90 Activité 2 p. 43', bbox: { x: 10, y: 40, width: 200, height: 20 }, evidence: '160.png' }] }] }
  const corrected = applyScanReview(lines, review, '160', 'a')
  expect(corrected[0]).toMatchObject({ rawText: lines[0].text, text: 'Piste 89 Activité 1 p. 42', accuracy: 'ocr' })
  expect(corrected[1].corrections[0].source).toBe('image-reviewed')
  expect(lines).toHaveLength(1); expect(lines[0].text).toBe('Piste 8g Activité 1')
  expect(() => applyScanReview(lines, review, '160', 'b')).toThrow('指纹')
  expect(() => applyScanReview([{ ...lines[0], text: 'changed' }], review, '160', 'a')).toThrow('原行')
})
it('splits a bullet-prefixed heading combined with the preceding column page marker', () => {
  const line = (text, x, y, width = 220) => ({ text, id: `${x}/${y}`, bbox: { x, y, width, height: 20 } })
  const rows = [line('Piste 10 Activité 1', 40, 40), line('Texte de la première colonne.', 40, 80), line('Texte de la première colonne.', 40, 110), line('Piste 11 Activité 2', 360, 40), line('Texte de la seconde colonne.', 360, 80), line('Texte de la seconde colonne.', 360, 110), line('...p. 20 • Piste 12 Activité 3', 270, 160, 300), line('...p. 21', 570, 160, 70), line('Suite de la seconde colonne.', 360, 200)]
  const result = scanReadingOrder(rows, 1000, 1400)
  expect(result.some((r) => /^• Piste 12 Activité 3/u.test(r.text))).toBe(true)
  expect(result.find((r) => /^• Piste 12/u.test(r.text)).column).toBe(1)
})
it('orders nested a/d b/e c/f lists without guessing from ordinary prose or duplicate labels', () => {
  expect(orderLetteredItems(['a. un d. deux', 'b. trois e. quatre', 'c. cinq f. six'])).toEqual({ changed: true, lines: ['a. un', 'b. trois', 'c. cinq', 'd. deux', 'e. quatre', 'f. six'] })
  expect(orderLetteredItems(['a. un d. deux', 'b. trois d. quatre']).changed).toBe(false)
  expect(orderLetteredItems(['Une liste de a. à z.']).changed).toBe(false)
})
it('removes only an initial spoken announcement and keeps original ASR available', () => {
  expect(audioComparison('Activité 4, page 92. Bonjour.').text).toBe('Bonjour.')
  expect(audioComparison('Situation 2 Activité 3A, page 42. A. Un jardin.')).toEqual({ text: 'A. Un jardin.', removed: 'Situation 2 Activité 3A, page 42. ' })
  expect(audioComparison('Voici une activité 2 pour demain.').removed).toBe('')
  expect(audioComparison('Jouons avec les sons. Un joli jardin.').text).toBe('Un joli jardin.')
  const audio = 'Bienvenue. Activité 1 Bonjour. Bonsoir.'
  const pairing = pairA1([{ piste: 2, text: 'Bonjour ! Bonsoir !' }], [{ piste: 2, text: audio, comparisonText: audioComparison(audio).text }])
  expect(pairing.matches[0]).toMatchObject({ oldPiste: 2, newPiste: 2, similarity: 1 })
  expect(pairing.matches[0].rawSimilarity).toBeLessThan(0.62)
})
it('reports missing-number reasons, recovered numbers and all offset transitions with both text sources', () => {
  const candidates = [{ piste: 2, text: 'Le jardin ouvre demain.' }, { piste: 3, text: 'Une maison près du lac.' }]
  const drafts = [{ piste: 2, text: candidates[0].text }, { piste: 4, text: candidates[1].text }]
  const pairing = pairA1(candidates, drafts)
  const result = scanAudit({ candidates, drafts, pairing, media: [1, 2, 3, 4, 5].map((piste) => ({ piste, kind: 'audio' })), review: { missingTranscripts: [{ piste: 1, reason: 'publisher-introduction', explanation: 'Publication.', evidence: ['1.png'] }], recoveredTranscripts: [{ piste: 2, reason: 'ocr-header-missing' }] } })
  expect(result.missingReasons).toEqual({ 'publisher-introduction': 1, 'unresolved-missing-number': 2 })
  expect(result.missingTranscripts.find((m) => m.piste === 5).status).toBe('needs-review')
  expect(result.offsets).toEqual({ 0: 1, 1: 1 })
  expect(result.transitions).toHaveLength(1)
  expect(result.transitions[0].evidence[1]).toMatchObject({ oldPiste: 3, newPiste: 4, printed: candidates[1].text, asr: drafts[1].text })
  expect(result.recoveredTranscripts[0].piste).toBe(2)
})
it('classifies empty ASR, short ASR, phonetic notation and numerical mismatches without creating a pair', () => {
  const diagnose = (text, asr) => diagnoseUnpaired({ piste: 1, text }, [{ piste: 1, text: asr }], { matches: [], dominantOffset: 0, issues: [] })
  expect(diagnose('Un grand jardin attend les nouveaux visiteurs.', '').reason).toBe('asr-body-missing')
  expect(diagnose('Un grand jardin attend les nouveaux visiteurs près de la grande maison.', 'la grande maison').reason).toBe('asr-shorter-than-print')
  expect(diagnose('[j] – [ɥ] – [w]', 'Y U Ou').reason).toBe('phonetic-notation')
  expect(diagnose('un deux trois quatre cinq', '1 2 3 4 5').reason).toBe('number-format-difference')
  expect(diagnose('Bonjour au jardin.', 'Très loin du lac.').comparison.basis).toContain('not-a-pair')
})
it('prints missing explanations and offset distribution as report fields', () => {
  const audit = { missingReasons: { 'publisher-introduction': 1 }, missingTranscripts: [{ piste: 1, reason: 'publisher-introduction', status: 'image-and-cache-reviewed', explanation: '出版报幕', evidence: ['1.png'], asrExcerpt: 'Titre.' }], recoveredTranscripts: [], quarantineReasons: {}, offsets: { 0: 2 }, transitions: [], findings: [] }
  const manifest = { title: 'Authored', pageCount: 0, totalPages: 0, expected: {}, units: [], statistics: {}, transcripts: [], media: [], format: 'scan', review: { toc: 'pending-human-review' }, pages: [] }
  const data = { issues: [], samples: [], candidates: [], units: [], sections: [], scanAudit: audit }
  const report = importReport(manifest, data, [])
  expect(report).toContain('Piste 1：publisher-introduction'); expect(report).toContain('出版报幕')
  expect(report).toContain('全部接受配对的偏移分布：{"0":2}')
})

it('plans only unresolved audio candidates and never treats the offset hypothesis as a confirmed pair', () => {
  const manifest = { media: [1, 2, 3].map((piste) => ({ piste, kind: 'audio', file: `track-${piste}.mp3` })) }
  const rows = [{ piste: 1, reason: 'asr-body-missing', pairingDiagnostic: { comparison: { assumedPiste: 2 } } }, { piste: 3, reason: 'phonetic-notation' }]
  const plan = audioRecheckPlan(manifest, rows)
  expect(plan).toHaveLength(1)
  expect(plan[0]).toMatchObject({ piste: 2, file: 'track-2.mp3', pairing: 'candidate-only-not-confirmed', model: 'whisper-large-v3-turbo-q5' })
  expect(() => audioRecheckPlan(manifest, rows, [4])).toThrow('不唯一')
})
