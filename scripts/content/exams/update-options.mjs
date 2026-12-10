import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { digest, noSymlinks, safePath } from '../textbooks/files.mjs'
import { candidateChoiceLetters, candidateQuestions, choiceOptions, examIdentity, locateSections } from './parse.mjs'
import { manifestFingerprint } from './production-text.mjs'
import { readPdf } from './pdf.mjs'

/** Only option arrays and their dependent fingerprint change. No reimport. */
export function optionPatch(manifest, candidates) {
  const updated = structuredClone(manifest), changes = []
  for (const code of ['co', 'ce']) {
    for (const exercise of updated.sections[code]?.exercises ?? []) {
      const candidate = candidates[code]?.find((e) => e.number === exercise.number)
      for (const item of exercise.items) {
        if (item.type !== 'choice') continue
        const candidateText = candidate?.rows.find((r) => r.number === item.number)?.text
        const options = choiceOptions(exercise.items, candidateText)
        if (JSON.stringify(options) === JSON.stringify(item.options)) continue
        if (!options.includes(item.answer)) throw new Error(`${manifest.id} ${code} ${exercise.number}/${item.number}：选项与答案字母冲突，停止更新`)
        changes.push({ section: code, exercise: exercise.number, number: item.number, itemId: item.itemId, before: item.options, after: options, basis: candidateChoiceLetters(candidateText).length ? 'candidate' : 'binary-judgement' })
        item.options = options
      }
    }
  }
  updated.fingerprint = manifestFingerprint(updated)
  return { updated, changes }
}

async function candidateRows(manifest, source, pdfReader) {
  const candidates = { co: [], ce: [] }, seen = new Set()
  if (!['co', 'ce'].some((s) => manifest.sections[s]?.exercises.some((ex) => ex.items.some((i) => i.type === 'choice')))) return candidates
  for (const file of manifest.files) {
    const pages = file.pages.filter((p) => (p.role ?? file.role) === 'candidate')
    if (!pages.length || seen.has(file.sha256)) continue
    seen.add(file.sha256)
    const input = await safePath(source, `${manifest.id}/${file.name}`)
    if (digest(await readFile(input)) !== file.sha256) throw new Error(`${manifest.id}：考生册文件与导入清单不一致，停止更新`)
    const text = await pdfReader(input)
    const located = locateSections(pages.map((p) => {
      const page = text.find((t) => t.number === p.number)
      if (!page) throw new Error(`${manifest.id}：考生册页码缺失`)
      return { ...page, file: file.name, image: p.image }
    }))
    for (const code of ['co', 'ce']) candidates[code].push(...located[code])
  }
  return Object.fromEntries(Object.entries(candidates).map(([code, pages]) => [code, candidateQuestions(pages, code)]))
}

/** Reads the installed manifests and source PDFs; never writes either tree. */
export async function planOptionUpdate({ content, source, pdfReader = readPdf }) {
  const root = join(resolve(content), 'exams'), entries = [], manifests = []
  await noSymlinks(root); await noSymlinks(source)
  for (const entry of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    if (!examIdentity(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) continue
    const path = await safePath(root, `${entry.name}/manifest.json`), raw = await readFile(path, 'utf8'), manifest = JSON.parse(raw)
    if (manifest.id !== entry.name || manifest.schemaVersion !== 1 || manifest.dryRun) throw new Error(`${entry.name}：清单不可更新`)
    if (manifestFingerprint(manifest) !== manifest.fingerprint) throw new Error(`${entry.name}：原指纹不一致，停止更新`)
    const { updated, changes } = optionPatch(manifest, await candidateRows(manifest, source, pdfReader))
    if ((updated.fingerprint !== manifest.fingerprint) !== Boolean(changes.length)) throw new Error(`${entry.name}：非选项变化，停止更新`)
    entries.push({ id: manifest.id, manifestSha256: digest(raw), beforeFingerprint: manifest.fingerprint, afterFingerprint: updated.fingerprint, changes })
    if (changes.length) manifests.push({ path, raw, updated })
  }
  return { report: { schemaVersion: 1, content: resolve(content), source: resolve(source), checked: entries.length, changed: manifests.length, entries }, manifests }
}

/** Explicit opt-in. Back up every affected manifest before the first replacement. */
export async function applyOptionUpdate(plan, { expected, backup }) {
  if (JSON.stringify(plan.report) !== JSON.stringify(expected)) throw new Error('干跑结果已变化，请重新核对；未写入内容库')
  if (!plan.manifests.length) return
  backup = resolve(backup)
  await noSymlinks(backup, { missing: true })
  for (const root of [plan.report.content, plan.report.source]) {
    if (backup === root || backup.startsWith(root + sep) || root.startsWith(backup + sep)) throw new Error('备份必须在内容库和源目录之外')
  }
  for (const item of plan.manifests) {
    if (await readFile(item.path, 'utf8') !== item.raw) throw new Error('清单在干跑后改变，未写入内容库')
  }
  await mkdir(backup, { mode: 0o700 }) // Refuse to overwrite a previous backup.
  await writeFile(join(backup, 'plan.json'), JSON.stringify(plan.report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  for (const item of plan.manifests) {
    await writeFile(join(backup, `${item.updated.id}.json`), item.raw, { flag: 'wx', mode: 0o600 })
    if (await readFile(join(backup, `${item.updated.id}.json`), 'utf8') !== item.raw) throw new Error('备份回读失败；未写入内容库')
  }
  for (const item of plan.manifests) {
    if (await readFile(item.path, 'utf8') !== item.raw) throw new Error('清单在备份后改变，停止写入；请核对备份计划')
    const raw = JSON.stringify(item.updated, null, 2) + '\n', temporary = `${item.path}.qa16-options-tmp`
    await writeFile(temporary, raw, { flag: 'wx', mode: 0o600 })
    await rename(temporary, item.path)
    if (await readFile(item.path, 'utf8') !== raw) throw new Error('更新回读失败；请核对备份计划')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { content: { type: 'string' }, source: { type: 'string' }, apply: { type: 'boolean' }, expect: { type: 'string' }, backup: { type: 'string' } } })
  if (!values.content || !values.source || (values.apply && (!values.expect || !values.backup))) throw new Error('需要 --content 内容库 --source 样题源目录；默认只读干跑。写入另需 --apply --expect 干跑.json --backup 新备份目录')
  const plan = await planOptionUpdate(values)
  if (values.apply) await applyOptionUpdate(plan, { expected: JSON.parse(await readFile(values.expect, 'utf8')), backup: values.backup })
  console.log(JSON.stringify(plan.report, null, 2))
}
