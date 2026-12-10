// Summarize dry-run manifests only. Never copy source text into the review report.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
const levels = ['A1.1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']
async function manifests(content) {
  const root = join(resolve(content), 'exams')
  return Promise.all((await readdir(root)).sort().map(async (id) => JSON.parse(await readFile(join(root, id, 'manifest.json'), 'utf8'))))
}
const count = (rows, predicate) => rows.filter(predicate).length
const stat = (rows, section) => {
  const sections = rows.map((m) => m.sections[section])
  return { sets: count(sections, (s) => s.autoPoints > 0), exercises: sections.flatMap((s) => s.exercises).filter((e) => e.items.some((i) => i.auto)).length,
    points: sections.reduce((n, s) => n + s.autoPoints, 0), items: sections.reduce((n, s) => n + s.autoCount, 0) }
}
const pair = (m) => m.sections.co.practice && m.sections.ce.practice
const threshold = (m) => pair(m) && m.sections.co.audio.length > 0 && m.sections.co.autoPoints > 15 && m.sections.ce.autoPoints > 15
function completeIds(summary) {
  let prefix; const ids = []
  for (const line of summary.split('\n')) {
    if (line.startsWith('== ')) prefix = line.split('（')[0].slice(3)
    const match = /^\s+完整:\s*\d+\s+(.+)$/u.exec(line)
    if (match && ['delf-a1', 'delf-a2', 'delf-b1', 'delf-b2', 'dalf-c1'].includes(prefix)) ids.push(...match[1].split(', ').map((id) => `${prefix}-${id}`))
  }
  return ids
}
export async function reviewReport({ before, after, inventory, report }) {
  const [previous, current, summary] = await Promise.all([manifests(before), manifests(after), inventory ? readFile(inventory, 'utf8') : ''])
  const original = new Map(previous.map((m) => [m.id, m]))
  const changed = current.flatMap((m) => m.files.filter((f) => original.get(m.id)?.files.find((old) => old.name === f.name)?.sha256 !== f.sha256).map((f) => `${m.id}/${f.name}`))
  const lines = ['# 阶段 6a 审核第 1 轮干跑对比', '', '仅统计临时干跑 manifest；未渲染真实页、未复制真实音频、未调用模型。统计按目录（可能含重复转载）；这里的可练表示入口可用，不能证明逐题答案覆盖或实际 App 验收。', '',
    '| 等级 | 目录 | 听力可练 / 阅读可练 / 两项可练且有音频 | 听力自动：套 / 练习 / 题 / 分（前 → 后） | 阅读自动：套 / 练习 / 题 / 分（前 → 后） |', '| --- | ---: | --- | --- | --- |']
  const format = (s) => `${s.sets} / ${s.exercises} / ${s.items} / ${s.points}`
  for (const level of levels) {
    const rows = current.filter((m) => m.level === level), old = previous.filter((m) => m.level === level)
    lines.push(`| ${level} | ${rows.length} | ${count(rows, (m) => m.sections.co.practice)} / ${count(rows, (m) => m.sections.ce.practice)} / ${count(rows, (m) => pair(m) && m.sections.co.audio.length > 0)} | ${format(stat(old, 'co'))} → ${format(stat(rows, 'co'))} | ${format(stat(old, 'ce'))} → ${format(stat(rows, 'ce'))} |`)
  }
  lines.push('', `源文件哈希对比：${changed.length ? `发现 ${changed.length} 个变化，需复核` : `本次 ${current.reduce((n, m) => n + m.files.length, 0)} 个文件的 SHA-256 与修改前一致`}。`, '', '## 验收门槛', '')
  for (const level of ['A1', 'B1']) {
    const qualified = current.filter((m) => m.level === level && threshold(m))
    const distinct = new Set(qualified.map((m) => JSON.stringify(['co', 'ce'].map((code) => m.sections[code].exercises.map((e) => [e.number, e.items.map((i) => [i.number, i.reference.split('\n')[0]])]))))).size
    lines.push(`- ${level} 两项自动分均大于 15 且有听力音频：${qualified.length} 个目录，按逐题参考首行一致保守去重为 ${distinct} 套（目标至少 2）。${qualified.map((m) => `${m.id}：${m.sections.co.autoPoints}/${m.sections.ce.autoPoints}`).join('；')}`)
  }
  if (summary) {
    const ids = completeIds(summary)
    lines.push('', '## 阶段 0 标为完整的目录复核', '', '| 等级 | 原完整套数 | 两项可练且有音频 | 两项题号及逐题分值均核对通过 |', '| --- | ---: | ---: | ---: |')
    for (const level of levels.filter((l) => !['A1.1', 'C2'].includes(l))) {
      const rows = current.filter((m) => ids.includes(m.id) && m.level === level)
      const structured = (m) => pair(m) && ['co', 'ce'].every((code) => m.sections[code].scoreVerified && m.sections[code].exercises.every((e) => e.items.every((i) => i.reference) && !e.reasons?.some((r) => /题号|扫描|文字层/u.test(r))))
      lines.push(`| ${level} | ${rows.length} | ${count(rows, (m) => pair(m) && m.sections.co.audio.length > 0)} | ${count(rows, structured)} |`)
    }
    lines.push('', '逐题核对通过列是保守的结构检查，仍需人工对照官方页；不能以有练习入口代替每道官方答案已经覆盖。', '', '未提供两项练习入口的原完整目录：', ...current.filter((m) => ids.includes(m.id) && !pair(m)).map((m) => `- ${m.id}：听力 ${m.sections.co.practice ? '有' : '无'}，阅读 ${m.sections.ce.practice ? '有' : '无'}。`))
  }
  lines.push('', '## 仍不能自动判的原因（按练习计，可重复）', '')
  for (const level of levels.filter((l) => l !== 'C2')) {
    const counts = new Map()
    for (const m of current.filter((m) => m.level === level)) for (const code of ['co', 'ce']) {
      const s = m.sections[code]
      if (!s.exercises.length) counts.set('未提取出答案练习', (counts.get('未提取出答案练习') ?? 0) + 1)
      for (const e of s.exercises) {
        for (const reason of e.reasons ?? []) counts.set(reason, (counts.get(reason) ?? 0) + 1)
        if (e.items.some((i) => !i.auto && (i.type === 'open' || i.requiresJustification))) counts.set('含文字、打钩表或理由题，按官方参考自评', (counts.get('含文字、打钩表或理由题，按官方参考自评') ?? 0) + 1)
      }
    }
    lines.push(`- ${level}：${[...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([r, n]) => `${r} ${n}`).join('；')}。`)
  }
  lines.push('', '## 逐套结构状态', '', '| 样题 | 分项 | 自动练习数 / 题 / 分 | 未核对原因 |', '| --- | --- | --- | --- |')
  for (const m of current) for (const code of ['co', 'ce']) {
    const s = m.sections[code]
    lines.push(`| ${m.id} | ${code} | ${s.exercises.filter((e) => e.items.some((i) => i.auto)).length} / ${s.autoCount} / ${s.autoPoints} | ${s.reasons.join('；')} |`)
  }
  await mkdir(dirname(resolve(report)), { recursive: true }); await writeFile(report, lines.join('\n') + '\n')
  return { report: resolve(report), changedSources: changed }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: Object.fromEntries(['before', 'after', 'inventory', 'report'].map((name) => [name, { type: 'string' }])) })
  if (!values.before || !values.after || !values.report) throw new Error('需要 --before 旧内容库 --after 新内容库 --report 临时报告.md；可选 --inventory 阶段0的summary.txt')
  console.log(await reviewReport(values))
}
