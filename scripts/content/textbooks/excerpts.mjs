import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { alignWords, similarity } from './alignment.mjs'
import { cachedTranscription } from './asr-cache.mjs'
import { deduplicateLines } from './layout-blocks.mjs'
import { ASR_MODEL } from './scans.mjs'
import { writeJson, safePath, digest } from './files.mjs'

// The existing scan pairing gate is 0.62 (pairA1); scans have no standalone
// agreement gate. Require BOTH that score and a 0.62 aligned-word agreement here.
export const EXCERPT_MINIMUM = 0.62
export const EXCERPT_MARGIN = 0.04
const otherB1 = new Set([5, 6, 89, 95, 106])
const exerciseHeading = /^(?:\d+\s*[.|]\s*)?(?:DÉCOUVERTE|EXPLORATION|EXPRESSION|OBSERVER|RÉAGIR|RÉDIGER|COMPRENDRE|SE PRÉPARER|AGIR|Aide|Stratégie)\s*$/u
const instruction = /^(?:[a-f][.)]\s*)?(?:Lisez|Écoutez|Comparez|Complétez|Imaginez|Proposez|Vérifiez|Repérez|Retrouvez|Discutez|Notez|En groupes|Par deux|À deux|Individuellement)\b/iu
const attribution = /(?:[ÉE]ditions?\b|(?:^|[^\p{L}])(?:écrivain|écrivaine|poète|poétesse)(?=$|[^\p{L}])|\b(?:Stock|Actes Sud|Gallimard)\b.*\d{4})/iu
const column = (line, width) => line.bbox.x >= width * 0.48 ? 1 : 0

export function bodyRows(raw, width, excerpt) {
  const unique = deduplicateLines(raw).lines
  const bands = []
  for (const side of [0, 1]) {
    const local = []
    for (const line of unique.filter((l) => column(l, width) === side && !/^\d+$/u.test(l.text)).sort((a, b) => a.bbox.y - b.bbox.y)) {
      const band = local.findLast((b) => Math.abs(b[0].bbox.y - line.bbox.y) < Math.max(b[0].fontSize, line.fontSize) * 0.4)
      if (band) band.push(line); else local.push([line])
    }
    bands.push(...local)
  }
  const rows = []
  for (const band of bands) {
    let row
    for (const line of band.sort((a, b) => a.bbox.x - b.bbox.x)) {
      const gap = row ? line.bbox.x - row.bbox.x - row.bbox.width : Infinity
      const adjacent = row && gap < Math.max(row.fontSize, line.fontSize) * 0.8 && gap > -Math.max(row.fontSize, line.fontSize) * 3
      if (!row || !(excerpt ? column(row, width) === column(line, width) : adjacent)) {
        row = { ...line, sourceIds: [line.id] }; rows.push(row); continue
      }
      const space = row.trailingSpace || line.leadingSpace || gap > Math.min(row.fontSize, line.fontSize) * 0.2
      const size = (row.fontSize * row.text.length + line.fontSize * line.text.length) / (row.text.length + line.text.length)
      row.text += (space ? ' ' : '') + line.text
      row.bbox = { x: row.bbox.x, y: Math.min(row.bbox.y, line.bbox.y), width: line.bbox.x + line.bbox.width - row.bbox.x, height: Math.max(row.bbox.height, line.bbox.height) }
      row.fontSize = size; row.sourceIds.push(line.id); row.trailingSpace = line.trailingSpace
    }
  }
  return rows
}

