import { createHash } from 'node:crypto'

export const normalize = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/gu, "'").toLowerCase()
export const SECTIONS = ['co', 'ce', 'pe', 'po']
export function examIdentity(id) {
  const match = /^(delf-(a1-1|a1|a2|b1|b2)|dalf-(c1|c2))-/u.exec(id)
  return match ? { level: (match[2] ?? match[3]).replace('a1-1', 'a1.1').toUpperCase(), audience: /-(junior|prim|pro)(?:-|$)/u.exec(id)?.[1] ?? 'tp' } : null
}
const trim = (line) => line.replace(/[➊-➓❶-❿①-⑩]/gu, (c) => String(c.codePointAt(0) - (c >= '➊' ? 10121 : c >= '❶' ? 10101 : 9311)) + '. ').trim().replace(/^[>\u0084■▪●►]+\s*/u, '')
export function sectionHeading(line) {
  const text = normalize(trim(line)).replace(/^(?:version scolaire et junior|(?:delf|dalf) [abc][12](?:\.1)?(?: tout public)?\s*[–—-])\s*/u, '').replace(/^(?:partie\s*)?(?:[1-4]\s*)*[.)\-–:]?\s*(?:\((?:co|ce|pe|po)\)\s*)?/u, '')
  const patterns = { co: /^comprehension\s+(?:de\s+l'oral|orale)\b/u, ce: /^comprehension\s+(?:des\s+ecrits|de\s+l'ecrit|ecrite)\b/u, pe: /^production\s+ecrite\b/u, po: /^production\s+orale\b/u }
  const compact = text.replace(/\s+/gu, '')
  return SECTIONS.find((key) => patterns[key].test(text) || ({ co: /^comprehension(?:del'oral|orale)/u, ce: /^comprehension(?:desecrits|del'ecrit|ecrite)/u, pe: /^productionecrite/u, po: /^productionorale/u }[key]).test(compact))
}
export function classifyFile(name, text = '') {
  const n = normalize(name), t = normalize(text), compact = t.replace(/\s+/gu, '')
  if (/\.mp3$/u.test(n)) return 'audio'
  if (/\.(wma|m4a)$/u.test(n)) return 'superseded-audio'
  if (!/\.pdf$/u.test(n)) return 'unknown'
  // Use page headers before the filename. A bound PDF can change purpose.
  const header = t.split('\n').slice(0, 8).join(' ').replace(/\s+/gu, '')
  if (/reserveauxcorrecteurs|reserveaucorrecteur|corrige(?:set|et)?bareme/u.test(header) || t.split('\n').slice(0, 8).some((s) => /^corriges?$/u.test(s.trim()))) return 'answer'
  if (/reserveaucandidat|documentcandidat|livretcandidat/u.test(header)) return 'candidate'
  if (/reserveauxsurveillants/u.test(header)) return 'supervisor'
  if (/reserveauxexaminateurs/u.test(header)) return 'examiner'
  if (/^(?:\s|\u0084)*(?:transcriptions?)(?:\s|$)/u.test(t) || /transcriptiondes(?:documents|enregistrements)/u.test(header)) return 'transcript'
  if (/grille|descripteur/u.test(n)) return 'rubric'
  if (/corrig|corige|correct|(?:_|-)corr(?:\.|_|-)/u.test(n)) return 'answer'
  if (/transcri/u.test(n)) return 'transcript'
  if (/surveill/u.test(n)) return 'supervisor'
  if (/examinat/u.test(n)) return 'examiner'
  if (/candidat|(?:_|-)cand(?:\.|_|-)/u.test(n)) return 'candidate'
  if (/codecandidat|nom:prenom:/u.test(compact)) return 'candidate'
  // Explicit exercise filenames, not arbitrary filenames mentioning a level.
  if (/(?:-|_)(?:co|ce|pe|po)(?:exercice|[._-])/u.test(n) && !/corr|transcri/u.test(n)) return 'candidate'
  return 'unknown'
}
export const itemId = (exam, section, exercise, number) => `ex-${createHash('sha256').update(JSON.stringify([exam, section, String(exercise), String(number)])).digest('hex').slice(0, 32)}`
const numeric = (v) => Number(v.replace(',', '.'))
const points = (line) => [...line.matchAll(/(\d+(?:[.,]\d+)?)\s*points?\b/giu)].map((m) => numeric(m[1]))
const clean = (text) => text.split('\n').flatMap((s) => /^\s*\d{1,2}(?:\s+\d{1,2})+\s*$/u.test(s) ? s.trim().split(/\s+/u) : [s]).flatMap((s) => /^(?:Image|Dessin|Dialogue)\s/iu.test(s.trim()) ? s.split(/\s+(?=(?:Image|Dessin|Dialogue)\s+(?:n[°º]\s*)?[A-Z0-9]+\b)/iu) : [s]).map(trim).filter((s) => s && (sectionHeading(s) || !/^(?:Page\s+\d|DELF\b|DALF\b|DOCUMENT R[EÉ]SERV[EÉ]|D O C U M E N T|SUJET[_ ]|S u j e t)/iu.test(s)) && !/^\d[^\s]*[&#][^\s]*$/u.test(s))

/** Split the text even when two sections share one physical page; images stay original. */
export function locateSections(pages) {
  const result = Object.fromEntries(SECTIONS.map((key) => [key, []]))
  let current
  for (const page of pages) {
    const lines = clean(page.text), headings = lines.map((line, index) => ({ section: sectionHeading(line), index })).filter((h) => h.section)
    const kinds = new Set(headings.map((h) => h.section))
    if (kinds.size > 1 && (kinds.size > 2 || headings.length === lines.length || /nature des epreuves|note (?:sur|totale)|seuil de reussite/u.test(normalize(page.text)))) { current = undefined; continue }
    let start = 0
    const add = (end) => { if (current && end > start) result[current].push({ ...page, text: lines.slice(start, end).join('\n') }) }
    for (const heading of headings) {
      if (heading.section !== current) { add(heading.index); start = heading.index; current = heading.section }
    }
    add(lines.length)
  }
  return result
}

function exercises(pages, section) {
  const entries = pages.flatMap((page) => clean(page.text).map((text) => ({ text, page: { file: page.file, number: page.number, image: page.image ?? null } })))
  const hasExercise = entries.some(({ text }) => /^exercice\s*\d/iu.test(text))
  const hasParts = entries.some(({ text }) => /^(?:premiere|seconde|deuxieme)\s+partie/u.test(normalize(text)))
  const result = []; let current, part
  const begin = (number, total, page, line) => {
    current = { number, total, page, lines: [], reference: line }; result.push(current)
  }
  for (const { text: line, page } of entries) {
    const ex = /^exercice\s*(\d+)\b(.*)/iu.exec(line)
    const p = /^(premiere|seconde|deuxieme)\s+partie\b(.*)/u.exec(normalize(line))
    const doc = /^document\s*(\d+)\s*[:.-]?\s*(.*)/iu.exec(line)
    if (ex) { begin(ex[1], points(ex[2])[0] ?? null, page, line); if (/par\s+/iu.test(ex[2])) current.lines.push(ex[2]); continue }
    if (p && hasParts) { part = p[1] === 'premiere' ? '1' : '2'; begin(part, points(p[2])[0] ?? null, page, line); continue }
    if (doc && !hasExercise && points(doc[2]).length) {
      if (part && current?.number === part && !current.lines.some((s) => /^\d+\s/u.test(s))) result.pop()
      begin(part ? `${part}-${doc[1]}` : doc[1], points(doc[2])[0], page, line); continue
    }
    if (sectionHeading(line)) continue
    if (!current && !hasExercise && !hasParts) begin('1', 25, page, '') // one unnumbered section questionnaire
    if (current) {
      if (current.total === null && !current.lines.some((s) => question(s)) && /^\d+(?:[.,]\d+)?\s*points?$/iu.test(line)) current.total = points(line)[0]
      else current.lines.push(line)
    }
  }
  // An empty or unlocated section is not an invented exercise.
  return result.filter((e) => e.lines.length && (hasExercise || hasParts || e.lines.some((s) => question(s)))).map((e) => ({ ...e, section }))
}
const question = (line) => /^(\d{1,2})\s*(?:[.)°]\s*|\s+|$)(.*)$/u.exec(line)
const imageQuestion = (line) => /^(?:image|dessin|dialogue)\s*(?:n[°º]\s*)?([A-Z]|\d{1,2})\s*[:.]?\s*(.*)$/iu.exec(line)
const letterRow = (line) => /^([A-H])\.\s+(.+)$/u.exec(line)
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
const perResponse = (line) => {
  const m = /(\d+(?:[.,]\d+)?)\s*points?\s*(?:par|\/)\s*(?:bonne\s+)?r[eé]ponse|(?:chaque|par)\s+(?:bonne\s+)?r[eé]ponse\s*[:：]?\s*(\d+(?:[.,]\d+)?)\s*points?|每个答案\s*(\d+(?:[.,]\d+)?)\s*分/iu.exec(line)
  return m ? numeric(m[1] ?? m[2] ?? m[3]) : null
}
function answerItems(exam, section, exercise) {
  const rows = [], lines = exercise.lines
  // Only an exercise-level instruction applies to all rows, not a sub-question's rule.
  const intro = lines.slice(0, lines.findIndex((s) => question(s) && !/^\d+(?:[.,]\d+)?\s*points?\b/iu.test(s)) < 0 ? lines.length : lines.findIndex((s) => question(s) && !/^\d+(?:[.,]\d+)?\s*points?\b/iu.test(s)))
  const fixed = intro.map(perResponse).find((n) => n !== null) ?? null
  let row, tableHeader = ''
  for (const line of lines) {
    if (/^(?:oui\s+non|vrai\s+faux|(?:[A-H]\.\s+){2,})/iu.test(line)) tableHeader = line
    const image = imageQuestion(line), q = question(line)
    const numbered = q && (/[.)°]/u.test(line.slice(0, 4)) || !q[2] || points(line).length || Number(q[1]) === rows.length + 1) ? q : null
    const m = image ?? numbered ?? (lines.some((s) => /\([xX]\)|\bx\b/u.test(s)) ? letterRow(line) : null)
    if (m && !/^\d+(?:[.,]\d+)?\s*points?\b/iu.test(line)) {
      row = { number: m[1].toUpperCase(), chunks: m[2] ? [m[2]] : [], matching: Boolean(image), tableHeader }; rows.push(row)
    } else if (row) row.chunks.push(line)
  }
  return rows.map((row) => {
    const raw = row.chunks.join('\n')
    const ticks = /\([xX]\)|\[[xX]\]|[✘☒]|(?:^|\n)X\s/u.test(raw)
    const reference = (ticks && row.tableHeader ? `${row.tableHeader}\n${raw}` : raw).trim() // Preserve the official text, including marking instructions.
    const value = raw.replace(/\(?\d+(?:[.,]\d+)?\s*points?\)?\s*$/iu, '').trim()
    const placeholder = row.matching && /^(?:[x\s]{2,}|[-–—]+|aucun(?:e)?|neant)\s*$/iu.test(normalize(value))
    const pair = row.matching && /^(?:(?:situation|message|instruction|dessin|image|dialogue)\s*(?:n[°º]\s*)?)?([A-Z]|\d{1,2})[.\s]*$/iu.exec(value)
    const choice = /^([A-D])(?:\.|\)|\s*[-–:]|$)\s*/u.exec(value)
    const boolean = /^(vrai|faux|oui|non)\b/iu.exec(value)
    const justification = /justifi|reformulation|formulation|reponse coherente|reponses? possibles?|sinon aucun|totalite des points/iu.test(normalize(raw)) || Boolean(boolean && value.replace(/^(vrai|faux|oui|non)\s*[:.]?\s*/iu, '').trim())
    // Prefer the row's printed total. A later "1 point par réponse" is not its total.
    const explicit = row.chunks.filter((s) => perResponse(s) === null || points(s).length > 1).flatMap(points)
    const product = /\b(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(?:points?)?/iu.exec(raw)
    const score = placeholder ? 0 : product ? numeric(product[1]) * numeric(product[2]) : explicit[0] !== undefined && points(row.chunks[0] ?? '').length === 1 ? explicit[0] : explicit.at(-1) ?? fixed
    const type = ticks ? 'open' : row.matching && (pair || placeholder) ? 'matching' : choice && !justification ? 'choice' : boolean ? 'boolean' : 'open'
    const answer = type === 'matching' ? placeholder ? 'none' : pair[1].toUpperCase() : type === 'choice' ? choice[1] : type === 'boolean' ? /^(vrai|oui)$/iu.test(boolean[1]) ? 'true' : 'false' : null
    return { itemId: itemId(exam, section, exercise.number, row.number), number: row.number, type, reference, answer, points: score,
      requiresJustification: Boolean(boolean && justification), auto: type !== 'open' && !justification && score !== null, options: [], placeholder }
  })
}
export function parseAnswerTable(exam, section, pages) {
  return exercises(pages, section).map((exercise) => ({ number: exercise.number, total: exercise.total, page: exercise.page, reference: exercise.lines.join('\n'), items: answerItems(exam, section, exercise) }))
}
export function candidateQuestions(pages, section) {
  return exercises(pages, section).map((exercise) => {
    const rows = []; let row
    for (const [index, line] of exercise.lines.entries()) {
      const number = question(line)
      const match = imageQuestion(line) ?? (number && (/^\d{1,2}\s*[.)]\s/u.test(line) || /points?\b|\?|\([a-z]{2}\)|\(\)|\[\s*\]/iu.test(line) || !number[2] || /points?\b|^A[ .([]/iu.test(exercise.lines[index + 1] ?? '') || Number(number[1]) === (Number(row?.number ?? 0) + 1)) ? number : null)
      if (match && !/^\d+(?:[.,]\d+)?\s*points?\b/iu.test(line)) { row = { number: match[1].toUpperCase(), text: match[2] }; rows.push(row) }
      if (row && !match) row.text += `\n${line}`
    }
    return { number: exercise.number, total: exercise.total, page: exercise.page, rows, text: exercise.lines.join('\n') }
  })
}

/** Read explicit, continuous option labels; a partial text layer is not evidence. */
export function candidateChoiceLetters(text = '') {
  // Lettered open sub-questions have writing lines, not selectable options.
  if (/_{3,}|\.{8,}/u.test(text)) return []
  const found = [...text.matchAll(/(?:^|\s)([A-Ha-h])\s*(?:[.)]|\[\s*\]|\(\s*\)|[□☐])(?=\s|$)/gu)].map((m) => m[1].toUpperCase())
  const letters = [...new Set(found)].sort()
  return letters.length >= 2 && letters.every((v, i) => v.charCodeAt(0) === 65 + i) ? letters : []
}

