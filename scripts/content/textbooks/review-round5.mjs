import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { reimportCachedBook } from './review-round4.mjs'
import { jsonFile, noSymlinks, writeJson } from './files.mjs'
import { validateOutput } from './manifest.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), phase = join(repo, 'tmp/phase2')
const output = join(phase, 'round5-content'), baseline = join(phase, 'round4-after-whisper/textbooks')
const books = ['latelier-b1', 'latelier-b2', 'latelier-a2', 'latelier-a1', 'latelier-a1-cahier']
const targetPages = { 'latelier-b1': [176, 178, 180, 182], 'latelier-b2': [184, 186, 188] }
const countBy = (rows, key) => rows.reduce((out, row) => { const value = key(row); out[value] = (out[value] ?? 0) + 1; return out }, {})
async function scanCounts(directory) {
  const published = await jsonFile(join(directory, 'transcripts.json')), quarantined = await jsonFile(join(directory, 'review/transcripts.json'))
  return { published: published.length, quarantined: quarantined.length, verified: published.filter((t) => t.accuracy === 'ocr-verified').length, reasons: countBy(quarantined, (t) => t.reason), pistes: quarantined.map((t) => ({ piste: t.piste, reason: t.reason })) }
}

export async function verifyBook(book) {
  const directory = join(output, 'textbooks', book), manifest = await jsonFile(join(directory, 'manifest.json'))
  await validateOutput(directory, manifest)
  assert.equal(manifest.importMode, 'full'); assert.equal(manifest.asrSegmentation, 'chunked-v1')
  const result = { book, directory, pages: manifest.pageCount, fingerprint: manifest.fingerprint }
  if (targetPages[book]) {
    const invisible = [], excerpts = []
    for (const descriptor of manifest.pages) {
      const page = await jsonFile(join(directory, 'text', `${descriptor.key}.json`))
      assert.equal(page.layoutReview.visibilityChecked, true)
      invisible.push(...page.layoutReview.invisible.map((i) => ({ page: descriptor.page, key: descriptor.key, ...i })))
      if (targetPages[book].includes(descriptor.page)) {
        const expected = descriptor.page === 182 ? 'ÉPREUVE INDIVIDUELLE' : 'ÉPREUVE COLLECTIVE'
        const matches = page.lines.filter((l) => l.text === expected)
        assert.equal(matches.length, 1, `${book} p.${descriptor.page}: ${expected}`)
        excerpts.push({ page: descriptor.page, text: matches[0].text })
      }
      if (book === 'latelier-b1' && descriptor.page === 174) {
        const lines = page.lines.filter((l) => l.text.includes('_')).map((l) => l.text)
        assert(lines.includes('« L_b_rt_, _g_l_t_,')); assert(lines.includes('fr_t_rn_t_ »'))
        excerpts.push({ page: 174, lines })
      }
    }
    const letters = invisible.filter((i) => /\p{L}/u.test(i.character)), nonI = letters.filter((i) => i.character !== 'i')
    // Source: "avancer<span class=fc2>r</span>". The PNG visibly reads
    // "Faire avancer". Keep this genuine invisible filler in the audit;
    // restoring it just to satisfy a zero-letter count corrupts the text.
    const reviewedFillers = nonI.filter((i) => book === 'latelier-b1' && i.page === 171 && i.line === 'line-18' && i.character === 'r' && i.color.every((v) => v === 255))
    const unexpected = nonI.filter((i) => !reviewedFillers.includes(i))
    Object.assign(result, { excerpts, invisible: { total: invisible.length, letters: letters.length, byCharacter: countBy(invisible, (i) => i.character), nonILetters: nonI.length, reviewedFillers, unexpectedLetters: unexpected.length } })
    await writeJson(join(phase, 'round5', `${book}-invisible.json`), invisible)
    assert.equal(unexpected.length, 0, `${book}: invisible 中仍有非 i 字母，见 round5 审计文件`)
  } else {
    result.before = await scanCounts(join(baseline, book)); result.after = await scanCounts(directory)
    const transcripts = await jsonFile(join(directory, 'transcripts.json'))
    for (const t of transcripts) {
      assert(['ocr', 'ocr-verified'].includes(t.accuracy))
      if (t.accuracy === 'ocr-verified') { assert(t.pairingConfirmed); assert(t.verifiedRatio >= 0.95) }
      if (t.accuracy === 'ocr') assert.equal(t.gradingEligible, false)
      for (const token of t.tokens ?? []) assert.equal(t.text.slice(token.start, token.end), token.text)
    }
    if (book === 'latelier-a2') assert.deepEqual(result.after.pistes, [{ piste: 32, reason: 'audio-title-only' }])
    result.offsets = manifest.pairing.offsets
  }
  return result
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { book: { type: 'string' }, lexicon: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('node scripts/content/textbooks/review-round5.mjs import|verify [--book id] [--lexicon Lexique.tsv]\n只读 round4-native-cache、原 PNG/Vision/教材及试用库；缺缓存即失败，不启动 Chromium/Vision/Whisper。仅写本工作区 tmp/phase2/round5-content 与 round5。import 完成后独立回读；verify 只回读。'); return }
  const step = positionals[0], selected = values.book ? [values.book] : books
  if (!['import', 'verify'].includes(step) || selected.some((b) => !books.includes(b))) throw new Error('参数无效，见 --help')
  await noSymlinks(output, { missing: true }); await noSymlinks(join(phase, 'round5'), { missing: true })
  const results = [], lexicon = values.lexicon ?? join(process.env.HOME, 'Documents/法语学习/private-data/lexique/Lexique4.1/Lexique4.1.tsv')
  for (const book of selected) {
    console.error(`${step} ${book}`)
    if (step === 'import') await reimportCachedBook(book, { output, lexicon })
    results.push(await verifyBook(book))
    await writeJson(join(phase, 'round5', `${book}-result.json`), results.at(-1))
    console.log(JSON.stringify(results.at(-1)))
  }
  if (!values.book) await writeJson(join(phase, 'round5', 'RESULTS.json'), results)
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error.stack); process.exitCode = 1 })