export function pageBodyBlocks(page, { excerpt = false } = {}) {
  const raw = page.rawLines ?? page.lines.flatMap((l) => l.fragments ?? [l])
  const rows = bodyRows(raw, page.width, excerpt), headings = rows.filter((l) => exerciseHeading.test(l.text))
  let lines = rows.filter((l) => /[\p{L}\uE000-\uF8FF]/u.test(l.text) && l.bbox.y > page.height * 0.12 && l.bbox.y < page.height * 0.92 && !attribution.test(l.text) && !exerciseHeading.test(l.text) && !/^\*/u.test(l.text))
  if (excerpt) {
    // Exercise and attribution headings bound the printed body in each column.
    // This also removes continuations of an author/source line and footnotes.
    const cutoffs = [...headings, ...rows.filter((l) => attribution.test(l.text))]
    lines = lines.filter((l) => !cutoffs.some((h) => column(h, page.width) === column(l, page.width) && l.bbox.y >= h.bbox.y))
  } else lines = lines.filter((l) => !instruction.test(l.text))
  if (!lines.length) return []
  const sizes = new Map()
  for (const line of lines) { const size = Math.round(line.fontSize); sizes.set(size, (sizes.get(size) ?? 0) + line.text.length) }
  const bodySize = [...sizes].sort((a, b) => b[1] - a[1])[0][0]
  if (excerpt) {
    // A source can name scientists/doctors rather than an écrivain. A smaller
    // trailing block ending in a publication year supplies a layout boundary.
    for (const end of rows.filter((l) => l.fontSize < bodySize * 0.95 && /[,©]\s*(?:18|19|20)\d{2}[.)]?\s*$/u.test(l.text))) {
      const preceding = rows.filter((l) => column(l, page.width) === column(end, page.width) && l.bbox.y <= end.bbox.y).sort((a, b) => b.bbox.y - a.bbox.y)
      let top = end.bbox.y
      for (const row of preceding) {
        if (row.fontSize >= bodySize * 0.95 || top - row.bbox.y > bodySize * 2.5) break
        top = row.bbox.y
      }
      lines = lines.filter((l) => column(l, page.width) !== column(end, page.width) || l.bbox.y < top)
    }
    lines = lines.filter((l) => l.fontSize >= bodySize * 0.8 && l.fontSize <= bodySize * 1.25)
  }
  const blocks = []
  for (const side of [0, 1]) {
    const ordered = lines.filter((l) => column(l, page.width) === side).sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x)
    let current
    for (let i = 0; i < ordered.length; i++) {
      const line = ordered[i], previous = current?.lines.at(-1), next = ordered[i + 1]
      if (excerpt && line.fontSize > bodySize * 1.06 && line.text.split(/\s+/u).length < 5 && next && next.bbox.y - line.bbox.y >= bodySize * 2) continue
      const gap = previous ? line.bbox.y - previous.bbox.y - previous.bbox.height : Infinity
      const sameColumn = excerpt || previous && Math.abs(previous.bbox.x - line.bbox.x) < page.width * 0.2
      const sameSize = excerpt || previous && Math.abs(previous.fontSize - line.fontSize) < previous.fontSize * 0.08
      if (current && gap < Math.max(bodySize, line.fontSize) * 3 && gap >= -line.fontSize * 0.5 && sameColumn && sameSize) current.lines.push(line)
      else { current = { side, lines: [line] }; blocks.push(current) }
    }
  }
  let selected = blocks
  if (excerpt) {
    const score = (b) => b.lines.reduce((n, l) => n + l.text.length, 0)
    const body = [...blocks].sort((a, b) => score(b) - score(a))[0]
    if (!body) return []
    const continuation = blocks.filter((b) => b.side !== body.side && b.lines.length >= 3).sort((a, b) => score(b) - score(a))[0]
    selected = [{ lines: [body, continuation].filter(Boolean).sort((a, b) => a.side - b.side).flatMap((b) => b.lines) }]
  }
  const vocabulary = new Set(rows.flatMap((l) => l.text.toLocaleLowerCase('fr').match(/[\p{L}]+/gu) ?? []))
  return selected.map((block) => ({
    text: block.lines.map((l) => l.text).join('\n').replace(/([\p{L}]+)([-\u00ad])\n([\p{Ll}]+)/gu, (_, tail, hyphen, head) => tail + (hyphen === '\u00ad' || vocabulary.has((tail + head).toLocaleLowerCase('fr')) ? '' : '-') + head).replace(/\n/gu, ' ').trim(),
    lineIds: block.lines.flatMap((l) => l.sourceIds), page: page.page, key: page.key,
  })).filter((b) => b.text.length >= 8)
}

export function assessTranscript(text, asr, { minimum = EXCERPT_MINIMUM } = {}) {
  const alignment = alignWords(text, asr.text ?? ''), score = similarity(text, asr.text ?? '')
  const reason = asr.truncated ? 'asr-truncated' : !asr.text?.trim() ? 'empty-asr' : /[\uE000-\uF8FF]/u.test(text) ? 'undecoded-glyphs' : alignment.agreement < minimum || score < minimum ? 'below-agreement-threshold' : null
  return { agreement: alignment.agreement, similarity: score, minimum, differences: alignment.differences, reason, accepted: !reason }
}

