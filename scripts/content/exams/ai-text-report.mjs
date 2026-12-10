import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { examCatalogue } from '../../../server/exams/content.mjs'
import { importExams } from './import.mjs'
import { protectInputs } from './audit-paths.mjs'

export function textCoverageReport(manifests, failures = 0) {
  const papers = manifests.filter((m) => m.category === 'paper')
  const ready = (m, s) => Boolean(m.sections[s].promptText?.trim() && m.sections[s].rubricText?.trim())
  const lines = ['# 阶段 6b-2 文字覆盖统计', '', `导入失败数：${failures}。只统计样题，不把评分表材料算成套数。`, '', '| 等级 | 样题数 | 写作双文字齐全 | 口语双文字齐全 | 写说均齐全 |', '| --- | ---: | ---: | ---: | ---: |']
  for (const level of ['A1.1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']) {
    const rows = papers.filter((m) => m.level === level)
    lines.push(`| ${level} | ${rows.length} | ${rows.filter((m) => ready(m, 'pe')).length} | ${rows.filter((m) => ready(m, 'po')).length} | ${rows.filter((m) => ready(m, 'pe') && ready(m, 'po')).length} |`)
  }
  lines.push('', '| 编号 | pe 题目/评分表 | pe 评分表来源 | po 题目/评分表 | po 评分表来源 |', '| --- | --- | --- | --- | --- |')
  for (const m of papers) lines.push(`| ${m.id} | ${Number(Boolean(m.sections.pe.promptText))}/${Number(Boolean(m.sections.pe.rubricText))} | ${m.sections.pe.rubricSource ?? '—'} | ${Number(Boolean(m.sections.po.promptText))}/${Number(Boolean(m.sections.po.rubricText))} | ${m.sections.po.rubricSource ?? '—'} |`)
  return lines.join('\n') + '\n'
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { content: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, report: { type: 'string' } } })
  if (!values.report || Boolean(values.content) === Boolean(values.from) || values.from && !values.to) throw new Error('需要 --content 只读内容库 --report 临时报告；或 --from 只读原件 --to 新临时内容库 --report 临时报告')
  await protectInputs(values.report, [values.content, values.from, values.to])
  const imported = values.content ? { manifests: await examCatalogue(resolve(values.content)), failures: [] }
    : await importExams({ from: values.from, to: values.to, report: `${values.report}.import.md`, dryRun: true })
  await writeFile(resolve(values.report), textCoverageReport(imported.manifests, imported.failures.length))
  console.log(JSON.stringify({ directories: imported.manifests.length, failures: imported.failures.length, report: resolve(values.report) }))
  if (imported.failures.length) process.exitCode = 1
}
