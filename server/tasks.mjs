import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import pointsFile from '../content/grammar/points.json' with { type: 'json' }
import topicsFile from '../content/grammar/topics.json' with { type: 'json' }
import { GRAMMAR_BANK } from '../src/learn/unitExercises.mjs'
import { CONNECTEUR_CHUNKS } from '../src/learn/connecteurChunks.mjs'
import { chunkInitials } from '../src/learn/chunks.mjs'
import { taskStages, rungStates, taskChunks, taskGrammar, taskTemplate, taskLocalChecks, taskPassed, readingTaskResult, taskWithForm, taskInstruction, TASK_RULES, TASK_SPEAKING } from '../src/learn/tasks.mjs'
import { createLearnStore, learnDirectory, LearnError } from './learn.mjs'
import { contentDirectory } from './contentStore.mjs'
import { createMainlineStore } from './mainline.mjs'
import { createPruningStore, utilityLines } from './pruning-store.mjs'
import { createTaskStore } from './taskStore.mjs'
import { taskReadingCatalogue, selectTaskReading, selectTaskPair, selectTaskExam, taskMaterialInput, taskMaterialLink } from './taskMaterials.mjs'
import { materialQuestions, readMaterial, writeMaterialCache } from './materialQuestions.mjs'
import { createExamStore } from './exams/store.mjs'
import { taskCriteria, taskPurpose, taskScoreValues } from './exams/grids.mjs'
import { correctTask, taskScoreErrors } from './taskCorrection.mjs'
import { generationServiceOf } from './generationPreferences.mjs'
import { chooseTaskLine, isTaskListening, taskListeningMaterial, taskListeningRows, listeningTaskResult, taskListeningCache, listeningTaskReference } from './taskListening.mjs'
import { DAILY_LISTENING_SOURCES } from './daily-listening.mjs'
import { noSymlinks } from './textbooks/paths.mjs'

const fields = (input, allowed) => {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((k) => !allowed.includes(k))) throw new LearnError('任务参数无效，只接受本机任务编号和本次操作。')
}
const draftText = (text) => { if (typeof text !== 'string' || text.length > TASK_RULES.maximumDraft) throw new LearnError('稿子最多 6000 字符。'); return text }
const base = (task) => ({ ladderId: task.ladderId, rung: task.rung, taskId: task.taskId })
export function taskMarkPayload(task, requirements, text, reference) {
  return { level: task.level, task: { instruction: taskInstruction(task), length: task.template.length,
    ...(task.rung === 2 && task.form === 'spoken' ? { mode: 'spoken', assessment: '这是口头转述的本机转写稿，学习者已改正识别错误。不按拼写、标点、大小写扣分；词形、语法、用词照常评。不评发音、语调或流利度。' } : {}),
    ...(task.level === 'C1' ? { purpose: taskPurpose(task.rung) } : {}),
    requirements: [...requirements.chunks.map((c) => ({ id: c.id, kind: 'chunk', fr: c.fr })), { id: requirements.grammar.id, kind: 'grammar', nameZh: requirements.grammar.nameZh }] },
    criteria: taskCriteria(task.level, taskPurpose(task.rung)).map((c) => ({ ...c, values: taskScoreValues(c) })), ...([2, 5].includes(task.rung) ? { reference } : {}), text }
}
export function examTaskResult(result) {
  if (!result?.submitted) return null
  // Confirmed/manual marks are authoritative when present; otherwise use the latest AI estimate.
  if (result.complete) {
    const confirmedAI = result.items?.length && result.items.every((item) => item.criteria?.length && item.criteria.every((c) => c.points === c.estimatedPoints))
    return { method: confirmedAI ? 'ai' : 'self', score: result.score, total: result.total, passed: taskPassed(result.score, result.total) }
  }
  const estimate = result.estimate
  if (!estimate?.exercises?.length) return null
  const score = estimate.exercises.reduce((sum, ex) => sum + ex.criteria.reduce((n, c) => n + c.points, 0), 0)
  const total = estimate.exercises.reduce((sum, ex) => sum + ex.maxPoints, 0)
  return { method: 'ai', score, total, passed: total === result.total && taskPassed(score, total) }
}

