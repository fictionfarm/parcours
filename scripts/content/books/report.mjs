import { join } from 'node:path'
import { STATUSES } from './pairing.mjs'

export function makeReport(manifest, pairing, directory) {
  const selected = manifest.documents.questions.exercisePages
  const parsed = [...new Set(pairing.pairs.filter((p) => p.exerciseId).map((p) => p.page))]
  const exercises = pairing.pairs.filter((p) => p.exerciseId).length
  const pairedRatio = exercises ? pairing.statistics.paired / exercises : 0
  const withImages = (entry) => ({ ...entry, images: (entry.images ?? []).map((path) => join(directory, path)) })
  const itemProblems = pairing.pairs.flatMap((p) => (p.itemAlignment?.reasons ?? []).map((type) => ({ type, exerciseId: p.exerciseId, page: p.page, images: p.images })))
  const problems = [...manifest.issues.map((issue) => ({ ...issue, images: issue.images ?? (issue.pdfPage ? [`${issue.role === 'answers' || issue.type.startsWith('answer-') ? 'answer-' : ''}pages/${issue.pdfPage}.png`] : []) })), ...itemProblems]
  const problemTypes = [...new Set(problems.map((p) => p.type))].sort()
  return { schemaVersion: 1, book: manifest.id, importMode: manifest.importMode, accuracy: manifest.accuracy, gradingEligible: false,
    itemStatistics: manifest.itemStatistics,
    problemSummary: Object.fromEntries(problemTypes.map((type) => [type, { count: problems.filter((p) => p.type === type).length, examples: problems.filter((p) => p.type === type).slice(0, 3).map(withImages) }])),
    statistics: pairing.statistics, exercisePages: parsed.length, selectedExercisePages: selected?.length ?? null,
    sampleAcceptance: selected ? { expectedPages: 10, selected: selected.length, parsed: parsed.length, parsedRatio: parsed.length / selected.length,
      coveragePassed: selected.length === 10 && parsed.length / selected.length >= 0.9,
      pairedRatio, pairedDenominator: exercises, pairedDenominatorMeaning: '全部已解析练习（含 free）；遗漏练习另看 exercise-count-mismatch',
      pairingPassed: pairedRatio >= 0.7, targetPassed: selected.length === 10 && parsed.length / selected.length >= 0.9 && pairedRatio >= 0.7,
      humanReview: 'not-run' } : null,
    sampleSelection: manifest.sampleSelection,
    circleRecognition: manifest.circleRecognition?.map((r) => ({ ...r, image: join(directory, r.image) })) ?? null,
    exerciseCounts: (manifest.exerciseCounts ?? []).map(withImages),
    excludedAnswers: pairing.excludedAnswers,
    examples: Object.fromEntries(STATUSES.map((status) => [status, pairing.pairs.filter((p) => p.status === status).slice(0, 3).map((p) => ({ ...p, images: p.images.map((path) => join(directory, path)) }))])),
    unmatched: pairing.pairs.filter((p) => !['paired', 'free'].includes(p.status)).map(withImages),
    issues: manifest.issues.map((issue) => withImages({ ...issue, images: issue.images ?? (issue.pdfPage ? [`${issue.role === 'answers' || issue.type.startsWith('answer-') ? 'answer-' : ''}pages/${issue.pdfPage}.png`] : []) })),
    note: 'paired 只表示结构数量对齐。识别文字待核对，未盲做，不进入题库。样本不足 3 条的状态只列实际数量。' }
}
export function reportMarkdown(report) {
  const lines = [`# ${report.book} · 练习书导入报告`, '', report.note, '', '| 状态 | 数量 |', '| --- | ---: |', ...STATUSES.map((s) => `| ${s} | ${report.statistics[s]} |`), '',
    `有题目的页面：${report.exercisePages}；指定题目页：${report.selectedExercisePages ?? '全书'}。`, `样本范围外答案：${report.excludedAnswers.length} 条（不计入 no-exercise）。`, '']
  if (report.itemStatistics) lines.push('## 逐小题对齐', '', '| 指标 | 数量 |', '| --- | ---: |', ...Object.entries(report.itemStatistics).map(([k, n]) => `| ${k} | ${n} |`), '', 'items-aligned 仅表示每个小题或空格均有对应答案；尚未通过盲做。', '')
  for (const [type, group] of Object.entries(report.problemSummary ?? {})) {
    lines.push(`## 问题：${type}（${group.count}）`, '', '最多列三例；不足三例时列出全部。', '')
    for (const e of group.examples) lines.push(`- ${e.exerciseId ?? e.id ?? `PDF ${e.pdfPage ?? '?'}`}；${JSON.stringify(e)}`, '', ...e.images.flatMap((p) => [`页面图：${p}`, '', `![${type}](<${p}>)`, '']))
  }
  for (const status of STATUSES) {
    lines.push(`## ${status}`, '')
    if (!report.examples[status].length) lines.push('无此状态的实际样例。', '')
    for (const example of report.examples[status]) lines.push(`- ${example.exerciseId ?? example.answerIds.join(', ')}；题目 p.${example.page ?? '?'}，练习 ${example.number}；${JSON.stringify(example.counts ?? {})}`, ...example.images.map((p) => `  - 页面图：${p}`), '')
  }
  if (report.sampleAcceptance) lines.push(`小样门槛：${JSON.stringify(report.sampleAcceptance)}`, '')
  if (report.sampleSelection) lines.push('## 选页依据', '', `方法：${report.sampleSelection.method}；题目 PDF 页：${report.sampleSelection.exercisePages.join(', ')}；答案 PDF 页：${report.sampleSelection.answerPages.join(', ')}`, '')
  lines.push('## 圆底编号识别', '', '| 册 | PDF 页 | 检测圆数 | 读出数字 | 比例 |', '| --- | ---: | ---: | ---: | ---: |',
    ...(report.circleRecognition ?? []).map((r) => `| ${r.role} | ${r.pdfPage} | ${r.detected} | ${r.recognized} | ${r.recognizedRatio === null ? '无圆' : (r.recognizedRatio * 100).toFixed(1) + '%'} |`), '',
    '## 每页练习数交叉检查', '', ...report.exerciseCounts.map((c) => `- ${JSON.stringify(c)}`), '',
    '## 全部未配对项目', '', ...report.unmatched.map((p) => `- ${JSON.stringify(p)}`), '',
    '## 待审问题', '', ...report.issues.map((i) => `- ${JSON.stringify(i)}`), '')
  return lines.join('\n')
}
