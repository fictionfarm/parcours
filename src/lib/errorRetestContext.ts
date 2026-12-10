import { db, type ParcoursDatabase } from '@/db/db'
import { isExactFrenchAnswer, materializeExerciseAnswer } from '@/lib/answerValidation'
import { acceptedVerbAnswers } from '@/lib/verbAnswerValidation'
import { exerciseAnswerBinding } from '@/lib/practiceResponses'
import { recallCue } from '@/lib/recallCue'
import type { ErrorEntry, ExerciseGrading, ExerciseQuestion } from '@/types/domain'

export interface ErrorRetestContext {
  policy: 'closed' | 'semantic' | 'insufficient'
  question: ExerciseQuestion
  inputLabel: string
  reason?: string
  binding: string
  roundKey: string
  model?: string
}

/** A saved round survives UI retries but changes after a confirmed failed retest. */
export function errorRetestRoundKey(entry: ErrorEntry): string {
  return JSON.stringify(['error-retest', entry.id, entry.createdAt, entry.nextRetestDate])
}

export function errorRetestSourceTables(database: ParcoursDatabase) {
  return [database.exerciseAttempts, database.exerciseSets, database.verbAttempts, database.verbs,
    database.vocabulary, database.writingCorrections, database.writingVersions]
}

export async function resolveErrorRetestContext(entry: ErrorEntry, database: ParcoursDatabase = db): Promise<ErrorRetestContext> {
  const roundKey = errorRetestRoundKey(entry)
  const base: ExerciseQuestion = {
    id: `retest-${entry.id}`, type: 'rewrite', prompt: '此记录没有保留完整的复测要求，请先查看原记录。', options: [],
    answer: entry.correction, acceptableAnswers: [], explanation: '复测依据原题要求核对。',
    conceptKey: entry.componentKey || entry.category, retestErrorId: entry.id,
  }
  let question = base
  let policy: ErrorRetestContext['policy'] = 'insufficient'
  let inputLabel = '保留你尝试的答案'
  let reason = '缺少可验证的原题要求，暂时不能可靠判分。原记录仍保留，也可以练习同类新题。'
  let model: string | undefined
  let sourceBinding: unknown = null

  if (!entry.sourceDetached && entry.sourceId && entry.sourceType === 'exercise') {
    const attempt = await database.exerciseAttempts.get(entry.sourceId)
    const set = attempt ? await database.exerciseSets.get(attempt.setId) : undefined
    const source = set?.questions.find((q) => q.id === attempt?.questionId)
    // Older embedded retests only said "correct this error" and lost the original task.
    if (source && attempt && !source.retestErrorId
      && entry.original === materializeExerciseAnswer(source, attempt.answer)
      && entry.correction === materializeExerciseAnswer(source, attempt.grading?.correction ?? source.answer)
      && (!attempt.grading || attempt.grading.questionFingerprint === exerciseAnswerBinding(source))) {
      question = { ...source, id: base.id, retestErrorId: entry.id }
      if (attempt.grading?.verdict === 'incorrect' && attempt.grading.correction?.trim()) {
        question.acceptableAnswers = [...new Set([...source.acceptableAnswers, attempt.grading.correction.trim()])]
      }
      policy = source.type === 'multiple-choice' ? 'closed' : 'semantic'
      inputLabel = source.type === 'fill-blank' ? '填写空格中的法语' : source.type === 'multiple-choice' ? '写出原题中的正确选项' : '写出完整改写句'
      model = set?.reviewModel || set?.model
      sourceBinding = ['exercise', attempt?.id, set?.id, exerciseAnswerBinding(source)]
    } else reason = '找不到完整的原练习题干和作答要求；只有错误句不能决定原题应怎样回答。'
  } else if (!entry.sourceDetached && entry.sourceId && entry.sourceType === 'verb') {
    const attempt = await database.verbAttempts.get(entry.sourceId)
    const verb = attempt ? await database.verbs.get(attempt.verbId) : undefined
    if (attempt && verb && attempt.expected && attempt.person && attempt.tense
      && entry.original === attempt.answer.trim() && entry.correction === attempt.expected) {
      question = { ...base, prompt: `写出动词 ${verb.lemma} 在 ${attempt.tense}、${attempt.person} 人称的形式。`, answer: attempt.expected,
        acceptableAnswers: acceptedVerbAnswers(attempt.expected, attempt.person, attempt.tense), explanation: `${verb.lemma} · ${attempt.tense} · ${attempt.person}。` }
      policy = 'closed'; inputLabel = '写出指定人称与时态的变位'
      sourceBinding = ['verb', attempt.id, verb.lemma, attempt.tense, attempt.person, attempt.expected]
    } else reason = '原动词、人称或时态记录已缺失，不能只凭一个变位猜测这次复测要求。'
  } else if (!entry.sourceDetached && entry.sourceId && entry.sourceType === 'vocabulary') {
    const word = await database.vocabulary.get(entry.sourceId)
    // The target must still be the word whose recall created this error.
    if (word?.meaning.trim() && isExactFrenchAnswer(word.term, entry.correction)) {
      const meaning = word.meaning.trim()
      // Preserve useful bilingual context while masking the same target as the recall card.
      const cue = recallCue(meaning, undefined, word.term)
      const recallPrompt = word.recallPrompt?.trim()
      const safePrompt = recallPrompt ? recallCue(recallPrompt, undefined, word.term) : ''
      if (/[\p{L}\p{N}]/u.test(cue.replaceAll('【待回忆的表达】', ''))) {
        question = { ...base, prompt: `回忆你收录的法语词或句块。中文提示：${cue}。${safePrompt ? `本次表达要求：${safePrompt} ` : ''}请写出原词条，不用同义改述替代。`, answer: word.term,
          explanation: '这次复测检验指定词条的主动提取。' }
        policy = 'closed'; inputLabel = '写出所收录的法语词或句块'
        sourceBinding = ['vocabulary', word.id, word.term, meaning, ...(recallPrompt ? [recallPrompt] : [])]
      } else reason = '词条释义中包含答案，缺少可用于主动回忆的独立提示；请先查看原记录。'
    } else reason = '原词条已改变或没有独立释义，无法确认此次要提取的目标词。'
  } else if (!entry.sourceDetached && entry.sourceId && entry.sourceType === 'writing') {
    const correctionId = entry.id.startsWith('error-') ? entry.id.slice(6) : ''
    const correction = correctionId ? await database.writingCorrections.get(correctionId) : undefined
    const version = correction?.versionId ? await database.writingVersions.get(correction.versionId) : undefined
    const start = correction?.sourceStartOffset
    const end = correction?.sourceEndOffset
    if (correction && version && correction.projectId === entry.sourceId && version.projectId === entry.sourceId
      && start !== undefined && end !== undefined && start >= 0 && end > start && end <= version.body.length
      && version.body.slice(start, end) === correction.original && correction.original === entry.original && correction.replacement === entry.correction) {
      // Only the surrounding paragraph is needed; never send the whole writing archive.
      const paragraphStart = version.body.lastIndexOf('\n', start - 1) + 1
      const paragraphEnd = version.body.indexOf('\n', end)
      const before = version.body.slice(paragraphStart, start)
      const after = version.body.slice(end, paragraphEnd < 0 ? version.body.length : paragraphEnd)
      const prompt = `在下列原稿语境中，修正方括号内的片段；保持原意、周围文字和语域。只写替换片段。\n${before}【${correction.original}】${after}`
      if (prompt.length <= 6000) {
        question = { ...base, prompt, answerUnit: 'fragment', explanation: '结合原稿语境，只核对所标记片段的替换表达。' }
        policy = 'semantic'; inputLabel = '只写标记片段的替换表达'
        sourceBinding = ['writing', correction.id, version.id, start, end, prompt, correction.replacement]
      } else reason = '原稿这一段过长，无法完整纳入单题核对；答案保留，暂不判分。'
    } else reason = '缺少批改当时的原稿或固定位置，无法确认这处表达的真实上下文。'
  } else if (entry.sourceType === 'listening') {
    reason = '这条记录没有保留可验证的原听辨片段与作答要求，不能把近义改述当作听写通过。'
  }

  if (policy === 'insufficient' && entry.retestPrompt?.trim() && entry.retestAnswer?.trim() && entry.retestAnswerUnit) {
    const unit = entry.retestAnswerUnit
    inputLabel = unit === 'sentence' ? '写出完整句子' : unit === 'fragment' ? '只写空格或指定片段' : '写出指定目标，不用同义改述'
    question = { ...base, answer: entry.retestAnswer.trim(), answerUnit: unit === 'fragment' ? 'fragment' : 'sentence',
      prompt: `你保存的原题要求：${entry.retestPrompt.trim()}\n当时的作答：${entry.original}\n作答范围：${inputLabel}。`,
      explanation: '根据你明确保存的原题要求核对。' }
    // A specified vocabulary or listening target cannot be replaced with a synonym.
    policy = unit === 'target' || entry.sourceType === 'vocabulary' || entry.sourceType === 'listening' ? 'closed' : 'semantic'
    sourceBinding = ['explicit-task', entry.retestPrompt.trim(), unit, entry.retestAnswer.trim(), entry.original]
  }

  const binding = JSON.stringify([roundKey, entry.original, entry.correction, entry.category, entry.componentKey ?? null, entry.sourceType ?? null,
    entry.sourceId ?? null, entry.sourceDetached, policy, sourceBinding, exerciseAnswerBinding(question)])
  return { policy, question, inputLabel, reason: policy === 'insufficient' ? reason : undefined, binding, roundKey, model }
}