export function createTasksService(options = {}) {
  const directory = options.directory ?? learnDirectory(), content = options.content ?? contentDirectory(), now = options.now ?? (() => new Date())
  const store = createTaskStore(directory), learn = createLearnStore(directory)
  const mainline = options.mainline ?? createMainlineStore({ directory, content, bank: options.bank })
  const exams = options.exams ?? createExamStore({ directory, content, now })
  const points = options.points ?? [...pointsFile.points, ...topicsFile.topics.map((t) => ({ key: t.key, label: t.labelZh }))]
  const stamp = () => now().toISOString()
  async function context() {
    const [position, records, events, pruning, usage] = await Promise.all([mainline.position(), learn.records(), store.read(), createPruningStore(directory).latest(), utilityLines(join(directory, 'material-usage.jsonl'))])
    const stages = taskStages(position.books, position, events)
    return { position, records, events, stages, usage, repair: pruning?.candidates ?? [],
      chunks: [...CONNECTEUR_CHUNKS, ...position.books.flatMap((b) => b.chunks ?? [])], items: [...(options.bank ?? GRAMMAR_BANK), ...position.units.flatMap((u) => u.exercises ?? [])] }
  }
  function locate(ctx, input) {
    const assigned = ctx.events.find((e) => e.type === 'assigned' && e.taskId === input.taskId)
    if (!assigned) throw new LearnError('任务尚未安排，请重新打开阶段。', 404)
    const task = ctx.events.findLast((e) => ['material-replaced', 'line-switched'].includes(e.type) && e.taskId === assigned.taskId) ?? assigned
    return taskWithForm({ ...task, ...(task.rung === 1 ? { line: task.line ?? 'reading', lineChosenBy: task.lineChosenBy ?? 'local' } : {}) }, ctx.events)
  }
  function requirements(ctx, task) {
    const chunks = task.requirements.chunks.map((id) => ctx.chunks.find((c) => c.id === id))
    const point = points.find((p) => p.key === task.requirements.grammar)
    if (chunks.some((c) => !c) || !point) throw new LearnError('这项任务的语块或语法点暂时无法读取，请恢复内容后继续。', 409)
    return { chunks, grammar: { id: point.key, nameZh: point.label } }
  }
  async function seen() {
    const path = join(directory, 'tasks-viewed.json')
    await noSymlinks(path, { missing: true })
    try { const data = JSON.parse(await readFile(path, 'utf8')); return Array.isArray(data) ? data.filter((id) => typeof id === 'string') : [] }
    catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) return []; throw e }
  }
  async function view(task, ctx) {
    const own = activeEvents(ctx, task), req = requirements(ctx, task)
    const reading = task.rung === 5 ? await synthesisReading(ctx, task) : undefined
    const medium = task.material?.kind === 'listening-track' ? ctx.position.books.find((b) => b.id === task.material.id)?.media.find((m) => m.id === task.material.media) : undefined
    const label = task.material?.kind === 'listening-programme' ? DAILY_LISTENING_SOURCES.find((s) => s.id === task.material.id)?.name ?? task.material.id
      : task.material?.kind === 'listening-track' ? `L’atelier ${task.material.id.slice(-2).toUpperCase()} · 第 ${medium?.piste ?? task.material.media} 条音轨` : undefined
    const last = task.rung === 1 ? own.findLast((e) => e.type === 'answered' && e.sessionId) : isTaskListening(task.material) ? completedListening(ctx, task) : undefined
    const canSwitchToListening = task.rung === 1 && task.line !== 'listening' && !own.some((e) => e.type === 'completed')
      && !ctx.events.some((e) => e.ladderId === task.ladderId && e.type === 'line-switched')
      && Boolean((await selectFirst(ctx, ctx.stages.available.find((s) => s.id === task.ladderId), 'listening')).material)
    const reviewLink = last ? `/listening?result=${encodeURIComponent(last.sessionId)}` : undefined
    return { task: { ...taskWithForm(task, ctx.events), line: task.line ?? 'reading', materialLabel: label, reviewLink, canSwitchToListening,
      lineSwitched: ctx.events.some((e) => e.taskId === task.taskId && e.type === 'line-switched'), ...(task.rung === 5 ? { links: task.materials.map(taskMaterialLink) } : { link: taskMaterialLink(task.material) }), hints: req.chunks.map((c) => ({ id: c.id, zh: c.zh, initials: chunkInitials(c.fr) })), grammar: req.grammar },
      drafts: own.filter((e) => e.type === 'draft'), marks: own.filter((e) => e.type === 'marked'), choices: own.filter((e) => e.type === 'correction-choice'),
      completed: own.find((e) => e.type === 'completed') ?? null, answered: own.filter((e) => e.type === 'answered'),
      ...(reading ? { reading: reading.map(({ group: _group, ...r }) => r), writingReady: reading.every((r) => r.complete) } : {}),
      criteria: taskCriteria(task.level, taskPurpose(task.rung)).map((c) => ({ ...c, values: taskScoreValues(c) })) }
  }
  function activeEvents(ctx, task) {
    const own = ctx.events.filter((e) => e.taskId === task.taskId)
    return [1, 5].includes(task.rung) ? own.slice(Math.max(0, own.findLastIndex((e) => ['material-replaced', 'line-switched'].includes(e.type)))) : own
  }
  function selectedMaterial(task, index) {
    if (task.rung === 5 && ![0, 1].includes(index) || task.rung !== 5 && index !== undefined) throw new LearnError('材料编号无效。')
    return task.rung === 5 ? task.materials[index] : task.material
  }
  function matchesGroup(group, material, level) {
    return group.material.kind === material.kind && group.material.id === material.id && group.level === level
      && (material.kind !== 'textbook' || JSON.stringify(group.material.pages) === JSON.stringify(material.pages))
      && (material.kind !== 'literature' || JSON.stringify(group.requestedRange) === JSON.stringify(material.range))
  }
  async function synthesisReading(ctx, task) {
    return Promise.all(task.materials.map(async (material, materialIndex) => {
      const own = ctx.events.filter((e) => e.taskId === task.taskId)
      const since = own.findLastIndex((e) => e.type === 'material-replaced' && [materialIndex, 'both'].includes(e.materialIndex))
      const ids = new Set(own.slice(since + 1).filter((e) => e.type === 'answered' && e.materialIndex === materialIndex).map((e) => e.attemptId))
      const attempts = ctx.records.materialAttempts.filter((a) => ids.has(a.id))
      let latest
      for (const attempt of [...attempts].reverse()) {
        const group = await readingGroup(attempt.groupId)
        if (!matchesGroup(group, material, task.level)) continue
        const session = attempts.filter((a) => a.groupId === group.groupId && a.sessionId === attempt.sessionId)
        const complete = group.questions.length > 0 && group.questions.every((q) => session.some((a) => a.questionId === q.id))
        const result = readingTaskResult(session, group)
        const status = { materialIndex, complete, score: result.score, total: result.total, group }
        if (complete) return status
        latest ??= status
      }
      return latest ?? { materialIndex, complete: false, score: 0, total: 0 }
    }))
  }
  async function requireWriting(ctx, task) {
    if (![2, 3, 5].includes(task.rung)) throw new LearnError('这一级没有任务写稿。')
    if (task.rung === 5 && !(await synthesisReading(ctx, task)).every((r) => r.complete)) throw new LearnError('请先把两份材料的每一道题都答完。', 409)
  }
  async function finish(task, result, extra = {}) {
    if (!result?.passed) return
    const events = await store.read()
    if (!events.some((e) => e.type === 'completed' && e.taskId === task.taskId)) await store.append({ ...base(task), at: stamp(), type: 'completed', method: result.method, score: result.score, total: result.total, ...extra })
  }
  async function readingGroup(id) {
    if (!/^material-[a-f0-9-]{36}$/u.test(id)) throw new LearnError('材料题组编号无效。')
    try { return JSON.parse(await readFile(join(directory, 'private-bank', 'material-questions', 'groups', `${id}.json`), 'utf8')) }
    catch { throw new LearnError('本机题组暂时无法读取，请重新打开读懂任务。', 409) }
  }
  async function syncExam(ctx, task) {
    const answers = ctx.events.filter((e) => e.taskId === task.taskId && e.type === 'answered' && e.activityId)
    for (const answer of answers) {
      const result = await exams.result(answer.activityId)
      if (result.started.sourceRef.id !== task.material.id || result.started.section !== 'pe') throw new LearnError('考试记录与任务不一致。', 409)
      await finish(task, examTaskResult(result), { activityId: answer.activityId })
    }
  }
  function chooseRequirements(ctx, stage) {
    const chunks = taskChunks(ctx.chunks, stage, ctx.position, ctx.records)
    const grammar = taskGrammar({ stage, position: ctx.position, items: ctx.items, points, records: ctx.records, repair: ctx.repair, now: now() })
    const needed = stage.level.startsWith('A') ? 2 : 3
    if (chunks.length < needed || !grammar) return { reason: `本阶段尚缺${chunks.length < needed ? `可用语块（需 ${needed} 个）` : ''}${chunks.length < needed && !grammar ? '和' : ''}${!grammar ? '已学语法点的中文名称' : ''}，请继续主线或补齐本机题库。` }
    return { chunks: chunks.map((c) => c.id), grammar: grammar.id }
  }
  async function selectFirst(ctx, stage, line, exclude) {
    if (line === 'listening') return taskListeningMaterial(ctx, stage, { content, directory, now: now() }, exclude)
    return selectTaskReading(await taskReadingCatalogue({ content, stage, position: ctx.position, books: ctx.position.books, ...options.catalogue }), { stage, ...ctx })
  }
  function completedListening(ctx, task) {
    const complete = ctx.events.find((e) => e.ladderId === task.ladderId && e.rung === 1 && e.type === 'completed')
    return ctx.records.listening.find((r) => r.sessionId === complete?.sessionId && r.episodeId === complete?.episodeId)
  }
  const actions = {
    overview: () => store.serial(async () => {
      const ctx = await context(), viewed = await seen()
      for (const task of ctx.events.filter((e) => e.type === 'assigned' && e.rung === 4)) {
        if (!ctx.events.some((e) => e.taskId === task.taskId && e.type === 'completed')) await syncExam(ctx, task)
      }
      ctx.events = await store.read()
      ctx.stages = taskStages(ctx.position.books, ctx.position, ctx.events)
      return { ladders: ctx.stages.available.map((s) => ({ ...s, rungs: rungStates(ctx.events, s.id, now()) })), mismatches: ctx.stages.mismatches,
        unseenSynthesis: ctx.stages.available.filter((s) => !viewed.includes(`${s.id}:5`) && rungStates(ctx.events, s.id, now()).some((r) => r.rung === 5)).map((s) => s.id),
        unseen: ctx.stages.available.filter((s) => !viewed.includes(s.id)).map((s) => s.id), current: ctx.position.current ? { bookId: ctx.position.current.bookId, unit: ctx.position.current.unit } : null }
    }),
    open: (input) => store.serial(async () => {
      fields(input, ['ladderId', 'rung'])
      const ctx = await context(), stage = ctx.stages.available.find((s) => s.id === input.ladderId)
      if (!stage || !rungStates(ctx.events, stage.id, now()).some((r) => r.rung === input.rung)) throw new LearnError('请先完成上一级，或继续主线到这个阶段。', 409)
      const viewed = await seen()
      await writeMaterialCache(join(directory, 'tasks-viewed.json'), [...new Set([...viewed, ...ctx.stages.available.map((s) => s.id), ...(input.rung === 5 ? [`${stage.id}:5`] : [])])])
      const previous = ctx.events.find((e) => e.type === 'assigned' && e.ladderId === stage.id && e.rung === input.rung)
      if (previous) {
        const task = locate(ctx, previous)
        if (task.rung === 4) { await syncExam(ctx, task); ctx.events = await store.read() }
        return view(task, ctx)
      }
      let lineChoice = input.rung === 1 ? chooseTaskLine(ctx.records, now()) : undefined
      let selected
      if (input.rung === 1) {
        selected = await selectFirst(ctx, stage, lineChoice.line)
        if (!selected.material) {
          const other = lineChoice.line === 'reading' ? 'listening' : 'reading'
          const fallback = await selectFirst(ctx, stage, other)
          if (!fallback.material) return { reason: stage.level.startsWith('A')
            ? '本阶段已学的课本页还没有可用的成段文字，也没有符合条件的可听音轨。第 0 单元多是练习页，学到第 1 单元后会出第 1 级。'
            : `${selected.reason} ${fallback.reason}` }
          selected = { ...fallback, reason: other === 'listening' ? '本阶段已学的课本页还没有可用的成段文字，这一级用听。' : '本阶段没有可用的听力材料，这一级用读。' }
          lineChoice = { ...lineChoice, line: other, lineChosenBy: 'availability' }
        }
      }
      else if (input.rung === 5) selected = selectTaskPair(await taskReadingCatalogue({ content, stage, position: ctx.position, books: ctx.position.books, ...options.catalogue, singlePages: true }), { stage, ...ctx })
      else if (input.rung === 4) selected = await selectTaskExam(content, stage, await exams.events(), ctx.events, ctx.records.pruning)
      else {
        const first = locate(ctx, ctx.events.find((e) => e.type === 'assigned' && e.ladderId === stage.id && e.rung === 1))
        selected = { material: first.material }
      }
      if (selected.reason && input.rung !== 1) return { reason: selected.reason }
      const req = chooseRequirements(ctx, stage)
      if (req.reason) return req
      const task = { type: 'assigned', at: stamp(), taskId: `task-${randomUUID()}`, ladderId: stage.id, level: stage.level, rung: input.rung,
        ...(input.rung === 5 ? { materials: selected.materials, pairing: selected.pairing } : { material: selected.material ?? null }),
        ...(lineChoice ?? {}), ...(selected.reason ? { materialReason: selected.reason } : {}), requirements: req,
        ...(input.rung === 2 ? { form: 'spoken', formChosenBy: 'default' } : {}),
        template: taskTemplate(stage.level, input.rung, selected.material ?? (lineChoice?.line === 'listening' ? { kind: 'listening-track' } : {})) }
      await store.append(task); ctx.events.push(task)
      return view(task, ctx)
    }),
    replace: (input) => store.serial(async () => {
      fields(input, ['taskId', 'reason', 'materialIndex'])
      if (!['too-few-auto', 'unavailable', 'choose-another'].includes(input.reason)) throw new LearnError('换材料原因无效。')
      const ctx = await context(), task = locate(ctx, input), stage = ctx.stages.available.find((s) => s.id === task.ladderId)
      if (![1, 5].includes(task.rung) || ctx.events.some((e) => e.taskId === task.taskId && e.type === 'completed')) throw new LearnError('这一级已完成，保留原材料。', 409)
      if (task.rung === 5 ? ![0, 1, 'both'].includes(input.materialIndex) : input.materialIndex !== undefined) throw new LearnError('材料编号无效。')
      const keep = task.rung === 5 && input.materialIndex !== 'both' ? task.materials[1 - input.materialIndex] : undefined
      const selected = task.rung === 1 ? await selectFirst(ctx, stage, task.line, task.material)
        : selectTaskPair(await taskReadingCatalogue({ content, stage, position: ctx.position, books: ctx.position.books, ...options.catalogue, singlePages: true }), { stage, ...ctx }, keep)
      if (selected.reason) return { reason: selected.reason, canSwitchToListening: task.rung === 1 && task.line === 'reading'
        && !ctx.events.some((e) => e.ladderId === task.ladderId && e.type === 'line-switched')
        && Boolean((await selectFirst(ctx, stage, 'listening')).material) }
      if (keep && input.materialIndex === 0) selected.materials.reverse()
      const updated = { ...task, type: 'material-replaced', at: stamp(), ...(task.rung === 5 ? { materials: selected.materials, materialIndex: input.materialIndex, pairing: selected.pairing } : { material: selected.material }), reason: input.reason, materialReason: task.lineChosenBy === 'availability' ? task.materialReason : undefined, template: taskTemplate(task.level, task.rung, selected.material) }
      await store.append(updated); ctx.events.push(updated)
      return view(updated, ctx)
    }),
    switchLine: (input) => store.serial(async () => {
      fields(input, ['taskId'])
      const ctx = await context(), task = locate(ctx, input)
      if (task.rung !== 1 || ctx.events.some((e) => e.taskId === task.taskId && e.type === 'completed')) throw new LearnError('台阶 1 已完成，不能改版本。', 409)
      if (ctx.events.some((e) => e.ladderId === task.ladderId && e.type === 'line-switched')) throw new LearnError('这个阶梯已经改过一次版本。', 409)
      const stage = ctx.stages.available.find((s) => s.id === task.ladderId), line = task.line === 'listening' ? 'reading' : 'listening'
      const selected = await selectFirst(ctx, stage, line), req = chooseRequirements(ctx, stage)
      if (selected.reason) return { reason: selected.reason }
      if (req.reason) return req
      const updated = { ...task, type: 'line-switched', at: stamp(), fromLine: task.line, toLine: line, line, lineChosenBy: 'learner',
        lineStats: task.lineStats ?? chooseTaskLine(ctx.records, now()).lineStats,
        material: selected.material ?? null, materialReason: selected.reason, requirements: req,
        template: taskTemplate(task.level, 1, selected.material ?? (line === 'listening' ? { kind: 'listening-track' } : {})) }
      await store.append(updated); ctx.events.push(updated)
      return view(updated, ctx)
    }),
    switchForm: (input) => store.serial(async () => {
      fields(input, ['taskId'])
      const ctx = await context(), task = locate(ctx, input)
      if (task.rung !== 2 || ctx.events.some((e) => e.taskId === task.taskId && e.type === 'completed')) throw new LearnError('第 2 级已完成，不能改形式。', 409)
      if (ctx.events.some((e) => e.ladderId === task.ladderId && e.type === 'form-switched')) throw new LearnError('这个阶梯的第 2 级已经改过一次形式。', 409)
      const event = await store.append({ ...base(task), type: 'form-switched', at: stamp(), fromForm: task.form, toForm: task.form === 'spoken' ? 'written' : 'spoken' })
      ctx.events.push(event)
      return view(taskWithForm(task, ctx.events), ctx)
    }),
    listening: (input) => store.serial(async () => {
      fields(input, ['taskId'])
      const ctx = await context(), task = locate(ctx, input)
      if (task.rung !== 1 || task.line !== 'listening' || !isTaskListening(task.material)) throw new LearnError('请先选择听力材料。')
      const own = activeEvents(ctx, task), rows = taskListeningRows(task, ctx.records, own.filter((e) => e.type === 'answered'))
      const track = task.material.kind === 'listening-track'
      let result, latest
      for (const row of rows) {
        if (!own.some((e) => e.type === 'answered' && e.sessionId === row.sessionId)) await store.append({ ...base(task), type: 'answered', at: stamp(), sessionId: row.sessionId, episodeId: row.episodeId })
        latest = row; result = listeningTaskResult(row, task.material)
        if (result.passed) {
          await finish(task, { ...result, method: 'local' }, { sessionId: row.sessionId, episodeId: row.episodeId })
          break
        }
      }
      return { ...(result ?? { score: 0, total: 0, enough: false, passed: false }), sessionId: latest?.sessionId, episodeId: latest?.episodeId,
        message: !result ? '尚未找到任务安排后保存的对应听力记录。请先去盲听页面作答并保存。'
          : !result.enough ? `${track ? '这组' : '这期'}大意题不足 ${result.minimum} 道，请换一份材料。` : result.passed ? '第 1 级已完成。'
            : track ? '大意题还没有达到 80%，可以再听这条音轨重答，或换一份材料。'
              : '大意题还没有达到 80%，可以再听同一期重答，或换一份材料。节目每天只有一期，可从盲听记录查看这一期。' }
    }),
    questions: async (input, requestOptions = {}) => {
      fields(input, ['taskId', 'refresh', 'materialIndex'])
      const ctx = await context(), task = locate(ctx, input)
      if (![1, 5].includes(task.rung) || task.line === 'listening' || !task.material && task.rung === 1) throw new LearnError('只有读懂或综合任务可以出题。')
      return materialQuestions({ ...taskMaterialInput(selectedMaterial(task, input.materialIndex)), ...(input.refresh === undefined ? {} : { refresh: input.refresh }) }, { ...options.materialOptions, ...requestOptions, directory, content, level: task.level, ...(task.rung === 1 ? { answerTimeoutMs: 900_000 } : {}) })
    },
    answered: (input) => store.serial(async () => {
      fields(input, ['taskId', 'attemptId', 'materialIndex'])
      const ctx = await context(), task = locate(ctx, input)
      const attempt = ctx.records.materialAttempts.find((a) => a.id === input.attemptId)
      if (![1, 5].includes(task.rung) || task.line === 'listening' || !task.material && task.rung === 1 || !attempt || attempt.at < task.at) throw new LearnError('这条材料作答不属于当前任务。')
      const group = await readingGroup(attempt.groupId), m = selectedMaterial(task, input.materialIndex)
      if (!matchesGroup(group, m, task.level)) throw new LearnError('题组与任务材料不一致。')
      const own = ctx.records.materialAttempts.filter((a) => a.sessionId === attempt.sessionId && a.groupId === attempt.groupId && a.at >= task.at)
      for (const a of own) if (!ctx.events.some((e) => e.taskId === task.taskId && e.type === 'answered' && e.attemptId === a.id)) await store.append({ ...base(task), type: 'answered', at: stamp(), attemptId: a.id, ...(task.rung === 5 ? { materialIndex: input.materialIndex } : {}) })
      const result = readingTaskResult(own, group)
      if (task.rung === 5) {
        ctx.events = await store.read()
        const ready = (await synthesisReading(ctx, task)).every((r) => r.complete)
        return { ...result, passed: false, writingReady: ready, message: ready ? '两组题都已答完，可以开始综合写作。' : '请把两份材料的每一道题都答完，再开始综合写作。' }
      }
      await finish(task, { ...result, method: 'local' }, { attemptId: attempt.id })
      return { ...result, message: !result.enough ? '自动判分题不足 3 道，请换一份材料。' : result.passed ? '第 1 级已完成。' : '还没有达到 80%，可以重读后再答。' }
    }),
    check: async (input) => {
      fields(input, ['taskId', 'text'])
      const ctx = await context(), task = locate(ctx, input)
      await requireWriting(ctx, task)
      const req = requirements(ctx, task), text = draftText(input.text)
      const checks = await Promise.all((task.materials ?? [task.material]).map(async (material, materialIndex) => {
        if (isTaskListening(material)) {
          const cache = await taskListeningCache(completedListening(ctx, task), directory)
          const sourceText = typeof cache?.transcript?.text === 'string' ? cache.transcript.text : ''
          return { ...taskLocalChecks(text, task.template, req.chunks, sourceText), comparisonAvailable: Boolean(sourceText.trim()) }
        }
        const materialInput = taskMaterialInput(material), load = options.materialOptions?.loadMaterial ?? readMaterial
        const source = await load(materialInput, { content })
        const sourceText = materialInput.kind === 'literature' ? source.paragraphs.slice(materialInput.range.from - 1, materialInput.range.to).join('\n\n') : source.pages.map((p) => p.text).join('\n\n')
        const result = taskLocalChecks(text, task.template, req.chunks, sourceText)
        return task.rung === 5 ? { ...result, overlaps: result.overlaps.map((r) => ({ ...r, materialIndex })) } : result
      }))
      return { ...checks[0], overlaps: checks.flatMap((c) => c.overlaps) }
    },
    draft: (input) => store.serial(async () => {
      fields(input, ['taskId', 'text', 'source', 'seconds', 'asrText', 'model', 'edited'])
      const ctx = await context(), task = locate(ctx, input)
      await requireWriting(ctx, task)
      const text = draftText(input.text), drafts = ctx.events.filter((e) => e.taskId === task.taskId && e.type === 'draft')
      const source = input.source ?? 'written'
      if (source !== (task.rung === 2 ? task.form : 'written')) throw new LearnError('作答形式已改变，请重新打开任务。', 409)
      let metadata = { source }
      if (source === 'spoken') {
        if (!Number.isFinite(input.seconds) || input.seconds <= 0 || input.seconds > TASK_SPEAKING.maximum
          || typeof input.asrText !== 'string' || input.asrText.length > 60000 || !/[\p{L}\p{N}]/u.test(input.asrText)
          || typeof input.model !== 'string' || !input.model.trim() || input.model.length > 200
          || typeof input.edited !== 'boolean' || input.edited !== (text !== input.asrText) || !text.trim()) throw new LearnError('请先录音、完成本机转写并确认文字。')
        metadata = { source, seconds: input.seconds, asrText: input.asrText, model: input.model, edited: text !== input.asrText }
      } else if (['seconds', 'asrText', 'model', 'edited'].some((k) => input[k] !== undefined)) throw new LearnError('写的版本不接受录音转写字段。')
      const previous = activeEvents(ctx, task).findLast((e) => e.type === 'draft')
      if (previous?.text === text && Object.entries(metadata).every(([k, v]) => previous[k] === v)) return previous
      return store.append({ ...base(task), at: stamp(), type: 'draft', version: (drafts.at(-1)?.version ?? 0) + 1, text, ...metadata })
    }),
    mark: async (input, requestOptions = {}) => {
      fields(input, ['taskId'])
      const ctx = await context(), task = locate(ctx, input), req = requirements(ctx, task)
      await requireWriting(ctx, task)
      const draft = activeEvents(ctx, task).findLast((e) => e.type === 'draft')
      if (!draft) throw new LearnError('请先保存这一版稿子。')
      if (task.form === 'spoken' && draft.source !== 'spoken') throw new LearnError('请先录音并保存确认后的文字。')
      let reference
      if (task.rung === 2) {
        const complete = ctx.events.find((e) => e.ladderId === task.ladderId && e.rung === 1 && e.type === 'completed')
        if (isTaskListening(task.material)) {
          reference = listeningTaskReference(await taskListeningCache(completedListening(ctx, task), directory))
          if (!reference.length) throw new LearnError('这期盲听的大意题缓存暂时无法读取，请恢复本机题目缓存或按评分表自评。', 409)
        } else {
          const attempt = ctx.records.materialAttempts.find((a) => a.id === complete?.attemptId)
          if (!attempt) throw new LearnError('读懂任务的作答记录暂时无法读取。', 409)
          const group = await readingGroup(attempt.groupId)
          reference = group.questions.filter((q) => q.kind !== 'rewrite').map((q) => ({ question: q.question, answer: q.options[q.answer] }))
        }
      }
      if (task.rung === 5) reference = (await synthesisReading(ctx, task)).map((r, i) => ({ material: i === 0 ? '材料一' : '材料二',
        points: r.group.questions.filter((q) => q.kind !== 'rewrite').map((q) => ({ question: q.question, answer: q.options[q.answer] })) }))
      const payload = taskMarkPayload(task, req, draft.text, reference)
      // A second opinion uses the service saved in 设置; the request only says that it is a redo.
      const output = await correctTask(payload, { ...options.correctionOptions, ...requestOptions, directory, reasoningEffort: ctx.records.settings.reasoningEffort,
        redo: requestOptions.redo === true, service: requestOptions.redo === true ? generationServiceOf(ctx.records.settings) : undefined })
      return store.serial(async () => {
        const events = await store.read(), duplicate = events.find((e) => e.taskId === task.taskId && e.type === 'marked' && e.version === draft.version && e.cacheKey === output.cacheKey)
        if (task.rung === 2 && taskWithForm(task, events).form !== task.form) throw new LearnError('作答形式已改变，请按当前形式重新批改。', 409)
        if (task.rung === 5 && !activeEvents({ events }, task).includes(events.find((e) => e.type === 'draft' && e.taskId === task.taskId && e.version === draft.version))) throw new LearnError('材料已更换，请按新材料保存稿子后再批改。', 409)
        if (duplicate) {
          await finish(task, { method: 'ai', ...duplicate, passed: taskPassed(duplicate.score, duplicate.total) }, { markId: duplicate.markId, version: draft.version })
          return duplicate
        }
        const { result, ...metadata } = output
        const mark = await store.append({ ...base(task), type: 'marked', at: stamp(), markId: randomUUID(), version: draft.version, ...metadata,
          ...result, score: result.criteria.reduce((n, c) => n + c.points, 0), total: result.criteria.reduce((n, c) => n + c.maxPoints, 0) })
        await finish(task, { method: 'ai', ...mark, passed: taskPassed(mark.score, mark.total) }, { markId: mark.markId, version: draft.version })
        return mark
      })
    },
    self: (input) => store.serial(async () => {
      fields(input, ['taskId', 'version', 'points'])
      const ctx = await context(), task = locate(ctx, input)
      await requireWriting(ctx, task)
      if (!activeEvents(ctx, task).some((e) => e.type === 'draft' && e.version === input.version)) throw new LearnError('请先保存这一版稿子。')
      if (task.form === 'spoken' && !activeEvents(ctx, task).some((e) => e.type === 'draft' && e.version === input.version && e.source === 'spoken')) throw new LearnError('请先录音并保存确认后的文字。')
      const grid = taskCriteria(task.level, taskPurpose(task.rung))
      if (!Array.isArray(input.points) || input.points.length !== grid.length) throw new LearnError('请按评分表的档位逐项自评。')
      const criteria = grid.map((c, i) => ({ nameFr: c.nameFr, maxPoints: c.maxPoints, points: input.points[i], reasonZh: '学习者自评' }))
      if (taskScoreErrors(criteria.map((c) => ({ ...c, nameZh: '学习者自评' })), task.level, taskPurpose(task.rung)).length) throw new LearnError('请按评分表的档位逐项自评。')
      const mark = await store.append({ ...base(task), type: 'marked', at: stamp(), markId: randomUUID(), version: input.version, provider: 'self', model: null, reasoningEffort: null,
        criteria, score: input.points.reduce((a, b) => a + b, 0), total: grid.reduce((n, c) => n + c.maxPoints, 0), corrections: [], requirements: [], adviceZh: '自评结果已保存。' })
      await finish(task, { method: 'self', ...mark, passed: taskPassed(mark.score, mark.total) }, { markId: mark.markId, version: input.version })
      return mark
    }),
    choice: (input) => store.serial(async () => {
      fields(input, ['taskId', 'markId', 'index', 'accepted'])
      const ctx = await context(), task = locate(ctx, input), mark = ctx.events.find((e) => e.taskId === task.taskId && e.type === 'marked' && e.markId === input.markId)
      if (!mark || !Number.isInteger(input.index) || !mark.corrections[input.index] || typeof input.accepted !== 'boolean') throw new LearnError('修改选择无效。')
      return store.append({ ...base(task), type: 'correction-choice', at: stamp(), markId: mark.markId, index: input.index, accepted: input.accepted })
    }),
    exam: (input) => store.serial(async () => {
      fields(input, ['taskId', 'retry'])
      const ctx = await context(), task = locate(ctx, input)
      if (task.rung !== 4 || input.retry !== undefined && typeof input.retry !== 'boolean') throw new LearnError('考试任务参数无效。')
      const previous = ctx.events.findLast((e) => e.taskId === task.taskId && e.type === 'answered')
      let activityId = previous?.activityId
      if (!previous || input.retry && (await exams.result(activityId)).submitted) {
        activityId = `task-exam-${randomUUID()}`
        await exams.start({ activityId, sessionId: activityId, section: 'pe', timed: true, sourceRef: { kind: 'exam', id: task.material.id } })
        await store.append({ ...base(task), type: 'answered', at: stamp(), activityId })
      }
      return { activityId, href: `${taskMaterialLink(task.material)}?activity=${encodeURIComponent(activityId)}` }
    }),
  }
  return actions
}
