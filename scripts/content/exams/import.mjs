import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, writeFile, realpath } from 'node:fs/promises'
import { resolve, join, dirname, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { digest, listFiles, noSymlinks, safePath, writeJson } from '../textbooks/files.mjs'
import { readPdf } from './pdf.mjs'
import { pageText, productionTextSections, rubricSections, borrowRubrics, manifestFingerprint } from './production-text.mjs'
import { DURATIONS } from '../../../server/exams/mock-rules.mjs'
import { SECTIONS, classifyFile, examIdentity, locateSections, normalize, sectionHeading, validateSection, candidateQuestions } from './parse.mjs'

const pageRefs = (pages) => [...new Map(pages.map(({ file, number, image }) => [`${file}:${number}`, { file, number, image }])).values()]
async function canonical(path) {
  await noSymlinks(path, { missing: true })
  try { return await realpath(path) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return join(await canonical(dirname(path)), path.slice(dirname(path).length + 1))
  }
}
async function separate(source, target) {
  const from = await canonical(source), to = await canonical(target)
  if (from === to || to.startsWith(from + sep) || from.startsWith(to + sep)) throw new Error('输入与输出目录不能相互包含')
}
function duration(pages, section, covers = []) {
  for (const page of pages) {
    for (const line of page.text.split('\n')) {
      // Explicit official duration only, not a value guessed from the level.
      const m = /(?:dur[eé]e\s*:?\s*(?:environ\s*)?)(?:(\d+)\s*h(?:eures?)?\s*)?(?:(\d+)\s*(?:min|minutes))?/iu.exec(line)
      if (m && (m[1] || m[2])) return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)
    }
  }
  // Cover tables explicitly associate a duration with each section; stop at
  // the next heading and exclude document length / preparation / total time.
  for (const page of covers) {
    const chunks = page.text.split(/\n/u); let selected = false
    for (const line of chunks) {
      const heading = sectionHeading(line)
      if (heading) selected = heading === section
      if (!selected || /maximale|preparation|totale/iu.test(normalize(line))) continue
      const match = /\b(?:(\d+)\s*heures?\s*)?(\d+)\s*minutes?\b/iu.exec(line)
      if (match && !/\d+\s*[aà-]\s*\d+\s*minutes?/iu.test(line)) return Number(match[1] ?? 0) * 60 + Number(match[2])
    }
  }
  return null
}
// A parsed duration is kept only within half to double the official one for the level:
// the real dry run read « 1 » minute from some covers (claude 10-30), while B1 papers
// consistently state 45 minutes for reading against the table's 35.
function plausibleDuration(minutes, level, section, warnings) {
  const table = DURATIONS[level]
  if (minutes === null || !table) return minutes
  const official = table[section === 'po' ? 4 : SECTIONS.indexOf(section)]
  if (minutes >= official / 2 && minutes <= official * 2) return minutes
  warnings.push(`${section}：读出的时长 ${minutes} 分钟和 ${level} 官方 ${official} 分钟相差太大，未采用`)
  return null
}
export async function importExam({ from, to, id, dryRun = false, pdfReader = readPdf }) {
  const root = await safePath(from, id), target = join(to, 'exams', id), identity = examIdentity(id)
  if (!identity) throw new Error('不支持的样题目录')
  await noSymlinks(target, { missing: true })
  // Existing manifests are never silently replaced, nor are their old media left active.
  await mkdir(target, { recursive: false }).catch((e) => { if (e.code === 'EEXIST') throw new Error(`输出已存在：${target}；请用新的内容库目录`); throw e })
  const files = [], warnings = [], documents = [], audio = []
  for (const name of await listFiles(root)) {
    const input = await safePath(root, name), bytes = await readFile(input), hash = digest(bytes)
    const descriptor = { name, sha256: hash, bytes: bytes.length, role: classifyFile(name), pages: [] }
    if (/\.pdf$/iu.test(name)) {
      try {
        let pages = await pdfReader(input)
        descriptor.role = classifyFile(name, pages[0]?.text ?? '')
        let role = descriptor.role
        pages = pages.map((p) => {
          const explicit = classifyFile('page.pdf', p.text)
          if (explicit !== 'unknown') role = explicit
          return { ...p, role, file: name, image: null }
        })
        const known = pages.some((p) => p.role !== 'unknown')
        if (descriptor.role === 'unknown' && known) descriptor.role = 'bound'
        // Render all physical pages once; section text may be sliced on a shared page.
        if (!dryRun && known) await pdfReader(input, { render: (n) => join(target, 'pages', `${hash.slice(0, 20)}-${n}.png`) })
        pages = pages.map((p) => ({ ...p, image: dryRun || !known ? null : `pages/${hash.slice(0, 20)}-${p.number}.png` }))
        descriptor.pages = pages.map(({ number, hasText, image, role }) => ({ number, hasText, image, role }))
        if (!documents.some((d) => d.sha256 === hash)) documents.push({ ...descriptor, pages })
      } catch (error) { descriptor.error = error.message; warnings.push(`${name}：PDF 读取或渲染失败`) }
    } else if (descriptor.role === 'audio') {
      const path = `media/${hash.slice(0, 24)}.mp3`
      if (!dryRun) { await mkdir(join(target, 'media'), { recursive: true }); await copyFile(input, join(target, path), constants.COPYFILE_FICLONE) }
      const n = normalize(name), exercise = /(?:exercice|exo)[-_ ]?(\d+)(?:[-_ ]?([ab]))?/u.exec(n)
      audio.push({ id: `audio-${hash.slice(0, 20)}`, file: name, path: dryRun ? null : path, integral: /integral|complet/u.test(n), exercise: exercise ? `${exercise[1]}${exercise[2] ?? ''}` : null })
    }
    if (descriptor.role === 'unknown') warnings.push(`${name}：无法归类，未猜测用途`)
    if (descriptor.role === 'superseded-audio') warnings.push(`${name}：跳过旧格式，仅使用 MP3`)
    files.push(descriptor)
  }
  const byRole = (roles) => documents.map((d) => ({ ...d, pages: d.pages.filter((p) => roles.includes(p.role)) })).filter((d) => d.pages.length)
  const candidates = Object.fromEntries(SECTIONS.map((s) => [s, []])), answers = Object.fromEntries(SECTIONS.map((s) => [s, []]))
  for (const document of byRole(['candidate'])) { const sections = locateSections(document.pages); for (const s of SECTIONS) candidates[s].push(...sections[s]) }
  for (const document of byRole(['answer'])) { const sections = locateSections(document.pages); for (const s of SECTIONS) answers[s].push(...sections[s]) }
  const transcripts = byRole(['transcript']).flatMap((d) => d.pages)
  transcripts.push(...byRole(['answer']).flatMap((d) => d.pages.filter((p) => /transcription des/u.test(normalize(p.text)))))
  for (const document of byRole(['supervisor'])) {
    if (document.pages.some((p) => /transcription/iu.test(normalize(p.text)))) transcripts.push(...document.pages)
  }
  const promptPages = { pe: [], po: [] }
  for (const document of byRole(['candidate'])) { const located = productionTextSections(document.pages); for (const code of ['pe', 'po']) promptPages[code].push(...located[code]) }
  const rubrics = rubricSections(byRole(['rubric', 'examiner', 'answer']))
  const sections = Object.fromEntries(SECTIONS.map((s) => {
    // Unlocated scanned candidates remain usable as original pages. Only their
    // question-number check is skipped; answer totals must still verify.
    const scannedCandidates = byRole(['candidate']).flatMap((d) => d.pages).filter((p) => !p.hasText && !/examinat|individ|candidat-ind/iu.test(p.file))
    const practicePages = candidates[s].length ? candidates[s] : ['co', 'ce'].includes(s) && answers[s].length ? scannedCandidates : []
    const result = validateSection({ exam: id, section: s, answerPages: answers[s], candidatePages: practicePages })
    if (['pe', 'po'].includes(s) || identity.level === 'C2') {
      result.autoEligible = false; result.autoCount = 0; result.autoPoints = 0
      result.exercises.forEach((e) => e.items.forEach((i) => { i.auto = false }))
      // Keep the verified 6b-1 exercise IDs/weights alongside private production text.
      // Only retain explicit candidate metadata when the complete section sums to 25.
      if (['pe', 'po'].includes(s)) {
        const metadata = candidateQuestions(candidates[s], s)
        if (metadata.length && new Set(metadata.map((e) => e.number)).size === metadata.length && metadata.every((e) => e.total > 0 && Number.isInteger(e.total * 2)) && metadata.reduce((n, e) => n + e.total, 0) === 25) {
          result.exercises = metadata.map(({ number, total, page }) => ({ number, total, page, items: [], autoEligible: false, scoreVerified: false }))
        }
      }
    }
    const scopedRubrics = ['pe', 'po'].includes(s) ? rubrics[s] : []
    return [s, { ...result, code: s, pages: pageRefs(practicePages), pagesLocated: candidates[s].length > 0, answerPages: pageRefs(answers[s]), transcriptPages: s === 'co' ? pageRefs(transcripts) : [], rubricPages: pageRefs(scopedRubrics),
      ...(['pe', 'po'].includes(s) ? { promptText: pageText(promptPages[s]), rubricText: pageText(scopedRubrics), rubricSource: scopedRubrics.length ? id : null } : {}),
      durationMinutes: plausibleDuration(duration(candidates[s], s, byRole(['candidate']).flatMap((d) => d.pages.filter((p) => p.number === 1))), identity.level, s, warnings), audio: s === 'co' ? audio : [],
      practice: practicePages.length > 0 && identity.level !== 'C2' && (['co', 'ce'].includes(s) || !/(?:^|-)(?:grilles?|epreuve-individuelle)(?:-|$)/u.test(id)),
      note: identity.level === 'C2' ? 'C2 为听说、读写综合试卷，本轮仅翻看，不拆成 25 分判分。' : null }]
  }))
  const manifest = { schemaVersion: 1, id, ...identity, title: examTitle(id, identity.audience), category: /(?:^|-)(?:grilles?|epreuve-individuelle)(?:-|$)/u.test(id) ? 'materials' : 'paper', sourceRef: { kind: 'exam', id, label: id }, dryRun, files, sections,
    candidatePages: pageRefs(byRole(['candidate']).flatMap((d) => d.pages)), referencePages: pageRefs(byRole(['answer', 'rubric', 'examiner', 'supervisor', 'transcript']).flatMap((d) => d.pages)), warnings,
    fingerprint: digest(JSON.stringify({ files: files.map((f) => [f.name, f.sha256]), sections })) }
  manifest.fingerprint = manifestFingerprint(manifest)
  await writeJson(join(target, 'manifest.json'), manifest)
  return manifest
}


