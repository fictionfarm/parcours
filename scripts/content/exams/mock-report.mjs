// Read-only audit of imported content; output contains IDs/counts/numeric durations only.
import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { examCatalogue } from '../../../server/exams/content.mjs'
import { DURATIONS, SECTIONS, mockEligibility, mockDurations, productionItems } from '../../../server/exams/mock-rules.mjs'
import { importExams } from './import.mjs'

const { values } = parseArgs({ options: { content: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, report: { type: 'string' } } })
if (!values.report || (!values.content && !(values.from && values.to))) throw new Error('用法：--content <只读内容库> --report <临时报告路径>；或 --from <只读原件> --to <新临时目录> --report <临时报告路径>')
const manifests = values.content ? await examCatalogue(resolve(values.content)) : (await importExams({ from: values.from, to: values.to, report: `${values.report}.import.md`, dryRun: true })).manifests
const lines = ['# 阶段 6b-1 只读统计', '', '只输出套数、编号、分项与时长数字；不引用试卷原文。', '', '| 等级 | 满足模拟考条件 | 写/说逐练习分值完整 |', '| --- | ---: | ---: |']
const prepared = (m) => m.dryRun ? { ...m, sections: { ...m.sections, co: { ...m.sections.co, audio: m.sections.co.audio.map((a) => ({ ...a, path: a.path ?? 'dry-run-confirmed-mp3' })) } } } : m
for (const level of Object.keys(DURATIONS)) {
  const eligible = manifests.filter((m) => m.level === level && mockEligibility(prepared(m)).eligible)
  const structured = eligible.filter((m) => ['pe', 'po'].every((s) => productionItems(m, s).every((i) => i.exercise !== '整项')))
  lines.push(`| ${level} | ${eligible.length} | ${structured.length} |`)
}
lines.push('', '## 时长核对', '', '使用现有导入器从有文字层的分项页或考生册封面读出的数值。没有读到的仍需人工核对；未把表值冒充原件实测。口语 durationMinutes 对应考试段，准备段单独列出。', '', '| 样题编号 | 分项 | 读出分钟 | 任务单分钟 | 结论 |', '| --- | --- | ---: | ---: | --- |')
for (const m of manifests.filter((m) => DURATIONS[m.level])) {
  const table = DURATIONS[m.level], durations = mockDurations(m)
  for (const [i, s] of SECTIONS.entries()) {
    const found = m.sections[s].durationMinutes, expected = table[s === 'po' ? 4 : i]
    lines.push(`| ${m.id} | ${s} | ${found ?? '未识别'} | ${expected} | ${found == null ? '待人工核对' : found === expected ? '一致' : '不一致，保留样题值，不改任务单表'} |`)
  }
  lines.push(`| ${m.id} | po 准备 | ${m.sections.po.preparationMinutes ?? '未识别'} | ${table[3]} | 实际采用 ${durations.po.preparation}；未识别时用任务单表 |`)
}
await writeFile(resolve(values.report), `${lines.join('\n')}\n`)
console.log(`已统计 ${manifests.length} 套；报告：${resolve(values.report)}`)
