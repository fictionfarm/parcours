import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createReadingConnection, friendlyReadingError, READING_MODEL } from './readingProvider.mjs'
import { createCodexConnection } from './codex.mjs'
import { draftingConnection, friendlyGenerationError, isGenerationService, redoEffort } from './generationProvider.mjs'
import { CODEX_MODEL, validateCodexEffort } from './codexPreferences.mjs'
import { estimateErrors } from './exams/ai.mjs'
import { taskCriteria } from './exams/grids.mjs'
import { CORRECTION_TYPES, correctionRanges, normalizeWriting } from './writingText.mjs'
import { LearnError } from './learn.mjs'
import { noSymlinks } from './textbooks/paths.mjs'

export const TASK_SYSTEM = `你是法语写作老师，按 DELF 评分表给学习者的任务稿打分并逐处改错，仅供学习者参考。只输出符合 schema 的 JSON。
输入：level 是等级；task 是任务要求（要做什么、字数、必须用上的语块和语法点）；criteria 是评分表（nameFr、maxPoints、values）；reference 只有转述任务才有，是材料的要点（题目和正确答案，不是原文）；text 是学习者的稿子。
- criteria：按给定顺序逐项给分，nameFr、maxPoints 照抄，points 只能取 values 里的一个；reasonZh 用一两句中文说明理由，引用稿子里的词句；稿子是空的就说明未作答，不虚构引用。
  - Réalisation de la tâche 看 task 的要求有没有做到：字数、文体、必须用上的语块和语法点；转述任务还要看有没有覆盖 reference 的要点、有没有说错。
  - 其余各项只看语言和组织。
- corrections：逐处列出语言错误，每处：original 逐字摘自稿子，尽量短，只包含出错的那几个词；corrected 是改后的写法；type 是 grammaire、conjugaison、accord、orthographe、vocabulaire、registre 之一；explanationZh 用一两句中文，只讲这一处错在哪、为什么这样改。只改确实错误或明显不地道的地方，不要因为风格偏好改写正确的句子。不知道作者是男是女：je、tu、nous、vous 的过去分词和形容词，阴性、阳性两种写法都算对，不要改。
- requirements：task 里每个必须用上的语块和语法点各一条，写 id、used（true/false）和一句中文 noteZh。
- adviceZh：一句中文总建议。
写完后自检：每个 original 都在稿子里；每个 points 都在对应的 values 里；没有把正确的写法改错。`
export const TASK_CORRECTION_VERSION = `task-correction-v1-${createHash('sha256').update(TASK_SYSTEM).digest('hex')}`
export const TASK_FORMAT_ERROR = 'AI 批改格式不对，可以重试或按评分表自评。'
const string = { type: 'string' }
const criterion = { type: 'object', additionalProperties: false, required: ['nameFr', 'nameZh', 'maxPoints', 'points', 'reasonZh'],
  properties: { nameFr: string, nameZh: string, maxPoints: { type: 'number' }, points: { type: 'number' }, reasonZh: string } }
export const TASK_CORRECTION_SCHEMA = { type: 'object', additionalProperties: false, required: ['criteria', 'corrections', 'requirements', 'adviceZh'], properties: {
  criteria: { type: 'array', items: criterion },
  corrections: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['original', 'corrected', 'type', 'explanationZh'],
    properties: { original: string, corrected: string, type: { type: 'string', enum: CORRECTION_TYPES }, explanationZh: string } } },
  requirements: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'used', 'noteZh'], properties: { id: string, used: { type: 'boolean' }, noteZh: string } } },
  adviceZh: string,
} }
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k))
const nonempty = (s) => typeof s === 'string' && s.trim() && s.length <= 6000
export function taskCorrectionErrors(value, input) {
  if (!exact(value, ['criteria', 'corrections', 'requirements', 'adviceZh'])) return ['批改字段不完整或含多余字段']
  const errors = taskScoreErrors(value.criteria, input.level, input.task.purpose, value.adviceZh)
  if (!Array.isArray(value.corrections) || value.corrections.length > 100 || !value.corrections.every((c) => exact(c, ['original', 'corrected', 'type', 'explanationZh'])
    && [c.original, c.corrected, c.explanationZh].every(nonempty) && CORRECTION_TYPES.includes(c.type) && normalizeWriting(c.original) !== normalizeWriting(c.corrected))) errors.push('改错字段无效')
  else if (correctionRanges(input.text, value.corrections).length !== value.corrections.length) errors.push('每个改错原文必须来自稿子，不得重复同一处')
  const ids = input.task.requirements.map((r) => r.id)
  if (!Array.isArray(value.requirements) || value.requirements.length !== ids.length || !value.requirements.every((r, i) => exact(r, ['id', 'used', 'noteZh']) && r.id === ids[i] && typeof r.used === 'boolean' && nonempty(r.noteZh))) errors.push('要求检查须按顺序完整对应语块与语法点')
  return errors
}
export function taskScoreErrors(criteria, level, purpose, adviceZh = '学习者自评') {
  const grid = taskCriteria(level, purpose), total = grid.reduce((n, c) => n + c.maxPoints, 0)
  // Adapt the task's single grid to the existing exam validator, including its discrete-score rule.
  const errors = estimateErrors({ exercises: [{ itemId: 'task', exercise: '任务', maxPoints: total, criteria, adviceZh }] },
    [{ itemId: 'task', exercise: '任务', points: total }], grid.map((c) => c.nameFr).join(' '), { task: grid.map((c) => ({ nameFr: c.nameFr, max: c.maxPoints, values: c.values })) })
  if (Array.isArray(criteria) && criteria.some((c, i) => c?.nameFr !== grid[i]?.nameFr)) errors.push('评分项法语名须原样照抄')
  return errors
}
export function taskCorrectionKey(input, { provider, model, reasoningEffort }) {
  return createHash('sha256').update(JSON.stringify([TASK_CORRECTION_VERSION, provider, model, reasoningEffort, input])).digest('hex')
}
/**
 * The first mark is DeepSeek flash. `redo` asks for a second opinion from `service`, the service chosen in 设置
 * (the caller reads it from the saved settings): Codex as before, DeepSeek with its drafting model, Claude not yet.
 * An injected `connection` stands in only for flash and Codex.
 */
