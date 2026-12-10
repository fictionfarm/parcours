#!/usr/bin/env node
import { mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { materialQuestions, prepareMaterial, MATERIAL_CANDIDATES, MATERIAL_PROMPT_VERSION } from '../../server/materialQuestions.mjs'
import { createLearnStore } from '../../server/learn.mjs'
import { validateCodexEffort } from '../../server/codexPreferences.mjs'
import { closeCodex } from '../../server/codex.mjs'

export function parseSampleArguments(args) {
  const result = { selections: [], dryRun: false, level: 'A1' }
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]
    if (argument === '--dry-run') { result.dryRun = true; continue }
    if (argument === '--help') { result.help = true; continue }
    const value = args[++index]
    if (!value) throw new Error(`${argument} 缺少值`)
    if (argument === '--literature') {
      const [id, from, to, extra] = value.split(':')
      if (extra) throw new Error('文学格式为 id:起始段:结束段')
      result.selections.push({ kind: 'literature', id, range: { from: Number(from), to: Number(to) } })
    } else if (argument === '--cahiers') result.selections.push({ kind: 'cahiers', id: value })
    else if (argument === '--selection') result.selectionFile = value
    else if (argument === '--settings-from') result.settingsFrom = value
    else if (argument === '--level') result.level = value
    else if (argument === '--output') result.output = value
    else throw new Error(`未知参数 ${argument}`)
  }
  if (!['A1', 'A2', 'B1', 'B2'].includes(result.level)) throw new Error('等级必须是 A1、A2、B1 或 B2')
  return result
}
export function estimateSample(materials) {
  // Conservative planning estimates, not provider billing tokens. 2 source-bearing requests,
  // 1 blind request, up to 18 drafted questions and 15 choices checked twice.
  return { materials: materials.length, requests: { codex: materials.length, deepseek: materials.length * 2, totalMaximum: materials.length * 3 },
    estimatedInputTokens: materials.reduce((sum, material) => sum + Math.ceil(material.text.length / 3) * 2 + 4500, 0),
    estimatedOutputTokens: materials.length * 6500, candidatesPerMaterial: MATERIAL_CANDIDATES }
}
const escape = (value) => String(value ?? '').replace(/\|/gu, '\\|').replace(/\r?\n/gu, '<br>')
export function reviewMarkdown(rows) {
  const columns = ['材料', '范围', '题型', '题干', '选项', '答案', '依据', '位置', '核对', '判分']
  return `# 阶段 8a 抽查\n\n${columns.join(' | ')}\n${columns.map(() => '---').join(' | ')}\n` + rows.map((row) => [
    row.material.label, JSON.stringify(row.material.range), row.kind, row.question, row.options?.join(' / ') ?? row.sentence,
    row.referenceAnswer ?? row.options?.[row.answer], row.evidence, JSON.stringify(row.position), JSON.stringify(row.checks), row.grading,
  ].map(escape).join(' | ')).join('\n') + '\n'
}
export async function runSample(config, dependencies = {}) {
  const selections = [...config.selections]
  if (config.selectionFile) {
    const fromFile = JSON.parse(await readFile(config.selectionFile, 'utf8'))
    if (!Array.isArray(fromFile)) throw new Error('选择文件必须是材料引用数组')
    selections.push(...fromFile)
  }
  if (!selections.length) throw new Error('请指定 --selection 文件或 --literature / --cahiers')
  const materials = []
  for (const input of selections) materials.push(await prepareMaterial(input, dependencies))
  const estimate = estimateSample(materials)
  if (config.dryRun) return estimate
  if (!config.settingsFrom) throw new Error('真请求需要 --settings-from 指向 App 学习目录，只读取已保存的推理强度')
  const settingsDirectory = await realpath(config.settingsFrom)
  const settings = await createLearnStore(settingsDirectory).settings()
  validateCodexEffort(settings.reasoningEffort || undefined)
  const root = await mkdtemp(join(tmpdir(), 'parcours-phase8a-sample-'))
  const directory = join(root, 'learn')
  const output = resolve(config.output ?? join(root, 'review'))
  const repo = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '../..'))
  const target = await realpath(output).catch(async (error) => {
    if (error.code !== 'ENOENT') throw error
    return join(await realpath(dirname(output)), basename(output))
  })
  const withinRepo = relative(repo, target)
  if (withinRepo === '' || withinRepo !== '..' && !withinRepo.startsWith(`..${sep}`) && !isAbsolute(withinRepo)) throw new Error('审核文件必须保存在仓库之外，防止私有引文进入仓库')
  await mkdir(output, { recursive: true, mode: 0o700 })
  await createLearnStore(directory).saveSettings(settings)
  const rows = [], candidates = [], summary = []
  const save = async () => {
    await writeFile(join(output, 'questions.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n', { mode: 0o600 })
    await writeFile(join(output, 'candidates.jsonl'), candidates.map((row) => JSON.stringify(row)).join('\n') + (candidates.length ? '\n' : ''), { mode: 0o600 })
    await writeFile(join(output, 'questions.md'), reviewMarkdown(rows), { mode: 0o600 })
    await writeFile(join(output, 'summary.json'), JSON.stringify({ estimate, promptVersion: MATERIAL_PROMPT_VERSION, level: config.level, reasoningEffort: settings.reasoningEffort || 'low', materials: summary,
      retainedByKind: Object.fromEntries(['literature', 'cahiers'].map((kind) => [kind, rows.filter((row) => row.material.kind === kind).length])) }, null, 2), { mode: 0o600 })
  }
  for (const [index, selection] of selections.entries()) {
    let audit = []
    const capture = (status, result) => {
      for (const candidate of result?.audit ?? audit) candidates.push({ sample: index + 1, material: materials[index].material,
        level: config.level, promptVersion: MATERIAL_PROMPT_VERSION, status, ...(result ? { groupId: result.groupId } : {}), ...candidate })
    }
    try {
      const result = await materialQuestions(selection, { ...dependencies, directory, level: config.level, onAudit: (value) => { audit = value } })
      capture(result.status, result)
      summary.push({ material: result.material, status: result.status, counts: result.counts })
      for (const question of result.questions ?? []) rows.push({ material: result.material, level: result.level, groupId: result.groupId, ...question })
    } catch (error) {
      // Never serialize provider diagnostics or a private source in error reports.
      capture('failed')
      summary.push({ kind: selection.kind, id: selection.id, status: 'failed' })
      await save()
      throw error
    }
    await save()
  }
  return { directory, output, retained: rows.length, retainedByKind: Object.fromEntries(['literature', 'cahiers'].map((kind) => [kind, rows.filter((row) => row.material.kind === kind).length])) }
}
export async function sampleMain(args, dependencies = {}) {
  try {
    const config = parseSampleArguments(args)
    if (config.help) return '用法 node scripts/phase8a/sample.mjs --selection /tmp/selection.json --level A1 --dry-run\n真请求另加 --settings-from <App learn 目录>，移除 --dry-run。可重复 --literature id:from:to 或 --cahiers id。输出默认在新的系统临时目录。'
    return await runSample(config, dependencies)
  } finally {
    // The shared Codex app-server child keeps Node alive unless the CLI closes it.
    // Run after all review files have been awaited, on both success and failure.
    await (dependencies.closeCodex ?? closeCodex)()
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await sampleMain(process.argv.slice(2)), null, 2))
  } catch { console.error('抽查未完成。检查参数、选择文件、材料来源及本机 AI 服务。已完成的审核文件保留在输出目录。'); process.exitCode = 1 }
}