export function examTitle(id, audience) {
  const number = /-sujet-([^-]+)/u.exec(id)?.[1]
  const label = { tp: '成人', junior: '青少年', prim: '少儿', pro: '职业' }[audience] ?? '成人'
  if (/-grilles?(?:-|$)/u.test(id)) return `评分表 · ${label}`
  if (/-epreuve-individuelle-/u.test(id)) return `口试材料 · ${label}`
  return `${number && /^\d+$/u.test(number) ? `样题 ${number}` : '示例样题'} · ${label}`
}

export function importReport(manifests, skipped, failures, dryRun) {
  const lines = ['# 考试样题导入报告', '', dryRun ? '只读干跑：仅提取文字层、核对并输出临时 manifest；没有渲染、复制音频或修改源文件。干跑内容库不能用于 App。' : '已导入原页图片和 MP3；未识别扫描页、未调用模型。', '', '| 等级 | 目录数 | 听力可自动判套数 / 题数 / 分数 | 阅读可自动判套数 / 题数 / 分数 |', '| --- | ---: | --- | --- |']
  for (const level of ['A1.1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']) {
    const rows = manifests.filter((m) => m.level === level)
    const stat = (s) => `${rows.filter((m) => m.sections[s].autoCount > 0).length} / ${rows.reduce((n, m) => n + m.sections[s].autoCount, 0)} / ${rows.reduce((n, m) => n + m.sections[s].autoPoints, 0)}`
    lines.push(`| ${level} | ${rows.length} | ${stat('co')} | ${stat('ce')} |`)
  }
  lines.push('', '目录数包含仅评分表、零散文件的目录，不等于完整试卷数。', '', '## 逐套核对', '', '| 样题 | 项 | 自动题数 / 分数 | 不能自动判分的原因 |', '| --- | --- | --- | --- |')
  for (const m of manifests) for (const s of ['co', 'ce']) { const x = m.sections[s]; lines.push(`| ${m.id} | ${s} | ${x.autoCount} / ${x.autoPoints} | ${[x.note, ...x.reasons].filter(Boolean).join('；') || '开放题按官方参考答案自评'} |`) }
  lines.push('', '## 文件警告', ...manifests.flatMap((m) => m.warnings.map((w) => `- ${m.id}：${w}`)), '', '## 跳过的目录', ...skipped.map((s) => `- ${s}：不属于本轮 DELF / DALF 范围`), '', '## 导入失败', ...failures.map((s) => `- ${s.id}：${s.error}`))
  return lines.join('\n') + '\n'
}