/** Candidate labels win; otherwise only explicit binary judgements shrink A–C. */
export function choiceOptions(items, candidateText = '') {
  const printed = candidateChoiceLetters(candidateText)
  if (printed.length) return printed
  const choices = items.filter((i) => i.type === 'choice')
  const judgements = choices.map((i) => /^([AB])\s*[.)–—:-]?\s*(oui|non|vrai|faux)\s*[.!]?\s*(?:\(?\d+(?:[.,]\d+)?\s*points?\)?)?\s*$/iu.exec(i.reference.trim()))
  const paired = choices.length > 0 && judgements.every((m, i) => m && m[1].toUpperCase() === choices[i].answer)
    && [['oui', 'non'], ['vrai', 'faux']].some((pair) => {
      const mapping = new Map(judgements.filter(Boolean).map((m) => [m[1].toUpperCase(), m[2].toLowerCase()]))
      return new Set(mapping.values()).size === mapping.size
        && judgements.every((m) => m && pair.includes(m[2].toLowerCase()) && mapping.get(m[1].toUpperCase()) === m[2].toLowerCase())
    })
  const maxLetter = paired ? 66 : Math.max(67, ...choices.map((i) => i.answer.charCodeAt(0)))
  return Array.from({ length: maxLetter - 64 }, (_, i) => String.fromCharCode(65 + i))
}

