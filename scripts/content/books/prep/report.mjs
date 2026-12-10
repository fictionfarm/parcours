// Metadata-only report: never copy recognized source text into a Markdown report.
export function statisticsMarkdown(book, stats, numbering) {
  const lines = [`# ${book} · 离线切分统计`, '', '此表描述识别与配对结果，不代表已盲做或已入库。', '', '| 部分 | 活动 | 小题 | 单选 | 判断 | 多选 | 开放 | 其他 | paired | count-mismatch | no-answer | no-exercise |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
  for (const [key, p] of Object.entries(stats.parts)) lines.push(`| ${key} | ${[p.activities, p.items, ...['choice', 'judgement', 'multi', 'open', 'other'].map((t) => p.types[t]), ...['paired', 'count-mismatch', 'no-answer', 'no-exercise'].map((s) => p.states[s])].join(' | ')} |`)
  lines.push('', `按两栏处理 ${stats.readingOrder?.twoColumnPages.length ?? 0} 页；推断编号 ${stats.headings?.inferred.length ?? 0} 个；待处理标题 ${stats.headings?.pending.length ?? 0} 项。`, '')
  for (const kind of ['inferred', 'pending']) for (const e of stats.headings?.[kind] ?? []) lines.push(`- ${kind}：${e.role} / PDF ${e.pdfPage} / ${e.lineId} / ${e.column}：${e.reason}；编号 ${e.number ?? '未定'}；前后 ${e.previous ?? '—'} → ${e.next ?? '—'}`)
  lines.push('', '## 配对例子（每部分每状态最多三例；不足三例按实际列）', '')
  for (const [part, p] of Object.entries(stats.parts)) for (const status of ['paired', 'count-mismatch', 'no-answer', 'no-exercise']) {
    lines.push(`- ${part} / ${status}：${p.states[status]} 个活动。`)
    for (const e of p.examples[status] ?? []) lines.push(`  - ${e.key}；题页：${e.questionImages.join('；') || '无'}；答案页：${e.answerImages.join('；') || '无'}`)
  }
  lines.push('', '## 所有未配对活动（仅位置和题号）', '')
  for (const p of stats.pairingIssues ?? []) {
    const locations = (items) => items.map((i) => i.start ? `${i.key} / PDF ${i.start.pdfPage} / ${i.start.lineId} / ${i.start.column}` : i.key).join('；') || '无'
    lines.push(`- ${p.key}：${p.reason}；题目 ${locations(p.questions)}；答案 ${locations(p.answers)}；小题数 ${p.questionItems.length}/${p.answerItems.length}；缺答案题号 ${p.missingAnswerItems.join('、') || '无'}；多余答案题号 ${p.extraAnswerItems.join('、') || '无'}；重复题号 ${p.duplicateQuestionItems.join('、') || '无'}/${p.duplicateAnswerItems.join('、') || '无'}`)
  }
  lines.push('', '## 页脚关系', '')
  for (const [role, n] of Object.entries(numbering)) lines.push(`- ${role}：${n.rule?.rule ?? '未确认统一偏移'}；页脚/偏移未定位 ${n.observations.filter((o) => o.page === null).length} 页；冲突 ${n.issues.length} 项。逐页证据见 paired.json。`)
  lines.push('', '## 音轨与原文', '', '| 活动 | 轨号 | 原文段及页图 | 已对应 | 原文状态 |', '| --- | ---: | --- | --- | --- |')
  for (const a of stats.audio) lines.push(`| ${a.key} | ${a.track ?? '待定位'} | ${a.contextId}；${a.contextPages.join('；')} | ${a.linked ? '是' : '否'} | ${a.contextStatus === 'confirmed' ? '已核定' : a.contextStatus === 'candidate' ? '候选' : '缺失'} |`)
  lines.push('', `未使用音轨：${stats.unusedTracks.map((t) => t.track ?? '?').join('、') || '无'}。未使用不表示可删除，其中可能有不属于本单的口语录音。`, '', '## 批注和未定位内容', '')
  for (const e of stats.handwritingPending ?? []) lines.push(`- 手写批注尚未核对：answers / PDF ${e.pdfPage}；${e.image}`)
  for (const e of stats.excludedLines) lines.push(`- 排除 ${e.role} / PDF ${e.pdfPage} / ${e.id}：${e.reason}；坐标 ${JSON.stringify(e.bbox)}；${e.image}`)
  for (const e of stats.uncertainLines) lines.push(`- 待核对 ${e.role} / PDF ${e.pdfPage} / ${e.id}：${e.reason}；${e.image}`)
  for (const e of stats.unresolved) lines.push(`- 未定位 ${e.role} / PDF ${e.pdfPage} / ${e.lineId}：${e.reason}；${e.image}`)
  for (const e of stats.unlinked) lines.push(`- 不上线 ${e.key}：${e.reason}；${e.questionImages.join('；')}`)
  if (stats.handwritingReview?.length) {
    lines.push('', '## 按页列出的疑似批注', '', '候选依据为置信度、页边与栏间位置、字高和可用的倾斜角。候选需看图确认，未自动排除。', '')
    for (const page of stats.handwritingReview) {
      lines.push(`### PDF ${page.pdfPage}`, '', `候选 ${page.candidates.length} 行，倾斜角数据${page.angleAvailable ? '可用' : '缺失'}。`, '')
      for (const row of page.candidates) lines.push(`- ${row.lineId}，坐标 ${JSON.stringify(row.bbox)}，置信度 ${row.confidence}，依据 ${row.reasons.join(' / ')}`)
      lines.push('')
    }
  }
  return lines.join('\n') + '\n'
}
