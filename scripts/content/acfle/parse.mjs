import { JSDOM } from 'jsdom'
import { normalizeAnswer } from '../../../server/acfle/grade.mjs'

export const SUPPORTED = new Set(['H5P.Blanks', 'H5P.SingleChoiceSet', 'H5P.DragText'])

/** Existing jsdom dependency, inert fragments: no scripts, resources or network. */
export function plainText(html) {
  const fragment = JSDOM.fragment(String(html ?? ''))
  fragment.querySelectorAll('script,style,template,iframe,object').forEach((node) => node.remove())
  fragment.querySelectorAll('br').forEach((node) => node.replaceWith('\n'))
  fragment.querySelectorAll('p,div,li,h1,h2,h3,h4,tr,section').forEach((node) => node.append('\n'))
  // Keep NBSP / narrow NBSP as authored; collapse only ordinary layout whitespace.
  return fragment.textContent.normalize('NFC').replace(/[\t\r ]+/gu, ' ')
    .replace(/ *\n */gu, '\n').replace(/\n{3,}/gu, '\n\n').trim()
}

export function pageSlug(url) {
  const parsed = new URL(url)
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('无效的来源 URL')
  const slug = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).at(-1) ?? '')
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(slug)) throw new Error('无效的页面 slug')
  return slug
}

export function parseGaps(html, kind = 'blank') {
  const text = plainText(html), answers = [], hints = []
  if ((text.match(/\*/gu)?.length ?? 0) % 2) throw new Error('未闭合的 H5P 空位标记')
  const prompt = text.replace(/\*([^*]*)\*/gu, (_match, marked) => {
    // H5P supports answer:tip. DragText's slash is literal, not alternatives.
    const colon = marked.indexOf(':')
    const raw = colon < 0 ? marked : marked.slice(0, colon)
    const alternatives = (kind === 'blank' ? raw.split('/') : [raw]).map((a) => a.trim())
    if (alternatives.some((a) => !a)) throw new Error('H5P 空位缺少答案')
    answers.push([...new Map(alternatives.map((a) => [normalizeAnswer(a), a])).values()])
    hints.push(colon < 0 ? null : marked.slice(colon + 1).trim())
    return `{{${answers.length}}}`
  })
  if (!answers.length) throw new Error('H5P 题目没有空位')
  return { kind, prompt, blanks: answers.length, answers, hints, choices: kind === 'drag' ? answers.map((a) => a[0]) : [] }
}

/** Keep each H5P questions[] / choices[] entry and each DragText task intact. */
export function parsePage(page, { level = null, levelEvidence = [], topic = null } = {}) {
  const slug = pageSlug(page.url), title = plainText(page.title).replace(/\s*[–—-]\s*AC-FLE\s*$/iu, '')
  const sourceRef = { kind: 'acfle', id: slug, label: `ac-fle · ${title}` }
  const items = [], skipped = [], rejected = []
  let sequence = 0
  for (const [h5pIndex, h5p] of (page.h5p ?? []).entries()) {
    const library = h5p.library?.split(' ')[0]
    if (!SUPPORTED.has(library)) { skipped.push({ slug, h5pIndex, library: h5p.library, reason: '本阶段不收此题型' }); continue }
    const content = typeof h5p.content === 'string' ? JSON.parse(h5p.content) : h5p.content
    if (!content || typeof content !== 'object') throw new Error(`${slug}: H5P content 无效`)
    const baseInstruction = plainText(content.text ?? content.taskDescription ?? h5p.title ?? '')
    const rows = library === 'H5P.SingleChoiceSet' ? content.choices : library === 'H5P.Blanks' ? content.questions : [content.textField]
    if (!Array.isArray(rows) || !rows.length) throw new Error(`${slug}: 缺少 H5P 题目数组`)
    let sectionInstruction = ''
    for (const [questionIndex, row] of rows.entries()) {
      sequence++
      let parsed
      const text = plainText(library === 'H5P.SingleChoiceSet' ? row.question : row)
      const headings = text.split('\n').map((line) => line.trim()).filter((line) =>
        !line.includes('*') && /^(?:\d+[.)]\s*)?(?:dans (?:les|l[’'])\b|compléte[rz]|conjugue[rz]|précise[rz]|indique[rz]|choisisse[rz]|dites |dire |mettez |réécrivez |(?:l[’'])?adjectif.*\?)/iu.test(line))
      if (headings.length) sectionInstruction = headings.join('\n')
      const instruction = [...new Set([baseInstruction, sectionInstruction].filter(Boolean))].join('\n')
      const id = `acfle:${slug}:${sequence}`
      const origin = { id, sourceRef, url: page.url, h5pId: h5p.id ?? null, h5pIndex, questionIndex, library: h5p.library, h5pTitle: plainText(h5p.title), instruction, level, levelEvidence }
      try {
        if (library === 'H5P.SingleChoiceSet') {
          const choices = row.answers?.map(plainText)
          if (!choices || choices.length < 2 || choices.some((a) => !a) || !plainText(row.question)) throw new Error('单选题不完整')
          parsed = { kind: 'choice', prompt: plainText(row.question), blanks: 0, answers: [[choices[0]]], choices, correctChoiceIndex: 0 }
        } else parsed = parseGaps(row, library === 'H5P.Blanks' ? 'blank' : 'drag')
      } catch (error) {
        rejected.push({ ...origin, reason: error.message, original: row })
        continue
      }
      items.push({ id, ...parsed, instruction, sourceRef, sources: [origin], accuracy: 'original', blindCheck: { status: 'pending' }, level, topic: topic ?? title })
    }
  }
  return { slug, title, items, skipped, rejected, attempted: sequence }
}

const sentenceKey = (text) => normalizeAnswer(text.replace(/^\s*\d+\s*[.)-]\s*/gmu, '').replace(/_{2,}|\{\{\d+\}\}/gu, '␣'))
const answerKey = (item) => JSON.stringify(item.answers.map((answers) => [...new Set(answers.map(normalizeAnswer))].sort()))

/** Identical sentence + answer task across pages: one item, all source locators. */
export function deduplicate(items) {
  const seen = new Map(), tasks = new Map(), conflicts = [], result = []
  for (const item of items) {
    // Blank and drag share the same fill task. Choice identification tasks remain distinct.
    // A short stem like "Une ___" with different offered words is NOT the same question.
    const choices = item.kind === 'choice' ? JSON.stringify(item.choices.map(normalizeAnswer).sort()) : ''
    const task = `${item.kind === 'choice' ? 'choice' : 'gap'}:${sentenceKey(item.prompt)}:${choices}`
    const key = `${task}:${answerKey(item)}`
    const previous = seen.get(key)
    if (previous) { previous.sources.push(...structuredClone(item.sources)); continue }
    const copy = structuredClone(item), variant = tasks.get(task)
    if (variant) {
      // Keep both versions, never union contradictory source answers. Exclude
      // them from automatic candidates until the reviewer resolves the ambiguity.
      conflicts.push({ id: item.id, otherId: variant.id, reason: '同一题面与选项的答案不同，两份保留、隔离候选待审', sources: item.sources, answers: item.answers })
      for (const version of [variant, copy]) {
        version.reviewIssues ??= []
        if (!version.reviewIssues.includes('duplicate-answer-conflict')) version.reviewIssues.push('duplicate-answer-conflict')
      }
    }
    seen.set(key, copy); tasks.set(task, copy); result.push(copy)
  }
  return { items: result, conflicts, removed: items.length - result.length }
}
