import { sourceRef } from '../../../src/learn/sourceRef.mjs'
import { safePath, jsonFile, relativePath } from './files.mjs'

export const BOOKS = {
  'latelier-b1': { title: "L'atelier B1", edition: '2020 · éducadhoc', expected: { pages: 220, units: 11, audio: 144, video: 12 } },
  'latelier-b2': { title: "L'atelier+ B2", edition: 'éducadhoc', expected: { pages: 226, units: 12, audio: 162, video: 6 } },
  'latelier-a1': { title: "L'atelier A1", edition: '2019 · audio L’atelier+ nouvelle édition', expected: { pages: 172, units: 9, audio: 183 }, pdfName: "L'atelier A1 (2019) 学生用书.pdf", audioPath: 'didier-a1/livre', videoPath: 'didier-a1/video' },
  'latelier-a2': { title: "L'atelier A2", edition: '2019 · audio ancienne édition', expected: { pages: 172, units: 9, audio: 97 }, pdfName: "L'atelier A2 (2019) 学生用书.pdf", audioPath: 'didier-a2/old-livre', videoPath: 'didier-a2/new-video' },
  'latelier-a1-cahier': { title: "L'atelier A1 · Cahier", edition: '2019 · audio nouvelle édition', expected: { physicalPages: 59, pages: 118, units: 8, audio: 166 }, pdfName: "L'atelier A1 (2019) 练习册.pdf", audioPath: 'didier-a1/cahier' },
  'latelier-b1-cahier': { title: "L'atelier+ B1 · Cahier audio", edition: 'audio seulement', expected: { pages: 0, audio: 148 }, audioPath: 'didier-cahier/latelier_plus_b1_cahier_audios' },
  'latelier-b2-cahier': { title: "L'atelier+ B2 · Cahier audio", edition: 'audio seulement', expected: { pages: 0, audio: 80 }, audioPath: 'didier-cahier/latelier_plus_b2_cahier_audios' },
}

export function validateManifest(manifest) {
  const errors = [], positive = (n) => Number.isInteger(n) && n >= 0
  if (manifest.schemaVersion !== 1 || !BOOKS[manifest.id]) errors.push('无效的 manifest 版本或教材编号')
  if (!manifest.title || !manifest.edition || !Number.isFinite(Date.parse(manifest.importedAt))) errors.push('书名、版本或导入时间缺失')
  if (!positive(manifest.pageCount) || !positive(manifest.totalPages) || manifest.pageCount !== manifest.pages?.length) errors.push('页数不一致')
  const keys = new Set(), orders = new Set()
  for (const page of manifest.pages ?? []) {
    if (!/^(?:\d+|front-\d+|order-\d+)$/u.test(page.key) || keys.has(page.key) || orders.has(page.order)) errors.push('页键或页序重复/无效')
    keys.add(page.key); orders.add(page.order)
    if (!Number.isInteger(page.order) || page.order < 1 || page.page !== null && !positive(page.page)) errors.push('印刷页码或物理页序无效')
    try { const ref = sourceRef(page.sourceRef); if (ref.id !== manifest.id || ref.kind !== 'textbook' || (ref.page ?? null) !== page.page) errors.push('页面出处不一致') } catch { errors.push('页面 SourceRef 无效') }
  }
  const files = new Set()
  for (const media of manifest.media ?? []) {
    try { relativePath(media.file); sourceRef(media.sourceRef) } catch { errors.push('媒体路径或出处无效') }
    if (media.file?.includes('/') || files.has(media.file)) errors.push('媒体文件名重复/无效')
    files.add(media.file)
  }
  for (const transcript of manifest.transcripts ?? []) if (!files.has(transcript.mediaFile)) errors.push('原文没有对应媒体')
  if (!['pending-human-review', 'claude-reviewed'].includes(manifest.review?.joined)) errors.push('缺少拼接人工验收状态')
  return errors
}

export async function validateOutput(directory, manifest) {
  const errors = validateManifest(manifest)
  for (const page of manifest.pages) {
    try {
      await safePath(directory, `pages/${page.key}.${manifest.format === 'epub' ? 'html' : 'png'}`)
      const text = await jsonFile(await safePath(directory, `text/${page.key}.json`))
      if (text.key !== page.key || !Array.isArray(text.lines) || text.lines.some((l) => !l.text || !['joined', 'ocr', 'ocr-verified'].includes(l.accuracy) || !Object.values(l.bbox).every(Number.isFinite))) errors.push(`页面 ${page.key} 文字结构无效`)
    } catch (error) { errors.push(`页面 ${page.key} 文件缺失或不安全：${error.message}`) }
  }
  for (const media of manifest.media) for (const file of [media.file, media.subtitle].filter(Boolean)) {
    try { await safePath(directory, `media/${file}`) } catch { errors.push(`媒体缺失：${file}`) }
  }
  try {
    const transcripts = await jsonFile(await safePath(directory, 'transcripts.json'))
    if (transcripts.length !== manifest.transcripts.length) errors.push('原文数量不一致')
  } catch { errors.push('缺少 transcripts.json') }
  if (errors.length) throw new Error(`教材输出校验失败：\n${errors.join('\n')}`)
}

export function matchTranscripts(candidates, media, ref, { joinedAccepted = false } = {}) {
  const published = [], quarantined = []
  for (const candidate of candidates) {
    const duplicates = candidates.filter((c) => c.kind === candidate.kind && c.piste === candidate.piste)
    let matches = media.filter((m) => m.kind === candidate.kind && (candidate.mediaFile ? m.file === candidate.mediaFile : m.piste === candidate.piste))
    if (candidate.kind === 'video' && matches.length === 2 && matches.some((m) => /_st\.mp4$/u.test(m.file))) matches = matches.filter((m) => !/_st\.mp4$/u.test(m.file))
    const locations = matches.length === 1 ? matches[0].locations?.filter((l) => l.page !== null && l.page !== undefined) ?? [] : []
    const conflict = candidate.page && locations.length && !locations.some((l) => l.page === candidate.page)
    const reason = candidate.incomplete ? candidate.reviewReason ?? 'incomplete-or-undecoded' : duplicates.length !== 1 ? 'duplicate-number' : matches.length !== 1 ? 'media-not-unique' : conflict ? 'page-location-conflict' : !candidate.text ? 'empty-text' : null
    if (reason) { quarantined.push({ ...candidate, reason }); continue }
    const medium = matches[0], page = candidate.page ?? medium.page ?? null
    published.push({ ...candidate, page, mediaFile: medium.file, mediaPiste: medium.piste, agreement: candidate.agreement ?? null, sourceRef: ref({ page, unit: candidate.sourceRef?.unit ?? medium.unit }), gradingEligible: candidate.accuracy === 'ocr-verified' && candidate.pairingConfirmed !== false || candidate.accuracy === 'joined' && joinedAccepted, review: candidate.review ?? (candidate.accuracy === 'joined' ? (joinedAccepted ? 'claude-reviewed' : 'pending-human-review') : candidate.accuracy === 'ocr' ? 'unverified-words' : candidate.accuracy === 'asr' ? 'asr-only' : 'dual-source-verified') })
  }
  return { published, quarantined }
}
