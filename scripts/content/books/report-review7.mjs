import { writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { readJson, outputRoot, writeJson, noSymlinks } from './storage.mjs'
import { alignmentMarkdown } from './realign.mjs'

/** A text-free execution report, generated after Claude's external run. */
export function executionReport(imported, alignment, plan) {
  const lines = ['# 阶段 3b 第 7 轮执行统计', '', '本文件汇总实际产物；dry-run 是费用估计，不代表请求完成或新题入库。', '']
  if (imported) {
    lines.push('## VP B2-C1 导入', '', `练习 ${imported.exercises} 道，小题 ${imported.totalItems} 个；items-aligned ${imported.itemStatistics['items-aligned']} 道，items-partial ${imported.itemStatistics['items-partial']} 道。`, '',
      '| 册 | 印刷页规则 | 页脚符合 / 可读页脚 | 一致率 |', '| --- | --- | ---: | ---: |')
    for (const [role, a] of Object.entries(imported.footerAudit)) lines.push(`| ${role} | ${a.printedPageOffset?.rule ?? '未确认'} | ${a.consistent} / ${a.footerObservations} | ${a.consistency === null ? '未知' : (a.consistency * 100).toFixed(1) + '%'} |`)
    lines.push('', '封面及冲突页不伪造印刷页；逐页问题保存在 review7-numbering-audit.json。', '')
  } else lines.push('VP B2-C1 尚未导入，没有真实导入题数或印刷页规则。', '')
  lines.push(alignmentMarkdown(alignment).replace(/^# /u, '## '), '## fourth 预检', '',
    '| 书 | 练习 / 小题 | input / output tokens | USD 低峰 / 高峰 |', '| --- | ---: | ---: | ---: |')
  for (const p of plan) {
    const e = p.estimate, number = (n) => n == null ? '未知' : n.toFixed(6)
    lines.push(`| ${p.book} | ${e.exercises} / ${e.items} | ${e.inputTokens ?? '未知'} / ${e.outputTokens ?? '未知'} | ${number(e.estimateUsd.offPeak)} / ${number(e.estimateUsd.peak)} |`)
  }
  lines.push('', '费用使用已保存第二批用量和当批费率；VP B2-C1 暂以 VP A2-B1 为参考。不是当前报价或账单。', '')
  return lines.join('\n')
}
export async function runExecutionReport({ imported, aligned, plan, to }) {
  if (!aligned || !plan) throw new Error('需要 --aligned 和 --plan')
  const root = await outputRoot(to, [aligned, plan, imported].filter(Boolean))
  const input = imported ? await readJson(imported) : null, report = await readJson(join(aligned, 'alignment-report.json')), planned = await readJson(plan)
  if (!Array.isArray(planned) || planned.some((p) => p.batch !== 'fourth' || p.dryRun !== true || !p.estimate)) throw new Error('需要 fourth dry-run 的 JSON 输出')
  await mkdir(root, { recursive: true })
  await noSymlinks(join(root, 'review7-execution-report.md'), { missing: true })
  await writeFile(join(root, 'review7-execution-report.md'), executionReport(input, report, planned))
  await writeJson(join(root, 'review7-execution-report.json'), { imported: input, alignment: report, fourthPlan: planned })
  return { report: join(root, 'review7-execution-report.md') }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { imported: { type: 'string' }, aligned: { type: 'string' }, plan: { type: 'string' }, to: { type: 'string' } } })
    console.log(JSON.stringify(await runExecutionReport(values), null, 2))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