export async function correctTask(input, options = {}) {
  const redo = options.redo === true
  const provider = redo ? options.service : 'deepseek'
  if (!isGenerationService(provider)) throw new LearnError('AI 服务无效，请在设置中重新选择。')
  // What is actually sent: Codex and the flash mark take the saved level; a Claude or DeepSeek redo see redoEffort.
  const redoOn = redo && provider !== 'codex' ? redoEffort(provider, options.reasoningEffort) : undefined
  const reasoningEffort = redoOn ? (validateCodexEffort(options.reasoningEffort), redoOn.record) : validateCodexEffort(options.reasoningEffort)
  let drafting
  if (redoOn) {
    try {
      drafting = await draftingConnection({ generationDeps: options.generationDeps },
        { service: provider, effort: redoOn.send, signal: options.signal, thinking: 'enabled', maxTokens: 16000 })
    } catch (e) { throw new LearnError(friendlyGenerationError(provider, e), e.statusCode ?? 502) }
  }
  // Codex and the flash mark keep their keys; a DeepSeek redo is keyed by its drafting model.
  const model = drafting?.model ?? (provider === 'codex' ? CODEX_MODEL : READING_MODEL)
  const metadata = { provider, model, reasoningEffort }, key = taskCorrectionKey(input, metadata)
  const directory = join(options.directory, 'task-corrections'), path = join(directory, `${key}.json`)
  await noSymlinks(path, { missing: true })
  try {
    const cached = JSON.parse(await readFile(path, 'utf8'))
    if (!taskCorrectionErrors(cached.result, input).length) return { ...cached, cacheKey: key, cached: true }
  } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e }
  const messages = [{ role: 'system', content: TASK_SYSTEM }, { role: 'user', content: JSON.stringify(input) }]
  let result, attempts = 0
  try {
    const connection = drafting?.connection ?? options.connection ?? (provider === 'codex' ? await createCodexConnection(reasoningEffort, options.signal)
      : await createReadingConnection(options.signal, { thinking: 'enabled', maxTokens: 16000 }))
    while (attempts < 2) {
      attempts++
      const response = await connection.complete({ model, ...(provider === 'deepseek' && !drafting ? { reasoning_effort: reasoningEffort } : {}), messages }, options.signal, TASK_CORRECTION_SCHEMA)
      const raw = response.choices?.[0]?.message?.content ?? ''
      let errors
      try { result = JSON.parse(raw); errors = taskCorrectionErrors(result, input) } catch { errors = ['必须返回合法 JSON'] }
      if (response.choices?.[0]?.finish_reason === 'length') errors = ['输出被截断，请缩短理由并保留完整 JSON']
      if (!errors.length) break
      result = undefined
      if (attempts < 2) messages.push({ role: 'assistant', content: raw }, { role: 'user', content: `按以下错误清单重写完整 JSON，仅此一次：${errors.join('；')}` })
    }
  } catch (e) { throw new LearnError(redo ? friendlyGenerationError(provider, e) : friendlyReadingError(e), e.statusCode ?? 502) }
  if (!result) throw new LearnError(TASK_FORMAT_ERROR, 502)
  result.corrections = correctionRanges(input.text, result.corrections).map(({ index, start, end }) => ({ ...result.corrections[index], original: input.text.slice(start, end) }))
  const output = { ...metadata, result, attempts, rewritten: attempts === 2 }
  const temporary = `${path}.${randomUUID()}.tmp`
  try { await mkdir(directory, { recursive: true }); await writeFile(temporary, JSON.stringify(output), { flag: 'wx', mode: 0o600 }); await rename(temporary, path) }
  catch { throw new LearnError('批改已生成，但没有保存到本机。请重试。', 500) }
  finally { await rm(temporary, { force: true }).catch(() => {}) }
  return { ...output, cacheKey: key, cached: false }
}
