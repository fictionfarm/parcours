#!/usr/bin/env node
import { mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BLIND_SOURCES } from '../../server/blindListening.mjs'
import { fetchApprovedFeed } from '../../server/daily-listening.mjs'
import { materialQuestions, validateMaterialInput, MATERIAL_PROMPT_VERSION } from '../../server/materialQuestions.mjs'
import { materialPrompts, MATERIAL_PROMPTS_VERSION } from '../../server/materialPrompts.mjs'
import { createLearnStore } from '../../server/learn.mjs'
import { validateCodexEffort } from '../../server/codexPreferences.mjs'
import { closeCodex } from '../../server/codex.mjs'

export function parseArguments(args) {
  const config = { mode: 'questions', selections: [], level: 'A1', rss: 0, dryRun: false }
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (flag === '--dry-run') { config.dryRun = true; continue }
    if (flag === '--help') { config.help = true; continue }
    const value = args[++i]
    if (!value) throw new Error(`${flag} 缺少值`)
    if (flag === '--rfi') config.selections.push({ kind: 'rfi', pageUrl: value })
    else if (flag === '--literature') {
      const [id, from, to, extra] = value.split(':')
      if (extra) throw new Error('文学格式为 id:from:to')
      config.selections.push({ kind: 'literature', id, range: { from: Number(from), to: Number(to) } })
    } else if (flag === '--cahiers') config.selections.push({ kind: 'cahiers', id: value })
    else if (flag === '--rss') config.rss = Number(value)
    else if (flag === '--selection') config.selectionFile = value
    else if (flag === '--mode') config.mode = value
    else if (flag === '--level') config.level = value
    else if (flag === '--settings-from') config.settingsFrom = value
    else if (flag === '--output') config.output = value
    else throw new Error(`未知参数 ${flag}`)
  }
  if (!['questions', 'prompts'].includes(config.mode) || !['A1', 'A2', 'B1', 'B2'].includes(config.level)
    || !Number.isInteger(config.rss) || config.rss < 0 || config.rss > 30) throw new Error('mode、level 或 rss 无效（RSS 每档最多 30 期）')
  return config
}
const escape = (value) => String(value ?? '').replace(/\|/gu, '\\|').replace(/\r?\n/gu, '<br>')
export function reviewMarkdown(rows, mode) {
  const headings = mode === 'prompts' ? ['材料', '范围', '等级', '题型', '题目', '中文说明', '角度', '依据', '位置', '核对']
    : ['材料', '范围', '等级', '题型', '题目', '选项／改写句', '答案', '依据', '位置', '核对']
  return `# 阶段 8b ${mode === 'prompts' ? '写作和口语题' : '原文练习题'}抽查\n\n${headings.join(' | ')}\n${headings.map(() => '---').join(' | ')}\n`
    + rows.map((row) => [row.material.label, JSON.stringify(row.material.range), row.level, row.kind,
      mode === 'prompts' ? row.questionFr : row.question,
      mode === 'prompts' ? row.explanationZh : row.options?.join(' / ') ?? row.sentence,
      mode === 'prompts' ? row.anglesZh.join(' / ') : row.referenceAnswer ?? row.options?.[row.answer],
      Array.isArray(row.evidence) ? row.evidence.join('\n') : row.evidence, JSON.stringify(row.positions ?? row.position), JSON.stringify(row.checks),
    ].map(escape).join(' | ')).join('\n') + '\n'
}
function programme(input) {
  return input.kind === 'rfi' ? BLIND_SOURCES.find((source) => input.pageUrl.startsWith(source.publisherUrl))?.id ?? 'rfi-other' : undefined
}
async function externalOutput(path) {
  const repo = await realpath(new URL('../..', import.meta.url))
  let parent = resolve(path)
  const missing = []
  for (;;) {
    try { parent = await realpath(parent); break }
    catch (error) { if (error.code !== 'ENOENT') throw error; missing.unshift(basename(parent)); parent = dirname(parent) }
  }
  const output = join(parent, ...missing)
  const inside = relative(repo, output)
  if (!inside || inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) throw new Error('审核输出必须在仓库之外')
  return output
}
export function summarizeProgramme(materials) {
  return Object.fromEntries([...BLIND_SOURCES.map((source) => source.id), 'rfi-other'].map((id) => {
    const rows = materials.filter((row) => row.programme === id)
    const ready = rows.filter((row) => row.status === 'ready').length
    const insufficient = rows.filter((row) => row.status === 'insufficient').length
    const failed = rows.filter((row) => row.status === 'failed').length
    return [id, { attempted: rows.length, ready, insufficient, failed, insufficientRate: ready + insufficient ? insufficient / (ready + insufficient) : null }]
  }))
}
export async function runSample(config, dependencies = {}) {
  const selections = [...config.selections]
  if (config.selectionFile) {
    const inputs = JSON.parse(await readFile(config.selectionFile, 'utf8'))
    if (!Array.isArray(inputs)) throw new Error('选择文件必须是材料引用数组')
    selections.push(...inputs)
  }
  selections.forEach(validateMaterialInput)
  const maximum = selections.length + config.rss * BLIND_SOURCES.length
  if (!maximum) throw new Error('需要材料引用或 --rss N')
  const estimate = { mode: config.mode, level: config.level, explicitMaterials: selections.length,
    rss: { programmes: config.rss ? BLIND_SOURCES.length : 0, latestPerProgramme: config.rss }, maximumMaterials: maximum,
    requests: { codexMaximum: maximum, deepseekMaximum: config.mode === 'questions' ? maximum * 2 : 0 },
    note: 'dry-run 只校验引用和估算请求，不读 RSS、节目页或材料正文，不调用模型。实际 RSS 可用期数、题目留存量须真请求确认。' }
  if (config.dryRun) return estimate
  // Validate settings/output before any source or model call. All writes use a new temp profile.
  if (!config.settingsFrom) throw new Error('真请求需要 --settings-from 指向 App 学习目录')
  const settings = await createLearnStore(await realpath(config.settingsFrom)).settings()
  validateCodexEffort(settings.reasoningEffort || undefined)
  const root = await mkdtemp(join(tmpdir(), 'parcours-phase8b-sample-'))
  const directory = join(root, 'learn')
  const output = await externalOutput(config.output ?? join(root, 'review'))
  await mkdir(output, { recursive: true, mode: 0o700 })
  await createLearnStore(directory).saveSettings(settings)
  const rows = [], candidates = [], materials = [], feeds = []
  const version = config.mode === 'questions' ? MATERIAL_PROMPT_VERSION : MATERIAL_PROMPTS_VERSION
  const totals = () => Object.fromEntries(['literature', 'cahiers', 'rfi'].map((kind) => [kind, {
    retained: rows.filter((row) => row.material.kind === kind).length,
    completePairs: materials.filter((row) => row.kind === kind && row.writing === 1 && row.speaking === 1).length,
  }]))
  const save = async () => {
    await writeFile(join(output, `${config.mode}.jsonl`), rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : ''), { mode: 0o600 })
    await writeFile(join(output, `${config.mode}.md`), reviewMarkdown(rows, config.mode), { mode: 0o600 })
    await writeFile(join(output, 'candidates.jsonl'), candidates.map((row) => JSON.stringify(row)).join('\n') + (candidates.length ? '\n' : ''), { mode: 0o600 })
    await writeFile(join(output, 'summary.json'), JSON.stringify({ estimate, promptVersion: version, reasoningEffort: settings.reasoningEffort || 'low', feeds,
      materials, byKind: totals(), byProgramme: summarizeProgramme(materials) }, null, 2), { mode: 0o600 })
    await writeFile(join(output, 'selection.json'), JSON.stringify(selections, null, 2), { mode: 0o600 })
  }
  if (config.rss) for (const source of BLIND_SOURCES) {
    try {
      const episodes = await (dependencies.fetchFeed ?? fetchApprovedFeed)(source)
      const seen = new Set()
      const latest = [...episodes].sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)).flatMap((episode) => {
        try {
          const checked = validateMaterialInput({ kind: 'rfi', pageUrl: episode.pageUrl })
          if (seen.has(checked.pageUrl)) return []
          seen.add(checked.pageUrl)
          return [{ kind: 'rfi', pageUrl: checked.pageUrl }]
        } catch { return [] }
      }).slice(0, config.rss)
      selections.push(...latest)
      feeds.push({ programme: source.id, selected: latest.length, requested: config.rss, status: 'ready' })
    } catch { feeds.push({ programme: source.id, selected: 0, requested: config.rss, status: 'failed' }) }
  }
  // A repeated URL (including tracking fragments) must not inflate the audit sample.
  const unique = new Map()
  for (const selection of selections) {
    const checked = validateMaterialInput(selection)
    const key = JSON.stringify([checked.kind, checked.id, checked.range])
    if (!unique.has(key)) unique.set(key, selection)
  }
  selections.splice(0, selections.length, ...unique.values())
  await save()
  for (const [index, input] of selections.entries()) {
    let audit = []
    const base = { sample: index + 1, kind: input.kind, input, programme: programme(input), level: config.level }
    try {
      const result = await (config.mode === 'questions' ? materialQuestions : materialPrompts)(input,
        { ...dependencies, directory, level: config.level, onAudit: (value) => { audit = value } })
      for (const item of result.questions ?? result.prompts ?? []) rows.push({ sample: index + 1, material: result.material, level: result.level, groupId: result.groupId, ...item })
      materials.push({ ...base, material: result.material, status: result.status, counts: result.counts,
        writing: result.prompts?.filter((item) => item.kind === 'writing').length, speaking: result.prompts?.filter((item) => item.kind === 'speaking').length })
      candidates.push(...audit.map((row) => ({ ...base, material: result.material, status: result.status, ...row })))
    } catch {
      materials.push({ ...base, status: 'failed' })
      candidates.push(...audit.map((row) => ({ ...base, status: 'failed', ...row })))
    }
    await save()
  }
  return { directory, output, byKind: totals(), byProgramme: summarizeProgramme(materials), failed: materials.filter((row) => row.status === 'failed').length,
    feedFailures: feeds.filter((row) => row.status === 'failed').length }
}
export async function sampleMain(args, dependencies = {}) {
  try {
    const config = parseArguments(args)
    if (config.help) return '用法：node scripts/phase8b/sample.mjs --mode questions|prompts --rss 2 --level A1 --dry-run\n可重复 --rfi 官方节目页、--literature id:from:to、--cahiers id，或 --selection /tmp/selection.json。真请求移除 --dry-run，加 --settings-from App学习目录 --output 仓库外目录。'
    return await runSample(config, dependencies)
  } finally { await (dependencies.closeCodex ?? closeCodex)() }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await sampleMain(process.argv.slice(2))
    console.log(JSON.stringify(result, null, 2))
    if (result.failed || result.feedFailures) process.exitCode = 1
  } catch { console.error('抽查未完成，请检查参数、材料来源和本机 AI 服务。已完成的审核文件保留在仓库外输出目录。'); process.exitCode = 1 }
}
