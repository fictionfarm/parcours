export function reviewSamples(data) {
  const chosen = new Map()
  const add = (page, category) => { if (page && !chosen.has(page.order) && chosen.size < 15) chosen.set(page.order, { ...page, category }) }
  const find = (n) => data.samples.find((p) => (p.publisherPage ?? p.page) === n)
  for (const section of data.sections.filter((s) => /Transcriptions/iu.test(s.title))) add(find(section.startPage), section.title)
  for (const category of [/Tableau/iu, /Situation/iu, /fabrique/iu, /extrait/iu, /Mémo/iu, /Mission/iu]) {
    const section = [...data.sections, ...data.units.flatMap((u) => u.sections)].find((s) => category.test(s.title) && find(s.startPage))
    if (section) add(find(section.startPage), section.title)
  }
  for (const unit of data.units) add(find(unit.startPage), '单元标题')
  for (const page of data.samples) add(page, '补充正文/练习样本')
  return [...chosen.values()].sort((a, b) => a.order - b.order)
}

export function importReport(manifest, data, quarantined, { directory = '.' } = {}) {
  const rows = [['页数', manifest.pageCount, manifest.expected.pages], ['物理 PDF 页', manifest.physicalPages ?? '—', manifest.expected.physicalPages], ['单元', manifest.units.length, manifest.expected.units], ['音频', manifest.statistics.audio, manifest.expected.audio], ['视频文件', manifest.statistics.video, manifest.expected.video], ['已发布文本（含 asr）', manifest.transcripts.length, '逐段与媒体唯一对应'], ['隔离原文', quarantined.length, 0]]
  const report = [
    `# ${manifest.title} 导入报告`, '', `导入时间：${manifest.importedAt}`, `模式：${manifest.importMode}；已导入 ${manifest.pageCount}/${manifest.totalPages} 页。`, '',
    '## 数量核对', '', '| 项目 | 本次输出 | 任务单期望 |', '| --- | ---: | ---: |', ...rows.map(([name, actual, expected]) => `| ${name} | ${actual} | ${expected ?? '待人工核对'} |`), '',
    `源目录媒体库存：${JSON.stringify(manifest.inventory)}。快速模式只复制所选页面关联的媒体；不要把本次输出数量当成整书数量。`, '',
    '## 准确度与页码', '',
    (manifest.review.joined === 'claude-reviewed' ? `joined 已由 ${manifest.review.joinedReview.reviewer} 于 ${manifest.review.joinedReview.date} 验收：${manifest.review.joinedReview.evidence}。joined 原文可判分。` : 'joined 仍待 Claude 验收；manifest.review.joined 为 pending-human-review。原文已匹配不等于拼接已获准判分。') + 'OCR 原始文本和规则修正保留在每行 rawText/corrections；逐词一致或通过 Lexique 单向重音修正的 token 标 ocr-verified；配对确认且至少 95% 原文词已核对时整段可判分，剩余 ocr 词仍不能挖空。',
    'pages 中 page 是印刷页码，order 是书脊/切页顺序，pdfPage 是原 PDF 页序。扫描书可采用已核对的页码偏移规则，并保留页脚观察值和冲突；其余无可靠页码的页用 front-N。目录中的 startPage/endPage 来自出版社导航或已核对的扫描目录。', '',
    '## 空格与字体规则', '',
    `空 span 的宽度达到当前字号的 ${manifest.spaceRatio ?? 0.25} 倍才补空格；负 margin-left 只作为字距。标签边界不补空格；显式空格通常保留，仅当它与相邻负字距的净宽度不超过字号 0.02 倍时取消。字距阈值按未缩放字号计算；字体和文字同时缩放，不改变比值。`,
    '依据：真实页面的小字距与宽间隔分布见下表。逐页 maxKerningRatio 为阈值以下的最大正间隔。行末断词只在软连字符或同页完整词证据支持时合并。',
    '私用区字体编码按内嵌 CFF 字形轮廓与同书 Unicode 字形精确匹配；可用 --glyph-map 提供逐字形目视核对后的映射（按轮廓 SHA-256，不按私用区码位全局替换）。不能唯一还原的字符保留并记录。EPUB 中含未还原字符或缺段的原文放入 review/transcripts.json，不进入 transcripts.json。',
    `本次字形映射指纹：${manifest.glyphMapFingerprint ?? '未提供'}。`, '',
    '| 页键 | 空 span | 补空格 | 最大保留字距/字号 |', '| --- | ---: | ---: | ---: |',
    ...data.samples.filter((p) => p.gapStatistics).map((p) => `| ${p.key} | ${p.gapStatistics.total} | ${p.gapStatistics.inserted} | ${p.gapStatistics.maxKerningRatio} |`), '',
    '## 未通过与待核对', '',
    ...(data.issues.length ? data.issues.map((issue) => `- ${JSON.stringify(issue)}`) : ['本次没有解析异常；人工拼接抽查仍未进行。']), '',
    '### 不发布的原文', '', ...quarantined.map((t) => `- ${t.kind} ${t.piste}：${t.reason}；原文页 ${t.sourcePages.join(', ')}。`), '',
    '### 没有已发布文本的媒体', '', ...manifest.media.filter((m) => !manifest.transcripts.some((t) => t.mediaFile === m.file)).map((m) => `- ${m.file}（${m.kind} ${m.piste ?? '编号待核对'}）`), '',
  ]
  const countBy = (items, key) => items.reduce((counts, item) => { const name = key(item); counts[name] = (counts[name] ?? 0) + 1; return counts }, {})
  report.push('## 问题分类计数', '', `解析问题：${JSON.stringify(countBy(data.issues, (i) => i.type))}。`, `隔离原因：${JSON.stringify(countBy(quarantined, (t) => t.reason))}。`, '')
  if (manifest.format === 'scan') {
    const agreementBucket = (t) => t.agreement === null || t.agreement === undefined ? '未核对' : t.agreement === 1 ? '1.00' : t.agreement >= 0.9 ? '[0.90,1.00)' : t.agreement >= 0.8 ? '[0.80,0.90)' : t.agreement >= 0.5 ? '[0.50,0.80)' : '[0,0.50)'
    report.push('## 扫描目录、页码和原文', '', `目录状态：${manifest.review.toc}；目录指纹：${manifest.tocFingerprint ?? '未提供'}。`,
      ...manifest.units.map((u) => `- 单元 ${u.unit}：${u.title}，p.${u.startPage}–${u.endPage}。`), '',
      `页码规则：${JSON.stringify(manifest.pageRule ?? null)}。`, `页脚校验：${JSON.stringify(manifest.pageRuleCheck)}；${manifest.pageRule ? manifest.pageRuleCheck.conflicts ? '存在冲突，需核对下列问题；保留已核对规则，未被 OCR 覆盖。' : '已观察的页脚未发现冲突；没有识别出页脚的页面不计作独立验证。' : '没有采用偏移规则。'}`, '',
      `切出原文 ${data.candidates.length} 段；发布 ${manifest.transcripts.length} 段；隔离 ${quarantined.length} 段。`, `双源逐词一致率分布（全部候选）：${JSON.stringify(countBy(data.candidates, agreementBucket))}。`, '')
    report.push(`整段 ocr-verified：${manifest.transcripts.filter((t) => t.accuracy === 'ocr-verified').length}；可判分：${manifest.transcripts.filter((t) => t.gradingEligible).length}；重音修正：${data.candidates.reduce((n, t) => n + (t.corrections?.length ?? 0), 0)}。`, `转写分块版本：${manifest.asrSegmentation ?? '未转写'}；词表指纹：${manifest.lexiconFingerprint ?? '未提供'}。`, '')
    if (data.scanAudit) {
      const audit = data.scanAudit
      report.push('## 缺号逐项说明', '', `缺号原因分布：${JSON.stringify(audit.missingReasons)}。`, `图片核对修正：${JSON.stringify(manifest.scanReview)}；指纹：${manifest.scanReviewFingerprint ?? '无'}。保留原 OCR，Codex 目视核对不等于 Claude 或人工验收。`, '',
        ...audit.recoveredTranscripts.map((m) => `- 已恢复 ${m.piste}：${m.reason}；${m.explanation}`), '',
        ...audit.missingTranscripts.map((m) => `- Piste ${m.piste}：${m.reason}（${m.status}）；${m.explanation}\n  依据：${m.evidence.join('；')}\n  缓存转写开头：${m.asrExcerpt ?? '无'}`), '',
        '## 隔离原因与复查依据', '', `主原因计数：${JSON.stringify(audit.quarantineReasons)}。报号剥离只用于配对/逐词比较；原始 ASR 及剥离内容保留在 asr-drafts.json。编号是默认配对；原文至少 20 词、另一候选相似度至少 0.6 且高出至少 0.3 才判配对存疑。空原文及切分异常也隔离。转写远短于原文（包括只转出标题）保留为 ocr、review 为 asr-shorter-than-print；其余文字问题同样保留 ocr 并记录 review。`, '',
        ...quarantined.map((t) => `- Piste ${t.piste}：${t.reason}；${JSON.stringify(t.pairingDiagnostic ?? null)}`), '',
        '## 配对偏移复核', '', `全部接受配对的偏移分布：${JSON.stringify(audit.offsets)}。当前偏移变化：${JSON.stringify(audit.transitions)}。`, '')
      for (const finding of audit.findings) {
        report.push(`### 前轮旧 ${finding.previous.oldPiste} → 新 ${finding.previous.newPiste}`, '', `${finding.conclusion}（${finding.reason}）`, `证据：${JSON.stringify(finding.evidence)}；本轮配对：${JSON.stringify(finding.currentMatches)}。`, '')
        for (const piste of finding.evidence.oldPistes) {
          const candidate = data.candidates.find((t) => t.piste === piste), draft = data.drafts?.find((t) => t.piste === piste)
          report.push(`旧版印刷 Piste ${piste}：`, '', '```text', candidate?.text ?? '未切出', '```', '', `新版同号音频缓存转写（不是新版官方原文）：`, '', '```text', draft?.text ?? '无缓存', '```', '')
        }
      }
    }
    const pool = data.candidates.filter((c) => c.mediaFile)
    const selected = [...new Set(Array.from({ length: Math.min(10, pool.length) }, (_, i) => pool[Math.floor(i * (pool.length - 1) / Math.max(1, Math.min(10, pool.length) - 1))]))]
    report.push('## 听读抽查样本', '', `共 ${selected.length} 段；页面图片是书后原文所在页，标注课本页码是音频对应的练习页。未配对的候选保留在 review/transcripts.json。`, '')
    for (const t of selected) report.push(`### 旧 Piste ${t.piste} → 音频 ${t.mediaPiste ?? t.piste}（课本 p.${t.page ?? '待核对'}）`, '',
      `音频：${t.mediaFile}；文件：${directory}/media/${t.mediaFile}。`, `原文页图：${(t.sourceOrders ?? []).map((order) => `${directory}/pages/${manifest.pages.find((p) => p.order === order)?.key}.png`).join('；')}。`,
      `准确度：${t.accuracy}；逐词一致率：${t.agreement ?? '未核对'}；${t.incomplete ? `隔离：${t.reviewReason ?? '原文不完整'}` : '已配对，仍需听读抽查'}。`, '', '```text', t.text, '```', '')
  }
  if (data.glyphInventory) {
    const g = data.glyphInventory
    report.push('## 字形学习与剩余分布', '', `学习表统计：${JSON.stringify(data.glyphLearning)}。本书实际应用：投票字形 ${g.learned}，形状比对 ${g.shapeMatched ?? 0}，图标 ${g.icons}，核对表 ${g.reviewed}；剩余待核对字形 ${g.pending}。`, `剩余私用码：单词内 ${g.inWords} 处，单独 ${g.standalone} 处。词中沿用审核统计口径：紧邻两侧均为字母；另有含字母相邻串 ${g.wordAdjacent} 处（更保守检查）。已确认为图标的字形映射为空；其余单独私用码仍须核对，不能当作图标通过验收。`, '', '| 页键 | 单词内 | 单独 |', '| --- | ---: | ---: |', ...g.distribution.map((p) => `| ${p.key} | ${p.inWords} | ${p.standalone} |`), '', '## 页面原文与转写核对', '', '门槛沿用扫描音轨配对的 0.62；本轮同时要求词序一致率与原配对相似度均达到 0.62，候选差值至少 0.04。joined 仍需人工拼接验收。', ...data.candidates.filter((c) => c.origin).map((c) => `- Piste ${c.piste} / p.${c.page}：${c.origin}；${c.accuracy}；一致率 ${c.agreement ?? '未执行'}；${c.reviewReason ?? '通过自动比对'}。`), '')
  }
  if (data.pairing) report.push('## A1 新旧音频配对', '', `主偏移：${data.pairing.dominantOffset ?? '无法确定'}。偏移分布：${JSON.stringify(data.pairing.offsets)}。`, '', '| 旧 Piste | 新 Piste | 偏移 | 相似度 |', '| ---: | ---: | ---: | ---: |', ...data.pairing.matches.map((m) => `| ${m.oldPiste} | ${m.newPiste} | ${m.offset} | ${m.similarity.toFixed(4)} |`), '', `未匹配旧段：${data.pairing.unmatchedOld.join(', ')}。`, `未匹配新段（新增候选，需听音频确认）：${data.pairing.unmatchedNew.join(', ')}。`, `偏移异常：${JSON.stringify(data.pairing.issues.filter((i) => i.type === 'offset-anomaly'))}。`, '')
  if (data.joinAudit) {
    const audit = data.joinAudit
    report.push('## 常设版面拼接检查', '', `编号书页检查：${JSON.stringify(audit.summary)}。`, `阈值：${JSON.stringify(audit.policy)}。`,
      '合并前原始相邻行段的间隔/较大字号分布（包含栏间距；负值为包围框重叠）：', '', '```json', JSON.stringify(audit.sourceGapDistribution, null, 2), '```', '',
      '合并后相邻 fragment 的间隔/较大字号分布：', '', '```json', JSON.stringify(audit.gapDistribution, null, 2), '```', '',
      '单个原始 div 内被拆开的间隔/字号分布：', '', '```json', JSON.stringify(audit.splitInternalGapDistribution, null, 2), '```', '',
      '0.25 em 仍决定是否补空格；0.8 em 限制同一行片段相连；超过 2.5 em 是独立验收阈值。短间隔行先形成局部行段，再按横向重叠和纵距形成块；段落不得跨块。表格用制表符且不并入段落。',
      '逐页全部可疑词、宽间隔、叠印、原始重复句、大小写混杂和去字记录保存在 review/join-audit.json。缺少 Lexique / Vision 的页明确标未检查，不计为通过。', '',
      '| 页 | 词数 | 可疑词 | Vision 不含 | 宽间隔行 | 叠印重复行 | 词尾多字母 | 大小写混杂 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      ...audit.pages.map((p) => `| ${p.key} | ${p.wordCount} | ${p.suspiciousCount} | ${p.absentCount} | ${p.wideLines.length} | ${p.repeatedLines.length} | ${p.trailingLetters.length} | ${p.mixedCase.length} |`), '',
      '### 不可见字逐项记录', '', ...audit.pages.flatMap((p) => p.removedInvisible.map((c) => `- p.${p.key} / ${c.line}：${JSON.stringify(c.character)}；RGB ${c.color.join(',')}；周围色差 ${c.colorDistance.toFixed(2)}；原字符 ${JSON.stringify(c.original)}。`)), '',
      '### 每页可疑词例子', '', ...audit.pages.filter((p) => p.suspicious.length).map((p) => `- p.${p.key}：${p.suspicious.slice(0, 20).map((s) => `${s.word}（${s.reason}）`).join('、')}`), '')
  }
  const samples = reviewSamples(data)
  report.push('## 拼接抽查全文', '', `本次样本 ${samples.length} 页。快速模式可能缺少书后原文、表格等类别，完整导入后须重新审阅整书的 15 页样本。`, '')
  for (const page of samples) report.push(`### ${page.key}（顺序 ${page.order}；${page.category}）`, '', `渲染图：${manifest.format === 'scan' ? `${directory}/pages/${page.key}.png` : page.renderedImage ?? page.renderIssue ?? '未提供；需用 render-pages.mjs 渲染并传 --render-dir'}。`, '', '```text', page.text, '```', '')
  return report.join('\n') + '\n'
}
