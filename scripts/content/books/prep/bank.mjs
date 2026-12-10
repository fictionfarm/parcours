import { constants } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileHash, readJson, writeJson } from '../storage.mjs'
import { privateOutput, itemKey, bookInfo } from './common.mjs'
import { readPaired } from './import.mjs'
import { readBlind, itemFingerprint, closed } from './blind.mjs'
import { closedAnswer } from './parse.mjs'
import { itemId } from '../../exams/parse.mjs'
import { manifestFingerprint } from '../../exams/production-text.mjs'
import { prepAutomatic } from '../../../../server/exams/prep-rules.mjs'
import { completeOptions, requiresJustification, groupedReference, groupedPoints, activityRange } from './items.mjs'
export { installBank } from './install.mjs'

export function reviewedItems(data, state, decisions) {
  if (decisions && (decisions.book !== data.book || decisions.sourceFingerprint !== data.fingerprint || !Array.isArray(decisions.decisions))) throw new Error('人工审核不属于当前切分版本')
  const available = new Map(data.pairs.flatMap((pair) => pair.items.map((item) => [itemKey(pair, item.number), { pair, item }])))
  const reviews = new Map()
  for (const d of decisions?.decisions ?? []) {
    const key = `${d.key}:${d.number}`, source = available.get(key)
    if (reviews.has(key) || !source || d.itemFingerprint !== itemFingerprint(data, source.pair, source.item) || !['agree', 'correct', 'omit'].includes(d.decision) || !d.reason?.trim() || !d.evidence?.trim()) throw new Error('审核题号、指纹、结论或依据无效')
    reviews.set(key, d)
  }
  return new Map(data.pairs.filter((p) => p.question).map((pair) => [pair.key, pair.items.flatMap((item) => {
    const d = reviews.get(itemKey(pair, item.number))
    if (d?.decision === 'omit') return []
    const comparison = state.results.find((r) => r.key === pair.key)?.comparisons.find((c) => c.number === item.number)
    let answer = item.answer, reference = item.reference, verification = comparison?.status === 'agree' ? 'agree' : 'self'
    if (d) {
      answer = closedAnswer(d.decision === 'correct' ? d.answer ?? '' : item.answer ?? '', item.type)
      if (!closed(item) || !answer || (item.type === 'multi' ? !answer.split(',').every((a) => item.options.includes(a)) : !item.options.includes(answer))) throw new Error('人工自动判分结论必须是题目已有选项；开放题仍自评')
      verification = 'reviewed'; if (d.decision === 'correct') reference = answer
    }
    return [{ ...item, answer, reference, verification }]
  })]))
}
const refs = (pages) => [...new Map(pages.map((p) => [`${p.file}:${p.number}`, p])).values()]
export function planBank(data, selected = reviewedItems(data, { results: [] }, null)) {
  const skipped = [], groups = new Map()
  for (const pair of data.pairs.filter((p) => p.question || p.questionCount > 0)) {
    const q = pair.question, mapping = data.mappings.find((m) => m.key === pair.key)
    if (!q || pair.conflict || pair.questionCount > 1) {
      skipped.push({ key: pair.key, reason: 'ambiguous-activity' }); continue
    }
    let items = selected.get(pair.key).map((item) => ({ ...completeOptions(item, pair.items.find((i) => i.number === item.number)?.answer),
      requiresJustification: requiresJustification(q, item) }))
    if (['count-mismatch', 'no-answer'].includes(pair.status)) {
      // A prior omit must also exclude its containing group.
      items = items.length < pair.items.length ? [] : [{ number: '整组', type: 'open', options: [],
        points: groupedPoints(pair), answer: null, verification: 'self', groupedFrom: pair.status,
        reference: groupedReference(pair.answer) || '请对照题目原页完成整组自评。' }]
    }
    const pagesKnown = q.pages.every((n) => data.pages.some((p) => p.role === 'questions' && p.pdfPage === n && p.page !== null))
    if (!items.length || !pagesKnown || q.section === 'co' && (!mapping?.linked || !mapping.track)) {
      skipped.push({ key: pair.key, reason: !items.length ? 'omitted' : !pagesKnown ? 'unresolved-printed-pages' : 'unlinked-audio-or-transcript' }); continue
    }
    const key = `${q.section}-${q.part}`
    groups.set(key, [...(groups.get(key) ?? []), { pair, mapping, items }])
  }
  return { groups, skipped }
}
export async function buildBank({ from, results, decisions: decisionsFile, to, 'review-from': reviewFrom }) {
  const output = await privateOutput(to, [from, results, decisionsFile, reviewFrom].filter(Boolean)), data = await readPaired(from)
  const reviewedData = reviewFrom ? await readPaired(reviewFrom) : data
  const state = await readBlind(reviewedData, results), decisions = decisionsFile ? await readJson(decisionsFile) : null
  const reviewed = reviewedItems(reviewedData, state, decisions)
  const selected = reviewFrom ? reuseReviews(data, reviewedData, reviewed) : reviewed
  const { groups, skipped } = planBank(data, selected), built = []
  await mkdir(join(output, 'exams'), { recursive: true })
  for (const [group, entries] of groups) {
    const code = entries[0].pair.question.section, part = entries[0].pair.question.part, id = `${data.book}-${group}`
    if (!/^[a-z0-9-]+$/u.test(id) || !['co', 'ce'].includes(code)) throw new Error('部分编号无效')
    const target = join(output, 'exams', id)
    await mkdir(target) // Never replace an old library or its learning fingerprint.
    const files = [], assets = new Map()
    async function asset(source, hash, destination, descriptor) {
      if (assets.has(destination)) return
      if (await fileHash(source) !== hash) throw new Error('原件指纹变化，停止建库')
      await mkdir(dirname(join(target, destination)), { recursive: true })
      await copyFile(source, join(target, destination), constants.COPYFILE_FICLONE)
      if (await fileHash(join(target, destination)) !== hash || await fileHash(source) !== hash) throw new Error('复制回读不一致')
      files.push({ name: destination, sha256: hash, ...descriptor }); assets.set(destination, true)
    }
    async function page(role, pdfPage) {
      const p = data.pages.find((v) => v.role === role && v.pdfPage === pdfPage)
      if (!p) throw new Error('页面出处缺失')
      const image = `pages/${p.pngHash.slice(0, 24)}.png`
      await asset(p.image, p.pngHash, image, { role, pages: [{ number: pdfPage, image }] })
      return { file: data.inventory.documents[role].name, number: pdfPage, image }
    }
    const exercises = [], candidatePages = [], answerPages = [], transcriptPages = [], audio = [], transcripts = []
    for (const { pair, mapping, items } of entries) {
      const q = pair.question, pp = await Promise.all(q.pages.map((n) => page('questions', n)))
      candidatePages.push(...pp); answerPages.push(...await Promise.all(pair.answerPages.map((n) => page('answers', n))))
      const imported = items.map((i) => ({ itemId: itemId(id, code, q.number, i.number), number: i.number, type: i.type, options: i.options,
        points: i.points ?? 1, answer: i.answer, reference: i.reference, verification: i.verification, auto: prepAutomatic(i),
        ...(i.requiresJustification ? { requiresJustification: true } : {}),
        ...(i.supplementedOptions?.length ? { supplementedOptions: i.supplementedOptions } : {}),
        ...(i.groupedFrom ? { groupedFrom: i.groupedFrom } : {}) }))
      exercises.push({ number: q.number, total: imported.reduce((n, i) => n + i.points, 0), page: pp[0], scoreVerified: true, autoEligible: true, items: imported })
      if (code === 'co') {
        const track = mapping.track, path = `media/${track.sha256.slice(0, 24)}.mp3`
        await asset(track.path, track.sha256, path, { role: 'audio', pages: [] })
        const a = audio.find((v) => v.path === path)
        if (a) a.exercises.push(q.number)
        else audio.push({ id: `audio-${track.sha256.slice(0, 20)}`, file: track.file, path, integral: false, exercise: q.number, exercises: [q.number] })
        const context = data.contexts.find((c) => c.key === pair.key)
        transcriptPages.push(...await Promise.all(context.pages.map((p) => page(p.role, p.pdfPage))))
        const prior = transcripts.find((t) => t.id === context.id)
        if (prior) prior.exercises.push(q.number)
        else transcripts.push({ id: context.id, exercises: [q.number], text: context.text, label: '识别文字，待核对' })
      }
    }
    const items = exercises.flatMap((e) => e.items), sections = Object.fromEntries(['co', 'ce', 'pe', 'po'].map((s) => [s, {
      code: s, pages: s === code ? refs(candidatePages) : [], pagesLocated: s === code, rubricPages: [], practice: s === code,
      note: s === code ? '未核对的题按参考答案自评。' : null, durationMinutes: null,
      audio: s === code ? audio : [], transcriptPages: s === code ? refs(transcriptPages) : [], answerPages: s === code ? refs(answerPages) : [],
      transcripts: s === code ? transcripts : [], total: s === code ? items.reduce((n, i) => n + i.points, 0) : 0, autoCount: s === code ? items.filter((i) => i.auto).length : 0,
      autoPoints: s === code ? items.filter((i) => i.auto).reduce((n, i) => n + i.points, 0) : 0, exercises: s === code ? exercises : [], reasons: [], scoreVerified: true, totalsVerified: true, autoEligible: true,
    }]))
    const partName = data.partLabels[`${code}:${part}`] ?? ({ 'part-1': '第 I 部分', 'part-2': '第 II 部分', 'part-3': '第 III 部分', sample: '样题' }[part] ?? part)
    const title = `${data.book === 'abc-delf-b2' ? 'ABC DELF B2' : 'Entraînez DELF B2'} · ${code === 'co' ? '听力' : '阅读'} · ${partName}`
    // Concurrent asset copies may finish in a different order on each rebuild.
    files.sort((a, b) => a.name.localeCompare(b.name, 'en'))
    const manifest = { schemaVersion: 1, id, title, level: 'B2', audience: 'tp', category: 'prep-book', book: data.book, edition: bookInfo(data.book).edition, activityRange: activityRange(exercises.map((e) => e.number)),
      sourceRef: { kind: 'exam', id, label: title }, files, sections, candidatePages: refs(candidatePages), referencePages: refs(answerPages), numbering: data.numbering, sourceFingerprint: data.fingerprint }
    manifest.fingerprint = manifestFingerprint(manifest)
    await writeJson(join(target, 'manifest.json'), manifest)
    await verifyManifest(target)
    built.push({ id, activities: exercises.length, items: items.length, points: sections[code].total,
      automatic: items.filter((i) => i.auto).length, self: items.filter((i) => !i.auto).length,
      supplemented: items.filter((i) => i.supplementedOptions?.length).length,
      justification: items.filter((i) => i.requiresJustification).length,
      groupPointChanges: entries.filter(({ pair, items }) => items[0]?.groupedFrom && items[0].points !== Math.max(1, pair.question.items.length))
        .map(({ pair, items }) => ({ activity: pair.question.number, before: Math.max(1, pair.question.items.length), after: items[0].points })),
      groupedSelf: Object.fromEntries(['count-mismatch', 'no-answer'].map((status) => [status, items.filter((i) => i.groupedFrom === status).length])) })
  }
  const reviewReuse = reviewFrom ? { from: reviewFrom, sourceFingerprint: reviewedData.fingerprint,
    verifiedItems: [...selected.values()].flat().filter((i) => ['agree', 'reviewed'].includes(i.verification)).length } : null
  await writeJson(join(output, `prep-build-${data.book}.json`), { book: data.book, sourceFingerprint: data.fingerprint, reviewReuse, built, skipped })
  return { output, reviewReuse, built, skipped }
}
export function reuseReviews(data, previous, reviewed) {
  if (data.book !== previous.book || data.recognizedFingerprint !== previous.recognizedFingerprint) throw new Error('旧审核来源与当前识别版本不符')
  const selected = reviewedItems(data, { results: [] })
  for (const oldPair of previous.pairs.filter((p) => p.question)) {
    const pair = data.pairs.find((p) => p.key === oldPair.key)
    for (const oldItem of oldPair.items) {
      const accepted = reviewed.get(oldPair.key).find((i) => i.number === oldItem.number)
      if (accepted?.verification === 'self') continue
      const item = pair?.items.find((i) => i.number === oldItem.number)
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
      if (!pair || !same(item, oldItem) || !same(pair.question, oldPair.question) || pair.status !== oldPair.status
        || pair.handwritingChecked !== oldPair.handwritingChecked || pair.conflict !== oldPair.conflict
        || !same(data.contexts.find((c) => c.key === pair.key), previous.contexts.find((c) => c.key === oldPair.key))) {
        throw new Error(`旧审核题目或上下文已变化，需重新核对：${oldPair.key}:${oldItem.number}`)
      }
      selected.set(pair.key, selected.get(pair.key).flatMap((i) => i.number !== item.number ? [i] : accepted ? [accepted] : []))
    }
  }
  return selected
}
export async function verifyManifest(directory) {
  const manifest = await readJson(join(directory, 'manifest.json'))
  if (manifest.category !== 'prep-book' || !/^(?:abc|entrainez)-delf-b2-(?:co|ce)-[a-z0-9-]+$/u.test(manifest.id) || manifestFingerprint(manifest) !== manifest.fingerprint) throw new Error('备考书清单或指纹不符')
  for (const f of manifest.files) {
    if (!/^(?:pages\/[a-f0-9]{24}\.png|media\/[a-f0-9]{24}\.mp3)$/u.test(f.name)) throw new Error('内容文件路径无效')
    if (await fileHash(join(directory, f.name)) !== f.sha256) throw new Error('内容文件回读不符')
  }
  return manifest
}