export async function supplementEpubTranscripts({ book, samples, media, candidates, navigation, target, cache, noAsr, asrSegmentation, modelDirectory, transcribe, progress = () => {} }) {
  const additions = [], issues = [], drafts = []
  for (const medium of media.filter((m) => m.kind === 'audio' && !candidates.some((c) => c.kind === 'audio' && c.piste === m.piste))) {
    const page = samples.find((p) => p.page === medium.page)
    const excerpt = navigation.units.flatMap((u) => u.sections).some((s) => /extrait/iu.test(s.title) && medium.page >= s.startPage && medium.page <= s.endPage)
    if (!excerpt && !(book.id === 'latelier-b1' && otherB1.has(medium.piste))) continue
    if (!page) { issues.push({ type: 'missing-excerpt-page', piste: medium.piste }); continue }
    const blocks = pageBodyBlocks(page, { excerpt }), base = { id: `audio-${medium.piste}`, kind: 'audio', piste: medium.piste, mediaFile: medium.file, page: page.page, sourcePages: [page.page], sourceRef: medium.sourceRef, accuracy: 'joined', origin: excerpt ? 'page-excerpt' : 'page-text', selection: 'layout-continuous-body' }
    if (noAsr) {
      additions.push({ ...base, text: blocks[0]?.text ?? '', incomplete: true, reviewReason: 'asr-not-run', bodyCandidates: blocks })
      continue
    }
    let asr
    try {
      const audio = await safePath(target, `media/${medium.file}`)
      const key = digest(await readFile(audio))
      asr = await cachedTranscription({ cache, kind: 'epub-asr', key, model: ASR_MODEL, segmentation: asrSegmentation, transcribe: async () => {
        progress(`Whisper 补齐 ${book.id} Piste ${medium.piste}`)
        const recognize = transcribe ?? (await import('../../../server/transcription.mjs')).transcribeAudioPath
        return recognize(audio, ASR_MODEL, { ...(modelDirectory ? { directory: modelDirectory } : {}), referenceText: page.text ?? (page.lines ?? page.rawLines ?? []).map((l) => l.text).join('\n') })
      } })
    } catch (error) {
      additions.push({ ...base, text: blocks[0]?.text ?? '', incomplete: true, reviewReason: 'asr-failed', bodyCandidates: blocks })
      issues.push({ type: 'epub-asr-failed', piste: medium.piste, message: error.message }); continue
    }
    drafts.push({ piste: medium.piste, file: medium.file, text: asr.text, segmentation: asr.segmentation ?? 'legacy-v1', dropped: asr.dropped ?? [], truncated: Boolean(asr.truncated), accuracy: 'asr', modelId: ASR_MODEL, sourceRef: medium.sourceRef })
    if (!blocks.length && !excerpt) {
      additions.push({ ...base, text: asr.text, accuracy: 'asr', origin: 'local-whisper', selection: 'no-printed-body', modelId: ASR_MODEL, incomplete: Boolean(asr.truncated || !asr.text?.trim()), reviewReason: asr.truncated ? 'asr-truncated' : !asr.text?.trim() ? 'empty-asr' : undefined })
      continue
    }
    const ranked = blocks.map((block) => ({ ...block, assessment: assessTranscript(block.text, asr) })).sort((a, b) => b.assessment.agreement - a.assessment.agreement)
    const best = ranked[0], ambiguous = ranked.length > 1 && best.assessment.agreement - ranked[1].assessment.agreement < EXCERPT_MARGIN
    const reason = !best ? 'no-excerpt-body' : ambiguous ? 'ambiguous-body' : best.assessment.reason
    additions.push({ ...base, text: best?.text ?? '', lineIds: best?.lineIds ?? [], agreement: best?.assessment.agreement ?? null, verification: best?.assessment ?? null, incomplete: Boolean(reason), reviewReason: reason ?? undefined, ...(reason ? { bodyCandidates: ranked } : {}) })
  }
  await writeJson(join(target, 'asr-drafts.json'), drafts)
  return { candidates: additions, issues }
}
