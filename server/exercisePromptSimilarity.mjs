const PROMPT_INSTRUCTION_PREFIX = /^(?:请)?(?:把|将|用|改写|改成|改为|变为|转换为|完成|填空|选择|纠正|改正)|^(?:consigne|contexte|exercice|phrase|question|situation|transformation)\s*\d*|^(?:transformez|réécrivez|reformulez|mettez|complétez|remplacez|conjuguez|posez|corrigez|convertissez)\b/iu
const PROMPT_BOILERPLATE_TOKENS = new Set([
  'consigne', 'contexte', 'exercice', 'phrase', 'question', 'situation', 'suivante', 'suivant',
  'transformation', 'transformez', 'réécrivez', 'reformulez', 'mettez', 'complétez', 'remplacez',
  'conjuguez', 'posez', 'corrigez', 'convertissez', 'forme', 'négative', 'affirmative',
])

function comparisonParts(value) {
  const prompt = String(value ?? '').normalize('NFC').replaceAll('’', "'").trim()
  const separator = prompt.search(/[:：]/u)
  if (separator <= 0 || !PROMPT_INSTRUCTION_PREFIX.test(prompt.slice(0, separator).trim())) return { core: prompt, target: '' }
  const instruction = prompt.slice(0, separator).toLocaleLowerCase('fr')
  // Keep the requested transformation, while treating wording such as
  // “请改写为” / “改为” as boilerplate. Context labels are not targets.
  // Extract only an explicit destination, never all structure names in an
  // instruction: “use X instead of Y” targets X; “change Y to X” targets X.
  const destination = instruction.match(/(?:用|使用)\s*(.+?)\s*(?:替换|代替)/u)?.[1]
    ?? instruction.match(/(?:改写为|改成|改为|变为|转换为|转为)\s*(.+)$/u)?.[1]
    ?? instruction.match(/(?:utilisant|utilisez|using)\s+(.+?)(?:\s+(?:instead of|à la place de)|$)/u)?.[1]
    ?? instruction.match(/\bpar\s+(.+)$/u)?.[1]
    ?? instruction.match(/(?:\bau\s+|\ben\s+|à la forme\s+|à\s+(?:l'|la\s+|le\s+)?)(.+)$/u)?.[1]
    ?? instruction.match(/^(?:请)?(?:用|使用)\s*(.+?)(?:改写|表达|描述|描绘|$)/u)?.[1]
  const targets = destination ? [
    ['passe-compose', /复合过去时|passé composé/u],
    ['imparfait', /未完成过去时|imparfait/u],
    ['plus-que-parfait', /愈过去时|过去完成时|plus.que.parfait/u],
    ['negation', /否定|négati/u],
    ['affirmation', /肯定|affirmati/u],
    ['first-person', /第一人称|première personne/u],
    ['third-person', /第三人称|troisième personne/u],
  ].filter(([, pattern]) => pattern.test(destination)).map(([name]) => name) : []
  // Mixed/unclear instructions do not license declaring two prompts different.
  return { core: prompt.slice(separator + 1).trim(), target: targets.length === 1 ? targets[0] : '' }
}

function tokenSet(value) {
  return new Set(value.normalize('NFC').toLocaleLowerCase('fr').replaceAll('’', "'")
    .replace(/[.,!?;:]/g, '').split(/[^\p{L}\p{N}']+/u)
    .filter((token) => token && !/^\d+$/u.test(token) && !PROMPT_BOILERPLATE_TOKENS.has(token)))
}

export function promptSimilarity(left, right) {
  const leftParts = comparisonParts(left)
  const rightParts = comparisonParts(right)
  if (leftParts.target && rightParts.target && leftParts.target !== rightParts.target) return 0
  const a = tokenSet(leftParts.core)
  const b = tokenSet(rightParts.core)
  if (!a.size && !b.size) return 1
  let intersection = 0
  for (const token of a) if (b.has(token)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}