/** Eligibility is per exercise. A scanned candidate needs both official score checks. */
export function validateSection({ exam, section, answerPages, candidatePages, total = 25 }) {
  const table = parseAnswerTable(exam, section, answerPages), candidates = candidateQuestions(candidatePages, section), reasons = []
  const candidateScanned = candidatePages.some((p) => p.hasText === false), answerScanned = answerPages.some((p) => p.hasText === false)
  if (!candidatePages.length) reasons.push('未定位考生册分项页码')
  if (!answerPages.length) reasons.push('缺少可定位的官方答案页')
  if (answerScanned) reasons.push('本项答案页无文字层；本轮不识别')
  if (!table.length) reasons.push('未读出按练习编号排列的答案表')
  const totalsVerified = table.length > 0 && table.every((e) => e.total !== null) && table.reduce((sum, e) => sum + e.total, 0) === total && new Set(table.map((e) => e.number)).size === table.length
  if (!totalsVerified) reasons.push(`练习总分之和不等于分项满分 ${total} 或练习编号重复`)
  for (const ex of table) {
    const candidate = candidates.find((e) => e.number === ex.number), numbers = ex.items.map((i) => i.number)
    ex.page = candidate?.page ?? null
    ex.scoreVerified = ex.items.length > 0 && ex.total !== null && ex.items.every((i) => i.points !== null) && ex.items.reduce((sum, i) => sum + i.points, 0) === ex.total && new Set(numbers).size === numbers.length
    ex.reasons = []
    if (!ex.scoreVerified) ex.reasons.push('题分与练习总分不一致或分值缺失')
    if (!candidatePages.length) ex.reasons.push('未定位考生册分项页码')
    const skipCandidate = candidateScanned && (!candidate || candidatePages.every((p) => p.hasText === false))
    ex.candidateCheck = skipCandidate ? 'scanned' : 'numbers'
    if (!skipCandidate && (!same(numbers, candidate?.rows.map((r) => r.number) ?? []) || candidates.filter((e) => e.number === ex.number).length !== 1)) ex.reasons.push('考生册与答案题号不一致')
    if (answerScanned) ex.reasons.push('答案页无文字层')
    if (skipCandidate && !totalsVerified) ex.reasons.push('扫描考生册时须同时核对分项总分')
    if (table.filter((e) => e.number === ex.number).length !== 1) ex.reasons.push('答案练习编号重复')
    ex.autoEligible = !ex.reasons.length
    const pairs = ex.items.filter((i) => i.type === 'matching').map((i) => i.answer).filter((v) => v !== 'none')
    // A continuous range does not reveal which alternative is unused.
    const pairOptions = pairs.every((v) => /^\d+$/u.test(v)) ? Array.from({ length: Math.max(0, ...pairs.map(Number)) }, (_, i) => String(i + 1)) : Array.from({ length: Math.max(0, ...pairs.map((v) => v.charCodeAt(0) - 64)) }, (_, i) => String.fromCharCode(65 + i))
    for (const item of ex.items) {
      const row = candidate?.rows.find((r) => r.number === item.number)
      if (item.type === 'choice') item.options = choiceOptions(ex.items, row?.text)
      else if (item.type === 'matching') item.options = [...pairOptions, 'none']
      else if (item.type === 'boolean') {
        item.options = ['true', 'false']
        if (/justifi/iu.test(normalize(row?.text ?? ''))) { item.requiresJustification = true; item.auto = false }
      }
      item.auto = ex.autoEligible && item.auto
    }
    ex.autoCount = ex.items.filter((i) => i.auto).length
    ex.autoPoints = ex.items.filter((i) => i.auto).reduce((sum, i) => sum + i.points, 0)
    reasons.push(...ex.reasons.map((r) => `练习 ${ex.number} ${r}`))
  }
  if (table.filter((e) => e.autoEligible).reduce((n, e) => n + e.total, 0) > total) {
    reasons.push('已核对练习总分超过分项满分，不能选择性采信')
    for (const ex of table) { ex.autoEligible = false; ex.autoCount = 0; ex.autoPoints = 0; ex.reasons.push('已核对练习总分超过分项满分'); for (const item of ex.items) item.auto = false }
  }
  const items = table.flatMap((e) => e.items)
  return { exercises: table, totalsVerified, autoEligible: table.some((e) => e.autoEligible), scoreVerified: totalsVerified && table.every((e) => e.scoreVerified), reasons: [...new Set(reasons)],
    autoCount: items.filter((i) => i.auto).length, autoPoints: items.filter((i) => i.auto).reduce((s, i) => s + i.points, 0), total }
}
