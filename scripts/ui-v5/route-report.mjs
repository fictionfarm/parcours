import { readFile, writeFile } from 'node:fs/promises'
const [source, destination] = process.argv.slice(2)
if (!source || !destination) throw new Error('需要 Playwright JSON 报告与输出 Markdown 路径。')
const report = JSON.parse(await readFile(source, 'utf8'))
const rows = []
function visit(suite, parents = []) {
  const titles = [...parents, suite.title]
  for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) {
    rows.push(`| ${titles.filter(Boolean).join(' / ').replaceAll('|', '\\|')} | ${spec.title.replaceAll('|', '\\|')} | ${test.results?.at(-1)?.status ?? '未运行'} |`)
  }
  for (const child of suite.suites ?? []) visit(child, titles)
}
for (const suite of report.suites ?? []) visit(suite)
await writeFile(destination, `# v5 第 3 批逐路由检查结果\n\n实际结果由 Playwright JSON 报告生成；未执行的项目不记为通过。\n\n| 窗口与左栏 | 路由或操作 | 结果 |\n| --- | --- | --- |\n${rows.join('\n')}\n`)
