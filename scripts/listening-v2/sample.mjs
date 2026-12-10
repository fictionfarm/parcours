#!/usr/bin/env node
import { mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BLIND_SOURCES } from '../../server/blindListening.mjs'
import { fetchApprovedFeed } from '../../server/daily-listening.mjs'
import { listeningQuestions, validateQuestionsInput, LISTENING_PROMPT_VERSION } from '../../server/listeningQuestions.mjs'
import { listeningRetell, RETELL_VERSION } from '../../server/listeningRetell.mjs'
import { quoteRange } from '../../server/listeningEvidence.mjs'
import { programmeListeningLevel } from '../../server/listeningRules.mjs'
import { createLearnStore } from '../../server/learn.mjs'
import { validateCodexEffort } from '../../server/codexPreferences.mjs'
import { closeCodex } from '../../server/codex.mjs'

export function parseArguments(args) {
  const config = { selections: [], rss: 0, dryRun: false }
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (flag === '--dry-run') { config.dryRun = true; continue }
    if (flag === '--help') { config.help = true; continue }
    const value = args[++i]
    if (!value) throw new Error(`${flag} 缺少值`)
    if (flag === '--rfi') {
      const split = value.indexOf('=')
      if (split < 0) throw new Error('--rfi 格式为 sourceId=官方节目页')
      const sourceId = value.slice(0, split), pageUrl = value.slice(split + 1)
      config.selections.push({ sourceId, pageUrl, episodeId: pageUrl, title: BLIND_SOURCES.find((s) => s.id === sourceId)?.name ?? '' })
    } else if (flag === '--rss') config.rss = Number(value)
    else if (flag === '--selection') config.selectionFile = value
    else if (flag === '--retell') config.retellFile = value
    else if (flag === '--settings-from') config.settingsFrom = value
    else if (flag === '--output') config.output = value
    else throw new Error(`未知参数 ${flag}`)
  }
  if (!Number.isInteger(config.rss) || config.rss < 0 || config.rss > 30) throw new Error('RSS 每档期数应为 0–30')
  return config
}
export async function externalOutput(path) {
  const repo = await realpath(new URL('../..', import.meta.url))
  let parent = resolve(path)
  const missing = []
  for (;;) {
    try { parent = await realpath(parent); break }
    catch (error) { if (error.code !== 'ENOENT') throw error; missing.unshift(basename(parent)); parent = dirname(parent) }
  }
  const output = join(parent, ...missing)
  // A sibling output under the main checkout is still inside the repository.
  const root = repo.split(`${sep}.worktrees${sep}`)[0]
  for (const boundary of [repo, root]) {
    const inside = relative(boundary, output)
    if (!inside || inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) throw new Error('抽查输出必须在仓库之外')
  }
  return output
}
const jsonFile = (path, data) => writeFile(path, JSON.stringify(data, null, 2), { mode: 0o600 })
export async function runSample(config, dependencies = {}) {
  const selections = [...config.selections]
  if (config.selectionFile) {
    const selected = JSON.parse(await readFile(config.selectionFile, 'utf8'))
    if (!Array.isArray(selected)) throw new Error('选择文件必须是期数引用数组')
    selections.push(...selected)
  }
  selections.forEach(validateQuestionsInput)
  const maximum = selections.length + config.rss * BLIND_SOURCES.length
  if (!maximum) throw new Error('需要 --rfi、--selection 或 --rss')
  if (config.retellFile && (selections.length !== 1 || config.rss)) throw new Error('--retell 只用于一条明确的 --rfi 或 --selection，避免复述对错期数')
  const estimate = { programmes: BLIND_SOURCES.map((s) => ({ id: s.id, level: programmeListeningLevel(s.levelRange) })), maximumEpisodes: maximum,
    requests: { codexMaximum: maximum, deepseekBlindMaximum: maximum, deepseekRetellMaximum: config.retellFile ? 1 : 0 },
    promptVersion: LISTENING_PROMPT_VERSION, retellVersion: RETELL_VERSION,
    note: 'dry-run 不读取 RSS、节目页、复述正文或真实学习记录，不调用模型。真请求仅在新的临时档案保存；审核文件须留在仓库外。' }
  if (config.dryRun) return estimate
  if (!config.settingsFrom) throw new Error('真请求需要 --settings-from 指向 App 的 learn 目录，仅只读其推理设置')
  const settings = await createLearnStore(await realpath(config.settingsFrom)).settings()
  validateCodexEffort(settings.reasoningEffort || undefined)
  const root = await mkdtemp(join(tmpdir(), 'parcours-listening-v2-sample-')), directory = join(root, 'learn')
  const output = await externalOutput(config.output ?? join(root, 'review'))
  const retell = config.retellFile ? await readFile(config.retellFile, 'utf8') : undefined
  if (retell !== undefined && (!retell.trim() || retell.length > 6000)) throw new Error('复述文字需要 1–6000 字符')
  await mkdir(output, { recursive: true, mode: 0o700 })
  await createLearnStore(directory).saveSettings({ reasoningEffort: settings.reasoningEffort })
  const feeds = [], episodes = []
  for (const source of config.rss ? BLIND_SOURCES : []) {
    try {
      const feed = await (dependencies.fetchFeed ?? fetchApprovedFeed)(source)
      const seen = new Set()
      const latest = [...feed].sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)).flatMap((episode) => {
        try {
          const input = validateQuestionsInput({ sourceId: source.id, episodeId: episode.id, pageUrl: episode.pageUrl, title: episode.title })
          if (seen.has(input.pageUrl)) return []
          seen.add(input.pageUrl); return [input]
        } catch { return [] }
      }).slice(0, config.rss)
      selections.push(...latest)
      feeds.push({ programme: source.id, requested: config.rss, selected: latest.length, status: latest.length === config.rss ? 'ready' : 'short' })
    } catch { feeds.push({ programme: source.id, requested: config.rss, selected: 0, status: 'failed' }) }
  }
  const unique = [...new Map(selections.map((selection) => [selection.pageUrl, validateQuestionsInput(selection)])).values()]
  const save = async () => {
    await jsonFile(join(output, 'summary.json'), { estimate, feeds, episodes })
    await jsonFile(join(output, 'selection.json'), unique)
  }
  await save()
  for (const [index, selection] of unique.entries()) {
    const row = { sample: index + 1, programme: selection.sourceId, level: programmeListeningLevel(BLIND_SOURCES.find((s) => s.id === selection.sourceId).levelRange) }
    try {
      let blind, draft
      const result = await listeningQuestions(selection, { ...dependencies, directory, onBlindReview: (record) => { blind = record }, onDraftReview: (raw) => { draft = raw } })
        .catch(async (error) => { if (blind) await jsonFile(join(output, `blind-${index + 1}.json`), blind); if (draft) await jsonFile(join(output, `draft-${index + 1}.json`), draft); throw error })
      if (draft) await jsonFile(join(output, `draft-${index + 1}.json`), draft)
      if (blind) await jsonFile(join(output, `blind-${index + 1}.json`), blind)
      const checks = { questions: result.questions.map((q) => ({ kind: q.kind, matched: Boolean(quoteRange(result.transcript.text, q.evidence)) })),
        points: result.points.map((p) => ({ id: p.id, matched: p.evidence.every((quote) => Boolean(quoteRange(result.transcript.text, quote))) })) }
      // Questions and quotations are private review output, never printed or copied into the repo report.
      await jsonFile(join(output, `sample-${index + 1}.json`), { selection, ...result, checks })
      row.status = 'ready'; row.counts = Object.fromEntries(['gist', 'discrimination', 'gap', 'sentence'].map((kind) => [kind, result.questions.filter((q) => q.kind === kind).length])); row.points = result.points.length; row.stages = result.stages
      if (retell !== undefined) {
        try {
          const feedback = await listeningRetell({ cacheKey: result.cacheKey, text: retell }, { ...dependencies, directory })
          await jsonFile(join(output, `retell-${index + 1}.json`), feedback)
          row.feedback = 'ready'; row.feedbackCounts = feedback.points; row.quoteWarnings = feedback.warnings.length
        } catch { row.feedback = 'failed' }
      }
    } catch (error) { row.status = /这次没出成/u.test(error.message) ? 'insufficient' : 'failed'; row.error = String(error.message).slice(0, 300); if (error.stages) row.stages = error.stages }
    episodes.push(row); await save()
  }
  return { directory, output, attempted: episodes.length, ready: episodes.filter((r) => r.status === 'ready').length,
    insufficient: episodes.filter((r) => r.status === 'insufficient').length, failed: episodes.filter((r) => r.status === 'failed' || r.feedback === 'failed').length,
    feedFailures: feeds.filter((f) => f.status !== 'ready').length }
}
export async function sampleMain(args, dependencies = {}) {
  try {
    const config = parseArguments(args)
    if (config.help) return '用法：--rss 2 --dry-run；或 --rfi sourceId=https://官方节目页（可重复）。真请求加 --settings-from App的learn目录 --output 仓库外目录。单期可加 --retell /tmp/复述.txt。--selection 读取上次输出的期数引用。'
    return await runSample(config, dependencies)
  } finally { await (dependencies.closeCodex ?? closeCodex)() }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await sampleMain(process.argv.slice(2)); console.log(JSON.stringify(result, null, 2))
    if (result.failed || result.insufficient || result.feedFailures) process.exitCode = 1
  } catch { console.error('抽查未完成，请检查参数、仓库外路径、推理设置和本机 AI 服务；已完成结果保留在输出目录。'); process.exitCode = 1 }
}
