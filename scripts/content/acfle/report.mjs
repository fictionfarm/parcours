const cell = (value) => String(value ?? '未标注').replace(/\|/gu, '\\|').replace(/\n/gu, '<br>')
const table = (head, rows) => [head.map(cell).join(' | '), head.map(() => '---').join(' | '), ...rows.map((row) => row.map(cell).join(' | '))].join('\n')

export function renderReport(manifest, candidates) {
  const s = manifest.statistics
  return `# ac-fle 导入报告

原始 JSON ${s.jsonFiles} 个，含 H5P 的页面 ${s.h5pPages} 个，纳入 ${s.importedPages} 页。
H5P 原题 ${s.rawExercises} 道，解析有效 ${s.parsedExercises} 道，隔离 ${s.rejectedExercises} 条，去重 ${s.duplicates} 道，保留 ${s.exercises} 道；填空与拖词共 ${s.blankSlots} 个空位。答案冲突 ${s.answerConflicts} 条，见 manifest.conflicts（相关题不自动给单元候选）。

计数以 H5P questions[] / choices[] 的每项及每组 DragText 为一道，保留原题组上下文，多个空逐空判分，不把每个空算一题。去重按完整题面与规范化答案（单选还比对完整选项集合）；不同空位安排或不同题型任务不合并。核对状态见每题 blindCheck 与独立的人工 review。

## 等级与题型

${table(['等级', '题数'], Object.entries(s.byLevel))}

${table(['题型', '题数'], Object.entries(s.byKind))}

等级优先看页面标题、页面自己的练习分类、练习目录链接。多等级且无单一证据时记 null；不读导航栏等级。去重题的统计按保留的首份，其他出处及等级证据见 sources。

## A1 单元候选（待 Claude 审）

${table(['单元', '全部等级候选题数', '其中来自 A1 原页'], Object.entries(s.unitCandidates).map(([unit, count]) => [unit, count, s.unitCandidatesFromA1Pages[unit]]))}

单元之间允许重叠，不能相加为总题数。unit-candidates.json 含每页候选、命中的语法点、对应题 ID 和难度提醒。不同等级的语法交集只是候选。导入器不生成 unit-map.json，也不把候选当作审批。

## 尚未对应的语法点 / 页面

${table(['页面', 'topic', '等级', '题数'], candidates.pages.filter((p) => !p.candidates.length).map((p) => [p.page, p.topic, p.level, p.exerciseIds.length]))}

## 单选首项抽查（跨页面等距抽取，最多 10 题）

H5P 官方 [semantics.json](${manifest.choiceConvention.source}) 明确 choices[].answers 的第一项是正确答案。下表将原始 JSON 第一个选项和导入答案逐项对照；这是抽取一致性检查，linguisticReview 仍为 pending，不冒充盲做或浏览器实测。

${table(['来源 / H5P / 题序', '题干', '原始第一个选项', '导入答案', '数据核对'], manifest.choiceSamples.map((row) => [`${row.url} / ${row.h5pId} / ${row.questionIndex + 1}`, row.prompt, row.originalFirst, row.importedAnswer, row.dataCheck]))}

## 边界与后续

- 未入库的条目（不猜答案）：${manifest.rejected.map((row) => `${row.id}：${row.reason}`).join('；') || '无'}；原始片段保留在 manifest.rejected，供 Claude 核对。
- 答案有冲突的版本（均保留并排除自动候选）：${manifest.conflicts.map((row) => `${row.otherId} / ${row.id}`).join('；') || '无'}。
- accuracy 为 original；新题 blindCheck.status 为 pending。按题 ID 与内容指纹保留的核对统计为 ${JSON.stringify(manifest.preservedChecks ?? { blind: 0, reviews: 0 })}。导入步骤仅在本机运行。
- 未收题型：${manifest.skipped.map((row) => `${row.slug} · ${row.library}`).join('；') || '无'}。
- 导入文件已回读核对。App 中的选题另受单元审批和答案核对状态约束。
- Claude 审核后按 README 的 unit-map.json 格式写显式题 ID，绑定本批 exercisesSha256。原始资料、试用档案和真实学习档案只读。
`
}
