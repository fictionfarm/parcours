import { join } from 'node:path'
import { verifiedAcfle } from '../../../server/acfle/verification.mjs'
import { validateItems, itemFingerprint, corpusFingerprint, readCorpus, readJson, json, digest, privateOutput, writeNewDirectory, rebindMap } from './check-data.mjs'
import { checkedItems, reusableBlind } from './blind.mjs'

function validateDecision(decision, item) {
  if (!item || decision.id !== item.id || decision.itemFingerprint !== itemFingerprint(item) || !['agree', 'correct', 'omit'].includes(decision.decision)
    || typeof decision.reason !== 'string' || !decision.reason.trim() || typeof decision.evidence !== 'string' || !decision.evidence.trim()
    || decision.reviewedBy !== 'Claude' || typeof decision.reviewedAt !== 'string' || !Number.isFinite(Date.parse(decision.reviewedAt))) throw new Error('审核题号、指纹、结论、审核人或依据无效')
  if (decision.decision === 'correct') {
    validateItems([{ ...item, answers: decision.answers }])
    if (item.kind === 'drag' && decision.answers.some((alternatives) => alternatives.some((a) => !item.choices.includes(a)))) throw new Error('拖词改答必须使用已有词池')
  } else if (decision.answers !== undefined) throw new Error('仅 correct 结论允许指定答案')
}

/** This file is independently authored by Claude, never derived from the model. */
export function applyDecisions(items, file) {
  for (const item of items) if (item.review) validateDecision(item.review, item)
  if (!file) return structuredClone(items)
  if (file.schemaVersion !== 1 || file.sourceFingerprint !== corpusFingerprint(items) || !Array.isArray(file.decisions)) throw new Error('人工结论文件与当前题库不符')
  const lookup = new Map(items.map((item) => [item.id, item])), reviews = new Map()
  for (const decision of file.decisions) {
    if (reviews.has(decision.id)) throw new Error('人工结论含重复题号')
    validateDecision(decision, lookup.get(decision.id)); reviews.set(decision.id, decision)
  }
  return items.map((original) => {
    const item = structuredClone(original), review = reviews.get(item.id)
    if (!review) return item
    item.sourceAnswers = structuredClone(item.sourceAnswers ?? item.answers)
    item.answers = structuredClone(review.decision === 'correct' ? review.answers : item.sourceAnswers)
    item.review = structuredClone(review)
    if (item.kind === 'choice') item.correctChoiceIndex = item.choices.indexOf(item.answers[0][0])
    return item
  })
}

export function preserveChecks(items, previous) {
  const lookup = new Map(previous.map((item) => [item.id, item]))
  let blind = 0, reviews = 0
  const preserved = items.map((item) => {
    const old = lookup.get(item.id)
    if (!old || itemFingerprint(old) !== itemFingerprint(item)) return item
    const copy = structuredClone(item)
    if (reusableBlind(old)) { copy.blindCheck = structuredClone(old.blindCheck); blind++ }
    if (old.review) {
      validateDecision(old.review, item)
      const reviewed = applyDecisions([copy], { schemaVersion: 1, sourceFingerprint: corpusFingerprint([copy]), decisions: [old.review] })[0]
      reviews++; return reviewed
    }
    return copy
  })
  return { items: preserved, statistics: { blind, reviews } }
}

export function reviewDocument(data, items) {
  return { schemaVersion: 1, sourceFingerprint: data.fingerprint,
    counts: Object.fromEntries(['pending', 'agree', 'disagree', 'accent', 'unclear'].map((status) => [status, items.filter((i) => (i.blindCheck?.status ?? 'pending') === status).length])),
    items: items.filter((item) => !verifiedAcfle(item)).map((item) => ({ id: item.id, itemFingerprint: itemFingerprint(item),
      status: item.blindCheck?.status ?? 'pending', kind: item.kind, instruction: item.instruction, prompt: item.prompt,
      choices: item.choices ?? [], expected: item.sourceAnswers ?? item.answers,
      model: item.blindCheck ?? null, review: item.review ?? null, sourceRef: item.sourceRef, sources: item.sources ?? [] })) }
}

export async function review({ from, results, to }) {
  const output = await privateOutput(to, [from, results].filter(Boolean)), data = await readCorpus(from)
  const items = await checkedItems(data, results), audit = reviewDocument(data, items)
  await writeNewDirectory(output, {
    'review.json': audit, 'exercises.json': items,
    'decisions-template.json': { schemaVersion: 1, sourceFingerprint: data.fingerprint, decisions: [] },
  })
  return { output, counts: audit.counts, reviewItems: audit.items.length }
}

export async function buildBank({ from, results, decisions, candidates, to }) {
  const output = await privateOutput(to, [from, results, decisions, candidates].filter(Boolean)), data = await readCorpus(from)
  const previous = applyDecisions(await checkedItems(data, results), data.decisions)
  const items = applyDecisions(previous, decisions ? await readJson(decisions) : null)
  const raw = json(items), exercisesSha256 = digest(raw), audit = reviewDocument(data, items)
  const candidateData = candidates ? await readJson(candidates) : data.candidates
  if (candidateData && candidateData.exercisesSha256 !== digest(data.raw)) throw new Error('候选文件与输入题库不符')
  const files = { 'exercises.json': raw,
    'manifest.json': { ...data.manifest, exercisesSha256, blindCheck: { status: audit.counts.pending ? 'partial' : 'complete', counts: audit.counts },
      verification: { sourceFingerprint: data.fingerprint, eligible: items.filter(verifiedAcfle).length, reviewed: items.filter((i) => i.review).length } },
    'review.json': audit,
    'decisions.json': { schemaVersion: 1, sourceFingerprint: data.fingerprint, decisions: items.filter((i) => i.review).map((i) => i.review) },
    'report.md': `# ac-fle 核对建库\n\n共 ${items.length} 道，可用于练习 ${items.filter(verifiedAcfle).length} 道，待处理 ${audit.items.length} 道。\n` }
  if (data.map) files['unit-map.json'] = rebindMap(data.map, data, items, raw)
  if (candidateData) files['unit-candidates.json'] = { ...candidateData, exercisesSha256 }
  await writeNewDirectory(join(output, 'acfle'), files)
  const saved = await readCorpus(join(output, 'acfle'))
  if (saved.raw !== raw) throw new Error('建库回读不一致')
  return { output: saved.directory, items: items.length, eligible: items.filter(verifiedAcfle).length, counts: audit.counts }
}
