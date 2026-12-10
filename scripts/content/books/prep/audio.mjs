import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileHash } from '../storage.mjs'
import { privateOutput, unique } from './common.mjs'
import { activityHeader } from './headings.mjs'

export function documentHeader(text) {
  const match = /documents?\s+sonores?\s*(?:n[°ºo]?\s*)?(\d+)\s*[,.:]?\s*page\s*(\d+)(?:\s*\(?activit[eé]s?\s*(\d+)(?:\s*(?:[aà–-]|et)\s*(\d+))?)?/iu.exec(text)
  if (!match) return null
  const first = Number(match[3]), last = Number(match[4] ?? match[3])
  return { document: Number(match[1]), questionPage: Number(match[2]),
    activities: first > 0 && last >= first ? Array.from({ length: last - first + 1 }, (_, i) => String(first + i)) : [] }
}

// Return only counts and locations. The recognized text stays in memory.
export function entrainezAudioDocuments(pages) {
  const documents = []
  let header = null, current = null, previousSection = null
  for (const page of pages.filter((p) => p.role === 'answers' && p.pdfPage >= 2 && p.pdfPage <= 13).toSorted((a, b) => a.pdfPage - b.pdfPage)) {
    const section = page.pdfPage <= 10 ? 'co' : 'po'
    if (section !== previousSection) { header = null; current = null }
    previousSection = section
    for (const line of page.lines) {
      const pageHeading = /^page\s+(\d+)$/iu.exec(line.text.trim())
      if (pageHeading && section === 'po' && header) header = { ...header, questionPage: Number(pageHeading[1]) }
      if (/^(?:page\s+\d+|transcriptions?|IV\s*[-–].*)$/iu.test(line.text.trim())
        || line.bbox?.y >= page.height * 0.86 && /^\d{1,3}$/u.test(line.text.trim())) continue
      const doc = documentHeader(line.text), activity = section === 'po' ? activityHeader(line.text) : null
      if (doc) { header = { ...doc, headingLineId: line.id }; current = null }
      if (header && (doc && section === 'co' || activity?.number)) {
        current = { ...header, section, activities: activity ? [activity.number] : header.activities,
          start: { pdfPage: page.pdfPage, lineId: line.id }, pages: [page.pdfPage], lineIds: [], wordCount: 0, characterCount: 0 }
        documents.push(current)
      }
      if (!current || doc || activity) continue
      current.pages = unique([...current.pages, page.pdfPage]); current.lineIds.push(line.id)
      current.wordCount += (line.text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length
      current.characterCount += line.text.replace(/\s/gu, '').length
    }
  }
  return documents
}

export function suggestAudioAlignment(documents, audio) {
  const tracks = [...audio].sort((a, b) => a.track - b.track)
  const aligned = documents.length === tracks.length && new Set(tracks.map((t) => t.track)).size === tracks.length
    && tracks.every((t) => Number.isSafeInteger(t.track) && t.track > 0 && Number.isFinite(t.durationSeconds) && t.durationSeconds > 0)
  const rates = aligned ? documents.map((d, i) => d.wordCount * 60 / tracks[i].durationSeconds).filter((r) => r > 0).sort((a, b) => a - b) : []
  const middle = Math.floor(rates.length / 2)
  const median = rates.length ? rates.length % 2 ? rates[middle] : (rates[middle - 1] + rates[middle]) / 2 : null
  return documents.map((doc, i) => {
    const track = aligned ? tracks[i] : null
    const rate = track ? doc.wordCount * 60 / track.durationSeconds : null
    const relativeRate = median && rate ? rate / median : null
    const lengthCheck = relativeRate === null ? 'unavailable' : relativeRate < 0.5 || relativeRate > 2 ? 'outlier' : 'within-series-range'
    return { ...doc, order: i + 1, suggestedTrack: track?.track ?? null, file: track?.file ?? null,
      durationSeconds: track?.durationSeconds ?? null, wordsPerMinute: rate, relativeRate, lengthCheck,
      excluded: doc.section === 'po', status: 'proposal',
      basis: !aligned ? '文档段数与轨道数不同、轨号重复或时长无效，需人工定位。'
        : `按原文段出现顺序对应音轨顺序。词数除以时长与全组中位数比较，${lengthCheck === 'within-series-range' ? '落在中位数的 0.5–2 倍内' : '需另行核对'}。${doc.section === 'po' ? '原文位于口语页，排除出听力导入。' : '待 Claude 确认。'}` }
  })
}

export function abcAudioAudit(data, audio) {
  return audio.map((track) => {
    const keys = data.pairs.filter((p) => p.question?.section === 'co' && p.question.part === track.part && track.activities.includes(p.question.number)).map((p) => p.key)
    const contexts = unique(keys.map((key) => data.contexts.find((c) => c.key === key)?.id)).map((id) => data.contexts.find((c) => c.id === id)).filter(Boolean)
    return { track: track.track, file: track.file, part: track.part, activities: track.activities, keys,
      durationSeconds: track.durationSeconds, linked: keys.length > 0 && keys.every((key) => data.mappings.some((m) => m.key === key && m.track?.track === track.track && m.linked)),
      contextPages: unique(contexts.flatMap((c) => c.pages.map((p) => p.pdfPage))),
      wordCount: contexts.reduce((n, c) => n + (c.text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length, 0),
      basis: keys.length ? '文件名中的部分与活动号对应，待 Claude 核对原页和音频。' : '文件名活动未出现在本轮题目范围内，保留未使用。' }
  })
}

const execute = promisify(execFile)
export async function audioProposals(data, { from, to }) {
  const output = await privateOutput(to, [from, data.inventory.root].filter(Boolean)), audio = []
  for (const track of data.inventory.audio) {
    if (await fileHash(track.path) !== track.sha256) throw new Error('音频指纹变化，停止建议生成')
    const result = await execute('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', track.path])
    const durationSeconds = Number(result.stdout.trim())
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error('音频时长无效')
    if (await fileHash(track.path) !== track.sha256) throw new Error('音频读取后指纹变化')
    audio.push({ ...track, durationSeconds })
  }
  const entrainez = data.book === 'entrainez-delf-b2'
  const rows = entrainez ? suggestAudioAlignment(entrainezAudioDocuments(data.pages), audio).map((row) => ({ ...row,
    keys: row.excluded ? [] : data.pairs.filter((p) => p.question?.section === 'co' && row.activities.includes(p.question.number)).map((p) => p.key) })) : abcAudioAudit(data, audio)
  const proposal = { schemaVersion: 1, book: data.book, sourceFingerprint: data.fingerprint, status: 'awaiting-claude-review',
    method: '原文顺序及文件名元数据，ffprobe 只读时长。词数按 Unicode 字母数字及词内撇号连字符估算，字符数去空白，均受 OCR 和断行影响。未试听。',
    rows, audio: entrainez ? rows.filter((r) => !r.excluded && r.suggestedTrack !== null && r.keys.length).map((r) => ({ keys: r.keys, track: r.suggestedTrack })) : [],
    unmatchedTracks: audio.filter((a) => entrainez && !rows.some((r) => r.suggestedTrack === a.track)).map(({ track, file, durationSeconds }) => ({ track, file, durationSeconds })),
    starts: [], textCorrections: [] }
  const lines = [`# ${data.book} 音轨对应建议`, '', proposal.method, '', '所有对应均待 Claude 确认。', '']
  if (entrainez) {
    lines.push('| 用途 | 文档号 / 题目页 | 活动 | 答案 PDF 页 | 建议轨号 | 时长（秒） | 原文词数 / 字符数 | 词/分钟 | 依据 |', '| --- | --- | --- | --- | ---: | ---: | --- | ---: | --- |')
    for (const r of rows) lines.push(`| ${r.excluded ? '口语，排除' : '听力'} | ${r.document} / ${r.questionPage} | ${r.activities.join('、')} | ${r.pages.join('、')} | ${r.suggestedTrack ?? '待定'} | ${r.durationSeconds?.toFixed(2) ?? '—'} | ${r.wordCount} / ${r.characterCount} | ${r.wordsPerMinute?.toFixed(1) ?? '—'} | ${r.basis} |`)
  } else {
    lines.push('| 轨号 | 部分 | 文件名活动 | 本轮活动键 | 时长（秒） | 原文 PDF 页 | 原文词数 | 已绑定 | 依据 |', '| ---: | --- | --- | --- | ---: | --- | ---: | --- | --- |')
    for (const r of rows) lines.push(`| ${r.track} | ${r.part} | ${r.activities.join('、')} | ${r.keys.join('、') || '无'} | ${r.durationSeconds.toFixed(2)} | ${r.contextPages.join('、') || '无'} | ${r.wordCount} | ${r.linked ? '是' : '否'} | ${r.basis} |`)
  }
  await mkdir(output, { recursive: true })
  await writeFile(join(output, `${data.book}-audio-proposals.json`), JSON.stringify(proposal, null, 2) + '\n', { flag: 'wx' })
  await writeFile(join(output, `${data.book}-audio-proposals.md`), lines.join('\n') + '\n', { flag: 'wx' })
  return { book: data.book, output, rows: rows.length, excluded: rows.filter((r) => r.excluded).length, unmatchedTracks: proposal.unmatchedTracks.length }
}
