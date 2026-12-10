import { readFile, stat, realpath, mkdir, writeFile, rename, rm } from 'node:fs/promises'
import { join, resolve, dirname, relative, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { digest, noSymlinks, readJson, optionalJson, writeJson, withBookLock } from './storage.mjs'
import { readResultBatches } from './result-inputs.mjs'
import { ANSWER_RULES_VERSION, answerFormat, acceptableAnswers, cleanAnswerKey, classifyAnswerType } from './answer-rules.mjs'
import { BLIND_VERSION } from './blind-results.mjs'
import { blindRequest } from './blind-check.mjs'
import { BOOK_IDS, chapterForPage, validateToc, validateBank } from '../../../server/books/schema.mjs'
import { normalizeAnswer } from '../../../server/acfle/grade.mjs'
import { cleanBookText, instructionFor, instructionReview, validateCorrections } from './display.mjs'
import { readAlignedBook } from './aligned-input.mjs'

const contains = (parent, child) => parent === child || child.startsWith(parent + sep)
/** A separate bank writer policy: no repository output, but trial content is allowed. */
export async function bankOutputRoot(to, inputs = []) {
  if (!to) throw new Error('必须显式指定 --to 内容库目录')
  const requested = resolve(to)
  await noSymlinks(requested, { missing: true })
  let ancestor = requested, canonical
  while (!canonical) {
    try { canonical = await realpath(ancestor) } catch (error) { if (error.code !== 'ENOENT') throw error; ancestor = dirname(ancestor) }
  }
  const root = resolve(canonical, relative(ancestor, requested)), parts = root.split(sep)
  if (parts.includes('private-data')) throw new Error('private-data 只读')
  const profile = /\/Library\/Application Support\/Parcours(?:\/|$)/u.exec(root)
  if (profile
    && !root.slice(0, profile.index).split(sep).some((p) => /^Parcours-Trial(?:-|$)/u.test(p))) throw new Error('真实 Parcours 档案只读')
  for (let folder = root;; folder = dirname(folder)) {
    const exists = await stat(join(folder, '.git')).then(() => true).catch((e) => { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false; throw e })
    if (exists) throw new Error('题库不能写进仓库（包括 tmp）')
    if (folder === dirname(folder)) break
  }
  for (const input of inputs) {
    await noSymlinks(input)
    const path = await realpath(input)
    if (contains(path, root) || contains(root, path)) throw new Error('输入与输出目录不能相互包含')
  }
  return root
}

export function chapterReport(exercises, toc) {
  return { totalExercises: exercises.length,
    withoutItems: exercises.filter((e) => !(e.itemAlignment?.items ?? e.items ?? []).length).map((e) => ({ id: e.id, page: e.page, reason: 'needsImage' })),
    chapters: toc.chapters.map((chapter) => ({ number: chapter.number, startPage: chapter.startPage, endPage: chapter.endPage,
      exercises: exercises.filter((e) => chapterForPage(toc, e.page) === chapter).length, units: chapter.units })),
    unassigned: exercises.filter((e) => !chapterForPage(toc, e.page)).map((e) => ({ id: e.id, page: e.page })) }
}

function optionalForms(text) {
  const match = /\((e|s|es|ne)\)/u.exec(text)
  if (!match) return [text]
  return optionalForms(text.slice(match.index + match[0].length)).flatMap((tail) => [text.slice(0, match.index) + tail, text.slice(0, match.index) + match[1] + tail])
}
export function bankAnswers(text) {
  return [...new Set(acceptableAnswers(cleanAnswerKey(text).replace(/(?<!\d)\/|\/(?!\d)/gu, ' / ')).flatMap(optionalForms)
    .map((s) => cleanAnswerKey(s).replace(/^[-–—]\s*/u, '').replace(/\s+/gu, ' ').trim()).filter(Boolean))]
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const anchorText = (s) => s.normalize('NFC').replace(/[’‘ʼ＇`]/gu, "'").replace(/\s+/gu, ' ').replace(/\s*'\s*/gu, "'").replace(/[\s.!?…]+$/u, '').trim()
function filledBlanks(prompt, answer) {
  const parts = prompt.split('___').map((s) => anchorText(s).split(/\s+/u).map(escape).join('\\s*'))
  // Keep internal punctuation in anchors, but ignore a sentence-final stop.
  const pattern = '^' + parts.join('(.+?)') + '$'
  const match = new RegExp(pattern, 'iu').exec(anchorText(answer))
  return match ? match.slice(1).map((s) => s.trim()) : null
}
function blankAnswers(item, units) {
  const count = (item.text.match(/___/gu) ?? []).length
  if (!count) return null
  if (units.length === count && units.every((u, i) => u.mode === 'blank' && u.blank === i + 1)) return units.map((u) => bankAnswers(u.answer))
  if (units.length !== 1 || units[0].mode === 'blank' && count !== 1) return null
  const variants = bankAnswers(units[0].answer), byBlank = Array.from({ length: count }, () => [])
  for (const answer of variants) {
    const filled = filledBlanks(item.text, answer)
    const fragments = answer.split(/\s*(?:\.{2,}|…+)\s*|\s+[-–—]\s+/u).map((s) => s.trim()).filter(Boolean)
    const values = filled ?? (fragments.length === count ? fragments : count === 1 && !/(?:\.{2,}|…+)/u.test(answer) ? [answer] : null)
    if (!values || values.some((value) => !value)) return null
    values.forEach((value, i) => byBlank[i].push(value))
  }
  return byBlank.map((answers) => [...new Set(answers)])
}

function structuredChoice(exercise, item, answers, format) {
  const choices = (item.choices ?? exercise.itemAlignment.choices ?? []).map((c) => typeof c === 'string' ? c : c.text)
  if (choices.length < 2 || choices.some((c) => typeof c !== 'string' || !c.trim()) || new Set(choices).size !== choices.length) return null
  const mapped = answers.map((answer) => {
    const key = normalizeAnswer(answer)
    return choices.find((choice) => normalizeAnswer(choice) === key
      || format === 'letters' && /^[a-z]$/u.test(key) && new RegExp(`^${key}[.)]\\s`, 'iu').test(choice)
      || format === 'true-false' && ({ v: 'vrai', f: 'faux' }[key] ?? key) === normalizeAnswer(choice))
  })
  if (mapped.some((value) => !value)) return null
  return { options: choices, answers: [...new Set(mapped)] }
}
const questionSnapshot = (q) => JSON.stringify({ instruction: q.instruction, kind: q.kind, context: q.context, choices: q.choices, examples: q.examples,
  items: q.items.map((i) => [i.n, i.text]), responses: q.responses.map((u) => [u.id, u.item, u.blank ?? null, u.mode]) })
const expectedSnapshot = (units) => JSON.stringify(units.map((u) => [u.id, u.item, u.blank ?? null, u.mode, u.answer]))

/** Pure conversion: the fourth-round status is consumed, never rescored or widened. */
export function buildBookBank({ book, exercises, answers = [], toc, batches, instructionCorrections = [] }) {
  validateToc(toc, book)
  const report = { ...chapterReport(exercises, toc), excludedItems: {}, retainedItems: 0, bankQuestions: 0, byUnit: {}, byType: {} }
  const exclude = (reason) => { report.excludedItems[reason] = (report.excludedItems[reason] ?? 0) + 1 }
  const lookup = new Map(exercises.map((e) => [e.id, e])), checked = new Map()
  for (const correction of instructionCorrections.filter((c) => c.book === book)) {
    const exercise = lookup.get(correction.exerciseId)
    if (!exercise) throw new Error(`指令改正题号不存在：${correction.exerciseId}`)
    instructionFor(exercise, { title: '' }, instructionCorrections)
  }
  for (const state of batches) {
    if (state.book !== book || state.version !== BLIND_VERSION || state.answerRulesVersion !== ANSWER_RULES_VERSION || !state.complete
      || typeof state.model !== 'string' || !state.model || state.batch === 'first' && !state.rescore) throw new Error('只使用第 4 轮完整结果；first 必须为离线重算结果')
    for (const record of state.results) {
      const exercise = lookup.get(record.exerciseId)
      if (!exercise || questionSnapshot(record.question) !== questionSnapshot(JSON.parse(blindRequest(exercise).messages[1].content))
        || expectedSnapshot(record.expected) !== expectedSnapshot(exercise.itemAlignment.units)) throw new Error(`盲做结果与当前题面或答案不符：${record.exerciseId}`)
      if (checked.has(exercise.id)) throw new Error(`练习重复出现在结果批次：${exercise.id}`)
      checked.set(exercise.id, { record, state })
    }
  }
  const bank = []
  for (const exercise of exercises) {
    const a = exercise.itemAlignment ?? {}, type = classifyAnswerType(exercise, answers), chapter = chapterForPage(toc, exercise.page)
    const review = checked.get(exercise.id)
    for (const item of a.items ?? exercise.items ?? []) {
      const result = review?.record.items?.find((i) => i.item === item.n)
      const reason = type.needsImage ? 'needsImage' : type.answerType !== 'closed' ? 'open' : a.status !== 'items-aligned' ? 'unaligned'
        : !chapter ? 'no-chapter' : !review ? 'not-reviewed' : !result ? 'unclear' : result.status !== 'agree' ? result.status
          : review.record.answerType !== 'closed' || review.record.needsImage || result.needsImage ? 'ineligible-result' : null
      if (reason) { exclude(reason); continue }
      const units = a.units.filter((u) => u.item === item.n).sort((x, y) => (x.blank ?? 0) - (y.blank ?? 0))
      if (!units.length || result.comparisons?.length !== units.length || units.some((u) => !result.comparisons.some((c) => c.id === u.id && c.expected === u.answer && c.status === 'agree'))) { exclude('unclear'); continue }
      const format = answerFormat(exercise, item), id = `book:${book}:p${exercise.page}:e${exercise.number}:${item.n}`
      const base = { id, instruction: instructionFor(exercise, chapter, instructionCorrections),
        context: [cleanBookText(a.context.map((c) => c.text).join('\n')), ...a.choices.map((c) => cleanBookText(c.text)),
          ...a.items.map((i) => i.n === item.n ? '→ 本题' : cleanBookText(`${i.printedNumber ?? i.n}. ${i.text}`))].filter(Boolean).map((text) => text.replace(/___/gu, '…')),
        examples: a.examples.map((e) => cleanBookText(e.text)), chapter: { number: chapter.number, title: chapter.title }, page: exercise.page,
        sourceRef: { kind: 'book', id: book, label: exercise.sourceRef.label, page: exercise.page },
        bookLevel: { 'gp-intermediaire': 'intermédiaire', 'vp-a2b1': 'A2-B1', 'vp-b2c1': 'B2-C1' }[book], accuracy: 'blind-agreed', blindCheck: { batch: review.state.batch, model: review.state.model, status: 'agree' } }
      let questions
      if (format === 'multiple-choice') { exclude('multiple-choice'); continue }
      if (['single-choice', 'letters', 'true-false'].includes(format)) {
        const choice = units.length === 1 ? structuredChoice(exercise, item, bankAnswers(units[0].answer), format) : null
        if (!choice) { exclude('unstructured-choice'); continue }
        questions = [{ ...base, type: 'choice', prompt: item.text, ...choice }]
      } else if (format === 'fill-blank') {
        const blanks = blankAnswers(item, units)
        if (!blanks || blanks.some((list) => !list.length)) { exclude('blank-answer-unresolved'); continue }
        questions = blanks.map((answers, index) => {
          let blank = 0
          return { ...base, id: blanks.length > 1 ? `${id}:${index + 1}` : id, type: 'cloze',
            prompt: item.text.replace(/___/gu, () => ++blank === index + 1 ? '___' : '…'), answers }
        })
      } else {
        if (units.length !== 1 || /___/u.test(item.text)) { exclude('sentence-answer-unresolved'); continue }
        const answers = bankAnswers(units[0].answer)
        if (!answers.length || answers.some((s) => /(?:\.{2,}|…+)/u.test(s))) { exclude('sentence-answer-unresolved'); continue }
        questions = [{ ...base, type: 'sentence', prompt: item.text, answers }]
      }
      bank.push(...questions.map((q) => ({ ...q, prompt: cleanBookText(q.prompt) }))); report.retainedItems++
    }
  }
  validateBank(bank, book, toc)
  report.bankQuestions = bank.length
  for (const row of report.chapters) row.questions = bank.filter((q) => String(q.chapter.number) === String(row.number)).length
  for (const unit of [...new Set(toc.chapters.flatMap((c) => c.units))].sort()) report.byUnit[unit] = bank.filter((q) => chapterForPage(toc, q.page).units.includes(unit)).length
  for (const type of ['cloze', 'sentence', 'choice']) report.byType[type] = bank.filter((q) => q.type === type).length
  return { bank, report }
}

async function writeRaw(path, raw) {
  await noSymlinks(path, { missing: true }); await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  try { await writeFile(temporary, raw, { flag: 'wx' }); await rename(temporary, path) } finally { await rm(temporary, { force: true }) }
}
export async function runBank({ fromContent, results, toc: tocDirectory, to, instructionCorrections: correctionsPath }) {
  if (!fromContent || !tocDirectory || !results?.length) throw new Error('必须指定 --from-content、--results、--toc、--to')
  const root = await bankOutputRoot(to, [fromContent, tocDirectory, ...results]), planned = [], reviewEntries = []
  const correctionFile = correctionsPath ? resolve(correctionsPath) : join(root, 'books', 'instruction-corrections.json')
  const correctionData = correctionsPath ? await readJson(correctionFile) : await optionalJson(correctionFile)
  const hasCorrections = Boolean(correctionsPath) || correctionData !== null
  if (hasCorrections) {
    const reserved = ['manifest.json', 'report.json', 'instruction-review.json', ...BOOK_IDS.flatMap((b) => [`${b}/bank.json`, `${b}/toc.json`])]
    if (reserved.map((name) => join(root, 'books', name)).includes(await realpath(correctionFile))) throw new Error('指令改正文件不能被建库输出覆盖；请另存为 instruction-corrections.json')
  }
  const instructionCorrections = hasCorrections ? validateCorrections(correctionData) : []
  const previousManifest = await optionalJson(join(root, 'books', 'manifest.json'))
  for (const book of BOOK_IDS) {
    const source = join(resolve(fromContent), 'books', book), tocPath = join(resolve(tocDirectory), `${book}.json`)
    if (book === 'vp-b2c1' && !await stat(source).catch((e) => { if (e.code === 'ENOENT') return null; throw e })) {
      if (previousManifest?.books.some((b) => b.id === book)) throw new Error('输入缺少已入库的 VP B2-C1，拒绝移除旧书')
      continue
    }
    await noSymlinks(tocPath)
    const tocRaw = await readFile(tocPath, 'utf8'), toc = JSON.parse(tocRaw)
    const overlay = await readJson(join(source, 'manifest.json')).catch((e) => { if (e.code === 'ENOENT') return null; throw e })
    const { exercises, answers } = overlay?.realignment ? await readAlignedBook(source)
      : { exercises: await readJson(join(source, 'exercises.json')), answers: await readJson(join(source, 'answers.json')) }
    const batches = await readResultBatches(results, book)
    const { bank, report } = buildBookBank({ book, exercises, answers, toc, batches, instructionCorrections })
    reviewEntries.push(...instructionReview(exercises, toc).map((entry) => ({ ...entry,
      correctedInstruction: instructionCorrections.find((c) => c.exerciseId === entry.exerciseId)?.correctedInstruction ?? null })))
    const bankRaw = JSON.stringify(bank, null, 2) + '\n'
    planned.push({ book, bankRaw, tocRaw, report, manifest: { id: book, title: toc.title, count: bank.length, bankSha256: digest(bankRaw), tocSha256: digest(tocRaw) } })
  }
  return withBookLock(root, 'bank', async () => {
    for (const entry of planned) {
      await writeRaw(join(root, 'books', entry.book, 'toc.json'), entry.tocRaw)
      await writeRaw(join(root, 'books', entry.book, 'bank.json'), entry.bankRaw)
    }
    const manifest = { schemaVersion: 1, books: planned.map((p) => p.manifest) }
    await writeJson(join(root, 'books', 'manifest.json'), manifest)
    const reports = Object.fromEntries(planned.map((p) => [p.book, p.report]))
    await writeJson(join(root, 'books', 'report.json'), reports)
    await writeJson(join(root, 'books', 'instruction-review.json'), { version: 1, entries: reviewEntries })
    // Check exact persisted bytes and parse the runtime contract before declaring completion.
    for (const entry of planned) {
      const bankRaw = await readFile(join(root, 'books', entry.book, 'bank.json'), 'utf8'), tocRaw = await readFile(join(root, 'books', entry.book, 'toc.json'), 'utf8')
      if (digest(bankRaw) !== entry.manifest.bankSha256 || digest(tocRaw) !== entry.manifest.tocSha256) throw new Error('题库回读哈希不符')
      validateBank(JSON.parse(bankRaw), entry.book, validateToc(JSON.parse(tocRaw), entry.book))
    }
    if (JSON.stringify(await readJson(join(root, 'books', 'manifest.json'))) !== JSON.stringify(manifest)) throw new Error('题库清单回读不符')
    return { root, manifest, reports, instructionReview: { total: reviewEntries.length, pending: reviewEntries.filter((e) => !e.correctedInstruction?.trim()).length } }
  })
}

export function parseBankArgs(args) {
  const result = { results: [] }, keys = { '--from-content': 'fromContent', '--toc': 'toc', '--to': 'to', '--instruction-corrections': 'instructionCorrections' }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--results') {
      const start = result.results.length
      while (args[i + 1] && !args[i + 1].startsWith('--')) result.results.push(args[++i])
      if (result.results.length === start) throw new Error('--results 缺少目录')
    } else {
      const key = keys[args[i]]
      if (!key || !args[i + 1] || args[i + 1].startsWith('--') || result[key]) throw new Error('无效或重复的建库参数')
      result[key] = args[++i]
    }
  }
  return result
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await runBank(parseBankArgs(process.argv.slice(2))), null, 2)) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
