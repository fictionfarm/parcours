import { parseArgs } from 'node:util'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { EXAM_ID, gradingItems } from '../../../server/exams/content.mjs'
import { runExamAI } from '../../../server/exams/ai.mjs'
import { validateCodexEffort } from '../../../server/codexPreferences.mjs'
import { safePath } from '../../../server/textbooks/paths.mjs'
import { protectInputs } from './audit-paths.mjs'

// A dry-run manifest is sufficient for a comparison: no page image or audio is read.
async function comparisonManifest(content, id) {
  if (!EXAM_ID.test(id)) throw new Error('样题编号无效')
  const manifest = JSON.parse(await readFile(await safePath(join(content, 'exams'), `${id}/manifest.json`), 'utf8'))
  if (manifest.schemaVersion !== 1 || manifest.id !== id || !manifest.fingerprint || !manifest.sections?.pe || !manifest.sections?.po) throw new Error('内容清单无效')
  return manifest
}

export async function compareSamples({ content, ids, samples, reasoningEffort, directory, run = runExamAI }) {
  const rows = []
  for (const sample of samples) {
    if (!ids.includes(sample.examId)) continue
    if (!['writing', 'oral'].includes(sample.kind) || typeof sample.text !== 'string' || !sample.text.trim() || sample.text.length > 60000) throw new Error('自编输入必须注明 kind: writing/oral、examId 和非空 text（最多 60000 字符）')
    const manifest = await comparisonManifest(content, sample.examId), code = sample.kind === 'writing' ? 'pe' : 'po'
    const section = manifest.sections[code]
    if (!section.promptText || !section.rubricText) { rows.push({ sample, unavailable: true }); continue }
    const all = gradingItems(manifest, code)
    const items = sample.kind === 'writing' ? all.filter((i) => i.exercise === String(sample.exercise)) : all
    if (!items.length || sample.kind === 'writing' && items.length !== 1) throw new Error(`自编输入练习编号与元数据不符：${manifest.id}`)
    const row = { sample, outputs: {} }
    for (const provider of ['deepseek', 'codex']) {
      const began = performance.now()
      try {
        const output = await run({ kind: sample.kind, examId: manifest.id, level: manifest.level, provider, reasoningEffort,
          promptText: section.promptText, rubricText: section.rubricText, items: items.map(({ itemId, exercise, points }) => ({ itemId, exercise, points })),
          responses: sample.kind === 'writing' ? { [items[0].itemId]: sample.text } : sample.text,
        }, { directory })
        row.outputs[provider] = { ...output, measuredMs: Math.round(performance.now() - began) }
      } catch (error) { row.outputs[provider] = { error: true, failureKind: error.failureKind === 'format' ? 'format' : 'provider', attempts: error.attempts ?? 0, rewritten: Boolean(error.rewritten), measuredMs: Math.round(performance.now() - began) } } // Do not echo transport/model text into reports.
    }
    rows.push(row)
  }
  return rows
}
export function comparisonReport(rows) {
  const lines = ['# 阶段 6b-2 双来源对比', '', '输入作文和转写稿必须由 Claude 自编。评分表项目只以序号列出，不引用题目、评分表原文或模型理由。失败不表示零分；口语只比较建议，绝不打分。', '']
  const fence = (text) => { const marker = '~'.repeat(Math.max(4, ...[...text.matchAll(/~+/gu)].map((m) => m[0].length + 1))); return `${marker}\n${text}\n${marker}` }
  for (const [index, row] of rows.entries()) {
    lines.push(`## 输入 ${index + 1} · ${row.sample.examId} · ${row.sample.kind === 'writing' ? `写作练习 ${String(row.sample.exercise).replace(/[^\p{L}\p{N}-]/gu, '')}` : '口语'}`, '', fence(row.sample.text), '')
    if (row.unavailable) { lines.push('缺少题目或评分表文字，未发送。', ''); continue }
    lines.push('| 来源 | 模型 / 强度 | 实测毫秒 | 首次通过 | 重写 | 缓存 | 总分 / 各项分 |', '| --- | --- | ---: | --- | --- | --- | --- |')
    const totals = {}, oralCounts = []
    for (const provider of ['deepseek', 'codex']) {
      const output = row.outputs[provider]
      if (output.error) { lines.push(`| ${provider} | 失败 | ${output.measuredMs} | 否 | ${output.rewritten ? '是' : '否'} | 否 | 未获得有效结果（${output.failureKind}） |`); continue }
      let scores = '不评分'
      if (row.sample.kind === 'writing') {
        totals[provider] = output.result.exercises.reduce((sum, ex) => sum + ex.criteria.reduce((n, c) => n + c.points, 0), 0)
        scores = `${totals[provider]} / ${output.result.exercises.reduce((n, e) => n + e.maxPoints, 0)}；` + output.result.exercises.map((ex) => ex.criteria.map((c, i) => `项${i + 1} ${c.points}/${c.maxPoints}`).join('，')).join('；')
      }
      lines.push(`| ${provider} | ${output.model} / ${output.reasoningEffort} | ${output.measuredMs} | ${output.attempts === 1 ? '是' : '否'} | ${output.rewritten ? '是' : '否'} | ${output.cached ? '是' : '否'} | ${scores} |`)
      // Model advice can quote private prompts/rubrics: keep oral advice in local cache,
      // and report completeness counts only. Claude can inspect the cache locally.
      if (row.sample.kind === 'oral') oralCounts.push(`\n${provider}：已覆盖 ${output.result.coverage.coveredZh.length} 项；遗漏 ${output.result.coverage.missingZh.length} 项；改进 ${output.result.improvements.length} 条。\n`)
    }
    lines.push(...oralCounts)
    if (row.sample.kind === 'writing' && totals.deepseek !== undefined && totals.codex !== undefined) lines.push('', `分差（DeepSeek − Codex）：${totals.deepseek - totals.codex}。`)
    lines.push('')
  }
  return lines.join('\n') + '\n'
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { content: { type: 'string' }, ids: { type: 'string' }, essays: { type: 'string' }, transcripts: { type: 'string' }, report: { type: 'string' }, effort: { type: 'string' } } })
  if (!values.content || !values.ids || !values.essays && !values.transcripts || !values.report || !values.effort) throw new Error('需要 --content 内容库 --ids 编号1,编号2 --essays 自编作文目录 [--transcripts 自编转写目录] --effort 设置里的强度 --report 临时报告.md')
  const ids = values.ids.split(','); if (!ids.every((id) => EXAM_ID.test(id))) throw new Error('样题编号无效')
  validateCodexEffort(values.effort)
  await protectInputs(values.report, [values.content, values.essays, values.transcripts])
  const samples = []
  for (const [folder, kind] of [[values.essays, 'writing'], [values.transcripts, 'oral']]) if (folder) {
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.json')) continue
      samples.push({ ...JSON.parse(await readFile(await safePath(resolve(folder), entry.name), 'utf8')), kind })
    }
  }
  const directory = await mkdtemp(join(tmpdir(), 'parcours-ai-compare-'))
  const rows = await compareSamples({ content: resolve(values.content), ids, samples, reasoningEffort: values.effort, directory })
  if (!rows.length) throw new Error('没有匹配的自编输入，未调用模型')
  await writeFile(resolve(values.report), comparisonReport(rows))
  console.log(JSON.stringify({ samples: rows.length, report: resolve(values.report), cache: directory }))
  if (rows.some((row) => row.unavailable || Object.values(row.outputs).some((out) => out.error))) process.exitCode = 1
}
