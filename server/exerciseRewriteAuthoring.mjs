import { normalizeFrenchAnswer } from './frenchAnswerNormalization.mjs'
import { unchangedRewriteIssue } from './exerciseRewriteSource.mjs'

// This is an authoring/repair transport field, never part of saved questions.
// The host gives it a visible source role before fingerprinting or auditing.
export const EXERCISE_REWRITE_AUTHORING_PROTOCOL = `改写原文采用独立作者字段，不靠自然语言标题识别：每题必须返回 rewriteSource。type=rewrite 时，rewriteSource 是待分析或改变的完整法语原文字符串，不含包裹引号、原文标题、空格占位符或目标答案骨架；prompt 只写资料、明确任务指令和作答限制，不再内嵌或重复原文，不另放法语引文或“原句：/原文：”块。宿主会将 rewriteSource 编译为学习者可见的“原文：« … »”并与 prompt 一同展示、检查和审核；这只是原句呈现方式，不是提供目标句骨架。type 不是 rewrite 时 rewriteSource 必须为 null。修复旧题时须将旧 prompt 中原文移到 rewriteSource，删除旧原文块及其标题，保留必要资料和指令。实际变换任务不能只给已满足目标的原文或把原文照抄列为答案；明确允许无需改动的检查任务按可见条件审核，不可借此逃避变换任务。该字段只确定原文角色，法语、答案契约和实际语言操作仍会完整审核。`

function promptQuotes(prompt) {
  const pairs = { '«': '»', '“': '”', '"': '"' }
  const quotes = []
  let closing, start
  for (let index = 0; index < prompt.length; index++) {
    const character = prompt[index]
    if (closing && character === closing) {
      quotes.push(prompt.slice(start + 1, index))
      closing = undefined
    } else if (Object.hasOwn(pairs, character)) {
      if (closing) throw new Error('rewriteSource 协议不接受 prompt 中嵌套引号；请明确资料与指令边界。')
      closing = pairs[character]
      start = index
    } else if (character === '»' || character === '”') {
      throw new Error('rewriteSource 协议不接受 prompt 中不平衡的引号。')
    }
  }
  if (closing) throw new Error('rewriteSource 协议不接受 prompt 中不平衡的引号。')
  return quotes
}

/** Validate fully before mutating. Missing fields keep legacy text and hashes. */
export function compileExerciseRewriteSource(question) {
  if (!Object.hasOwn(question, 'rewriteSource')) return
  if (question.type !== 'rewrite') {
    if (question.rewriteSource !== null) throw new Error('非改写题的 rewriteSource 必须为 null。')
    delete question.rewriteSource
    return
  }
  if (typeof question.rewriteSource !== 'string' || !question.rewriteSource.trim()) {
    throw new Error('改写题的 rewriteSource 必须是非空完整法语原文；不能用 null 或空值退回标题猜测。')
  }
  const source = question.rewriteSource.normalize('NFC').trim()
  if (source.length > 4000 || /\p{Script=Han}/u.test(source)
    || (source.match(/\p{Script=Latin}+/gu) ?? []).length < 2) {
    throw new Error('rewriteSource 须为 4000 字符以内的完整法语原文，不含中文标题或说明。')
  }
  // The host supplies the one outer pair. Reject even balanced inner quotes:
  // the existing learner/audit contract does not support nested source quotes.
  if (/[«»“”"]/u.test(source)) throw new Error('rewriteSource 不得含包裹、嵌套或不平衡引号；仅返回原文正文。')
  if (/_{2,}|…|\.{3}|[\[\]{}<>+]/u.test(source)) throw new Error('rewriteSource 不得是填空、目标句骨架或含占位符的片段。')
  if (/^(?:source|target|answer|example|exemple|modèle|réponse|corrigé|phrase cible)\s*[:：]/iu.test(source)) {
    throw new Error('rewriteSource 只能是待改变的原文，不能包含示例、目标句或答案标签。')
  }
  if (typeof question.prompt !== 'string' || !question.prompt.trim()) throw new Error('改写题仍须提供明确的 prompt 资料与变换指令。')
  const prompt = question.prompt.normalize('NFC').trim()
  const quotes = promptQuotes(prompt)
  if (/[«»]/u.test(prompt) || quotes.some((quote) => /\p{Script=Latin}/u.test(quote) && !/\p{Script=Han}/u.test(quote))) {
    throw new Error('prompt 含竞争法语引文或目标骨架；原文只放 rewriteSource，资料和限制使用明确文字。')
  }
  if (/(?:原[句文]|(?:待改写|待修订)(?:的)?(?:完整)?(?:文本|段落|句子)|source(?: text)?|texte (?:source|original)|phrase (?:source|originale))\s*[:：]/iu.test(prompt)
    || normalizeFrenchAnswer(prompt).includes(normalizeFrenchAnswer(source))) {
    throw new Error('prompt 重复或另列原文；请删除旧原文块及标题，只用 rewriteSource 提供唯一原文。')
  }
  const compiled = `${prompt}\n\n原文：« ${source} »`
  if (compiled.length > 6000) throw new Error('编译后的改写题干超过 6000 字符，请缩短资料与指令。')
  // Reuse the existing task-aware no-op rule, including conditional-checking
  // exemptions. A source role does not establish semantic validity.
  const noOp = unchangedRewriteIssue({ ...question, prompt: compiled })
  if (noOp) throw new Error(noOp)
  question.prompt = compiled
  delete question.rewriteSource
}
