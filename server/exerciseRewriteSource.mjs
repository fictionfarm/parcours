// Source extraction shared by the existing no-op gate and pedagogy audit.
// No sentence is guessed inside instructions; unknown boundaries stay unknown.
export function extractExerciseRewriteSource(rawPrompt) {
  if (typeof rawPrompt !== 'string') return undefined
  const prompt = rawPrompt.normalize('NFC').trim()
  // Reject incomplete/nested quotation boundaries before choosing any source.
  const quotePairs = { '«': '»', '“': '”', '"': '"' }
  let closingQuote
  let quoteCount = 0
  for (const character of prompt) {
    if (closingQuote && character === closingQuote) closingQuote = undefined
    else if (Object.hasOwn(quotePairs, character)) {
      if (closingQuote) return undefined
      closingQuote = quotePairs[character]
      quoteCount += 1
    } else if (character === '»' || character === '”') return undefined
  }
  if (closingQuote) return undefined
  // A source can be introduced by “原句：”, “原文：”, “错误摘要：”, or an explicit transformation
  // instruction, e.g. “将下面引号内的完整原句改写为两个完整法语句子：”.
  // Keep the following quotation as the boundary; never pick a later skeleton.
  const labels = [...prompt.matchAll(/(?:原[句文](?:\s*(?:纠正并)?改写为[^:：«»“”"\n]{1,40})?|错误摘要)\s*[:：]/gu)]
  const sourceLabels = labels.filter((label, index) => {
    const nextLabel = labels[index + 1]
    if (!nextLabel) return true
    const following = prompt.slice(label.index + label[0].length, nextLabel.index)
    // “改写原句：将预期收益…” is an operation before the actual source label.
    // Only exclude that Chinese instruction prefix when it contains no quoted
    // material; quoted or unquoted French sources must still count separately.
    return !(/改写\s*$/u.test(prompt.slice(0, label.index))
      && /^\s*将\p{Script=Han}/u.test(following)
      && !/[«»“”"]/u.test(following))
  })
  if (sourceLabels.length > 1) return undefined
  // A leading transformation verb with an explicit text object also identifies
  // its immediately following French quotation (e.g. 改写错误发言 / 修正并重组发言).
  // Keep this grammar separate from arbitrary headings such as 资料 or 改写要求.
  // Unlike an explicit 原句 label, this form cannot disambiguate several quotes.
  const taskQuote = /^((?:请)?(?:改写|重写|修正|纠正|重组)(?:并(?:改写|重写|修正|纠正|重组))?(?:以下|下面)?(?:错误的?|完整的?)?(?:发言|陈述|句子|段落|摘要|论证(?:结构)?)\s*[:：]\s*)«([^«»]+)»/u.exec(prompt)
  // “修正错误摘要：” already contains an explicit source label; its existing
  // source-versus-background/skeleton distinction remains authoritative.
  const taskSource = taskQuote && !sourceLabels.some((label) => label.index < taskQuote[1].length) ? taskQuote : undefined
  if (taskSource && (quoteCount !== 1 || sourceLabels.length)) return undefined
  const label = sourceLabels[0]
  const labeledQuote = label && /^\s*«([^«»]+)»/u.exec(prompt.slice(label.index + label[0].length))
  const quoted = /(?:«([^«»]+)»|“([^“”]+)”|"([^"]+)")\s*[.!?。]?\s*$/u.exec(prompt)
  let instruction
  let source
  if (taskSource) {
    instruction = `${taskSource[1]} ${prompt.slice(taskSource[0].length)}`.trim()
    source = taskSource[2]
  } else if (labeledQuote) {
    instruction = `${prompt.slice(0, label.index)} ${prompt.slice(label.index + label[0].length + labeledQuote[0].length)}`.trim()
    source = labeledQuote[1]
  } else if (quoted) {
    instruction = prompt.slice(0, quoted.index)
    source = quoted[1] ?? quoted[2] ?? quoted[3]
  } else {
    const colon = prompt.search(/[:：]/u)
    if (colon < 0 || /[:：]/u.test(prompt.slice(colon + 1))) return undefined
    instruction = prompt.slice(0, colon)
    source = prompt.slice(colon + 1).trim()
    if (/[«»“”"]/u.test(source)) return undefined
  }
  if ((source.match(/[\p{L}]+/gu) ?? []).length < 2) return undefined
  return { instruction, source }
}

export function unchangedRewriteIssue(question) {
  if (question.type !== 'rewrite') return undefined
  const extracted = extractExerciseRewriteSource(question.prompt)
  if (!extracted) return undefined
  const { instruction, source } = extracted
  if (!/\b(?:réécri(?:vez|re)|transform(?:ez|er)|mettez|mettre|remplace(?:z|r)|rewrite|transform|replace)\b|改写|改为|变为|换成|转换/iu.test(instruction)) return undefined
  // Conditional correction and verification are different tasks: an unchanged
  // answer can be explicitly valid there. Do not infer their intent from the
  // reference answer or explanation, which may themselves be defective.
  if (/vérifi|jugez|évaluez|dites si|indiquez si|si nécessaire|si besoin|si (?:elle|la phrase) est|le cas échéant|if necessary|if needed|\bcheck\b|检查|判断|核对|必要时|如有|若有|无需|保持原样/iu.test(instruction)) return undefined
  const comparable = (text) => String(text).normalize('NFC').replaceAll('’', "'").replace(/\s+/gu, ' ').trim()
  const original = comparable(source)
  if ([question.answer, ...(question.acceptableAnswers ?? [])].some((answer) => comparable(answer) === original)) {
    return '改写没有实际变化：明确变换任务的接受答案仍包含原句；请重设原句或题目，使要求的语言操作真实发生，不能让学习者抄写原句'
  }
  return undefined
}