export function referenceErrorRetestGrading(context: ErrorRetestContext, answer: string): ExerciseGrading | undefined {
  if (context.policy === 'insufficient' || !answer.trim()) return
  const correct = [context.question.answer, ...context.question.acceptableAnswers].some((expected) => isExactFrenchAnswer(answer, expected))
  if (!correct && context.policy !== 'closed') return
  return {
    method: context.question.type === 'multiple-choice' ? 'choice' : 'reference', questionId: context.question.id,
    questionFingerprint: exerciseAnswerBinding(context.question), userAnswer: answer.trim(), verdict: correct ? 'correct' : 'incorrect',
    explanation: correct ? '这次答案符合原题的参考表达。' : '这次答案未符合指定目标，请对照参考表达。',
    correction: correct ? null : context.question.answer, reviewedAt: new Date().toISOString(),
  }
}

export function validateErrorRetestGrading(context: ErrorRetestContext, answer: string, grading: ExerciseGrading): boolean {
  if (context.policy === 'insufficient' || grading.questionId !== context.question.id
    || grading.questionFingerprint !== exerciseAnswerBinding(context.question) || grading.userAnswer !== answer.trim()) {
    throw new Error('复测题目来源或答案已改变，请重新打开这条记录。')
  }
  if ((grading.method === 'deepseek' || grading.method === 'codex')) {
    if (context.policy !== 'semantic') throw new Error('此项复测必须核对指定目标，不能用语义改述替代。')
    if (!grading.model?.trim() || (grading.verdict === 'correct' && grading.correction !== null)) throw new Error('核对凭据不完整，尚未记分。')
    if (grading.verdict === 'incorrect' && !grading.correction?.trim()) throw new Error('复测结果缺少参考表达，尚未记分。')
  } else {
    const reference = referenceErrorRetestGrading(context, answer)
    if (!reference || reference.verdict !== grading.verdict) throw new Error('这份答案仍需核对，尚未记分。')
  }
  return grading.verdict === 'correct'
}