export async function importExams({ from, to, report, dryRun = false, only, pdfReader }) {
  from = resolve(from); to = resolve(to); report = resolve(report)
  await separate(from, to); await separate(from, report)
  from = await canonical(from); to = await canonical(to); report = await canonical(report)
  if (report === to || report.startsWith(to + sep) || to.startsWith(report + sep)) throw new Error('报告必须写在 --to 目录外')
  await noSymlinks(join(to, 'exams'), { missing: true }); await mkdir(join(to, 'exams'), { recursive: true })
  const manifests = [], skipped = [], failures = []
  for (const entry of (await readdir(from, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    if (!examIdentity(entry.name)) { skipped.push(entry.name); continue }
    if (only && entry.name !== only) {
      const selected = examIdentity(only), identity = examIdentity(entry.name)
      if (!/(?:^|-)(?:grilles?|epreuve-individuelle)(?:-|$)/u.test(entry.name) || !selected || selected.level !== identity.level || selected.audience !== identity.audience) continue
    }
    try { manifests.push(await importExam({ from, to, id: entry.name, dryRun, pdfReader })) }
    catch (error) { failures.push({ id: entry.name, error: error.message }) }
  }
  await borrowRubrics(manifests, to)
  await mkdir(dirname(report), { recursive: true }); await writeFile(report, importReport(manifests, skipped, failures, dryRun))
  return { manifests, skipped, failures }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { from: { type: 'string' }, to: { type: 'string' }, report: { type: 'string' }, 'dry-run': { type: 'boolean' }, only: { type: 'string' } } })
  if (!values.from || !values.to || !values.report) throw new Error('需要 --from 样题目录 --to 内容库 --report 内容库外的报告.md；可加 --dry-run 或 --only 样题编号')
  const result = await importExams({ ...values, dryRun: values['dry-run'] })
  console.log(JSON.stringify({ imported: result.manifests.length, skipped: result.skipped.length, failures: result.failures, report: resolve(values.report) }, null, 2))
  if (result.failures.length) process.exitCode = 1
}
