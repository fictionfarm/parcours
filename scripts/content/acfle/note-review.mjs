import { copyFile, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { noSymlinks } from '../books/storage.mjs'
import { digest, privateOutput, readJson, writeJson, writeNewDirectory } from './check-data.mjs'
import { readNoteBatch, validateTopicNote } from './note-draft.mjs'
import { noteOverlap } from './note-overlap.mjs'
import { noteMetrics, validateNotesDocument } from '../../../src/learn/supplementalNotes.mjs'

const target = fileURLToPath(new URL('../../../content/notes/notes.json', import.meta.url))
const clean = (text) => String(text ?? '待生成').replace(/\|/gu, ' / ').replace(/[\r\n]/gu, ' ')

export async function reviewNotes({ results, to }) {
  const output = await privateOutput(to, [results]), { plan, state, rows } = await readNoteBatch(results)
  const markdown = ['# 补充讲解审核稿', '', '模型候选，不是最终稿。逐条修改 claude-final.template.json 的 note，另存 claude-final.json；每条确认后把 reviewed 改为 true，并把 reviewer 改为 Claude。不能直接发布模型输出。', '',
    '| 主题 | 状态 | 最大法语连续词数 | 最大中文连续字数 |', '| --- | --- | --- | --- |',
    ...rows.map((row) => `| ${clean(row.title)} | ${row.status} | ${row.overlap?.frenchWords ?? '未生成'} | ${row.overlap?.chineseCharacters ?? '未生成'} |`), '',
    ...rows.flatMap((row) => [`## ${row.title}`, '', row.error ? `待处理：${row.error}` : '等待 Claude 审核', '',
      ...(row.note ? [row.note.overview, '', ...row.note.points.flatMap((point) => [`- ${point.text}`, ...point.examples.map((ex) => `  - ${ex.fr} — ${ex.zh}`)]), '',
        ...row.note.mistakes.map((m) => `- 错：${m.wrongFr} → 对：${m.rightFr}；${m.reasonZh}`), '', `长度：${JSON.stringify(noteMetrics(row.note))}`, ''] : [])]),
    '查重只报告长度，不复制原文。语言准确性、语域、规则例外和语义上的“只认不练”仍需 Claude 审核。', ''].join('\n')
  await writeNewDirectory(output, { 'review.json': { schemaVersion: 1, batchFingerprint: plan.fingerprint, usage: state.usage ?? null, rows }, 'review.md': markdown,
    'claude-final.template.json': { schemaVersion: 1, batchFingerprint: plan.fingerprint, reviewer: null,
      entries: rows.map((row) => ({ id: row.id, reviewed: false, note: row.note })) } })
  return { output, topics: rows.length, statuses: rows.map(({ id, status, overlap }) => ({ id, status, overlap })) }
}

export async function validateFinalNotes({ results, final }) {
  if (!final) throw new Error('需要 --final Claude 单独保存的最终稿')
  const { plan } = await readNoteBatch(results), value = await readJson(final)
  const exact = (row, keys) => row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).sort().join(',') === keys.sort().join(',')
  if (!exact(value, ['schemaVersion', 'batchFingerprint', 'reviewer', 'entries']) || value.schemaVersion !== 1 || value.batchFingerprint !== plan.fingerprint
    || value.reviewer !== 'Claude' || !Array.isArray(value.entries) || value.entries.length !== plan.selected.length
    || new Set(value.entries.map((row) => row?.id)).size !== value.entries.length) throw new Error('最终稿须绑定当前批次，由 Claude 确认全部9个主题')
  const checks = value.entries.map((row) => {
    const entry = plan.selected.find((entry) => entry.topic.id === row?.id)
    if (!entry || !exact(row, ['id', 'reviewed', 'note']) || row.reviewed !== true) throw new Error('最终稿存在缺失、未审核或未知主题')
    validateTopicNote(row.note, entry.topic)
    const overlap = noteOverlap(row.note, entry.sources)
    if (!overlap.passed) throw new Error(`最终稿 ${row.id} 查重未通过：法语${overlap.frenchWords}词，中文${overlap.chineseCharacters}字`)
    return { id: row.id, ...noteMetrics(row.note), overlap }
  })
  const document = validateNotesDocument({ schemaVersion: 1, notes: value.entries.map((row) => row.note) })
  return { document, checks, fingerprint: digest(JSON.stringify(document)), batchFingerprint: plan.fingerprint }
}

export async function installFinalNotes(options) {
  const output = await privateOutput(options.to, [options.results, options.final].filter(Boolean))
  const result = await validateFinalNotes(options)
  await noSymlinks(target)
  const priorRaw = await readFile(target, 'utf8')
  // Reserve a new backup/receipt directory before changing the bundled artifact.
  await writeNewDirectory(output, { 'previous-notes.json': priorRaw, 'validation.json': { checks: result.checks, fingerprint: result.fingerprint, batchFingerprint: result.batchFingerprint } })
  await noSymlinks(dirname(target))
  await writeJson(target, result.document)
  const saved = validateNotesDocument(await readJson(target))
  if (digest(JSON.stringify(saved)) !== result.fingerprint) throw new Error('最终稿写入回读不一致')
  // Exact reviewed prose is retained; formatting only is serialized as JSON.
  await copyFile(target, join(output, 'installed-notes.json'))
  return { installed: target, notes: saved.notes.length, backup: output, fingerprint: result.fingerprint, checks: result.checks }
}
