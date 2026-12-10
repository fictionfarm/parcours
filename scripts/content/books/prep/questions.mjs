// Question parsing only sees question lines. Answer counts never enter this module.
const normal = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const openPrompt = (text) => /complet|notez|repondez|justifi|expliqu|relev|resum|citez|retrouv|renseigner|reformul|reperez|donnez|definiss|corrige/iu.test(normal(text))
const choicePrompt = (text) => /cochez|choisiss|bonne.s?.? reponse|affirmations? exact/iu.test(text)
const judgementPrompt = (text) => /\bvrai\b/iu.test(text) && /\bfaux\b/iu.test(text)
const box = /^[□☐☑■•○◯▪-]\s*/u
const judgementLabel = (text) => /vrai|faux|on\s+ne\s+sait\s+pas|nsp/iu.test(text) && !text.replace(/on\s+ne\s+sait\s+pas|vrai|faux|nsp/giu, '').replace(/[\s/□☐•○O_–-]/gu, '')

export function questionMarker(text) {
  const match = /^(\d{1,2})\s*([•.)-])\s*(.*)$/u.exec(text.trim())
  return match && Number(match[1]) > 0 ? { number: String(Number(match[1])), style: match[2], body: match[3] } : null
}
const letterMarker = (text) => {
  const match = /^([a-z])[.):]\s*(.*)$/iu.exec(text.trim())
  return match ? { number: match[1].toLowerCase(), body: match[2] } : null
}

export function increasingMarkers(markers) {
  let previous = 0
  const accepted = [], issues = []
  for (const marker of markers) {
    const value = /^\d+$/u.test(marker.number) ? Number(marker.number) : marker.number.charCodeAt(0) - 96
    if (value <= previous) {
      issues.push({ reason: 'non-increasing-item', lineId: marker.line.id, number: marker.number })
      continue
    }
    if (value !== previous + 1) issues.push({ reason: 'missing-item-marker', lineId: marker.line.id, previous: String(previous), number: marker.number })
    accepted.push(marker); previous = value
  }
  return { accepted, issues }
}

function chunksFrom(lines, markers) {
  return markers.map((marker, index) => ({ number: marker.number, lines: lines.slice(marker.index, markers[index + 1]?.index ?? lines.length) }))
}

function letterSubitems(lines, instruction) {
  const markers = lines.map((line, index) => ({ ...letterMarker(line.text), line, index })).filter((m) => m.number)
  if (!markers.length) return null
  const sequence = increasingMarkers(markers)
  const firstRow = markers[0].line
  const headers = lines.filter((l) => judgementLabel(l.text) && l.pdfPage === firstRow.pdfPage && l.bbox.y < firstRow.bbox.y)
  const table = /vrai\s*(?:\/|ou)\s*faux/iu.test(instruction) || judgementPrompt(headers.map((l) => l.text).join(' '))
  const childChoices = chunksFrom(lines, markers).some((c) => c.lines.slice(1).filter((l) => box.test(l.text.trim()) || judgementLabel(l.text)).length >= 2)
  const explicitTasks = !choicePrompt(instruction) && markers.every((m) => /\?|\.{3}|…|_{2}/u.test(m.body) || openPrompt(m.body) || /^(?:quels?|quelles?|comment|pourquoi|quand|ou|combien|que)\b/iu.test(normal(m.body)))
  const fillInstruction = /complet|notez|relev|renseigner|citez|expliqu|retrouv|reformul|reperez|donnez|definiss|corrige/iu.test(normal(instruction))
  const blanks = fillInstruction && (!choicePrompt(instruction) || /complet/iu.test(normal(instruction))) && !markers.some((m) => box.test(m.body))
  if (!table && !childChoices && (!explicitTasks && !blanks || markers.length < 2)) return null
  if (sequence.issues.length) return { chunks: [], issues: sequence.issues, ambiguous: true }
  return { chunks: chunksFrom(lines, markers), issues: [], table: table && !childChoices }
}

// Unnumbered table rows need geometric evidence. Wrapped lines stay in their row.
export function judgementRows(lines) {
  const headers = lines.filter((l) => judgementLabel(l.text))
  if (!judgementPrompt(headers.map((l) => l.text).join(' '))) return []
  const first = headers[0], sameRow = headers.filter((l) => l.pdfPage === first.pdfPage && Math.abs(l.bbox.y - first.bbox.y) < first.bbox.height)
  if (sameRow.length !== headers.length || !judgementPrompt(sameRow.map((l) => l.text).join(' '))) return []
  const edge = Math.min(...sameRow.map((l) => l.bbox.x))
  const body = lines.filter((l) => l.pdfPage === first.pdfPage && l.bbox.y > first.bbox.y + first.bbox.height && l.bbox.x + l.bbox.width < edge && !judgementLabel(l.text) && !/^justification/iu.test(l.text.trim()))
  if (body.length < 2) return []
  const left = Math.min(...body.map((l) => l.bbox.x)), rows = []
  for (const line of [...body].sort((a, b) => a.bbox.y - b.bbox.y)) {
    const previous = rows.at(-1)?.at(-1)
    if (!previous || line.bbox.x <= left + line.bbox.height * 0.5 && line.bbox.y - previous.bbox.y > previous.bbox.height * 1.25) rows.push([line])
    else rows.at(-1).push(line)
  }
  return rows.length >= 2 ? rows : []
}

function optionsIn(lines, allowBoxes) {
  const result = []
  for (const line of lines) {
    // Also allow the first option to share the numbered question's line.
    const text = questionMarker(line.text)?.body ?? line.text
    const markers = [...text.matchAll(/(?:^|\s)([a-z])[.)]\s*([^\n]*?)(?=\s+[a-z][.)]\s+|$)/giu)]
    if (markers.length) result.push(...markers.map((m) => ({ value: m[1].toUpperCase(), text: m[2].trim() })))
    else {
      const bare = /^([A-Z])\s+(\S.*)$/u.exec(text.trim())
      if (bare) result.push({ value: bare[1], text: bare[2] })
    }
  }
  if (!result.length && allowBoxes) {
    const rows = lines.filter((l) => box.test(l.text.trim()))
    if (rows.length >= 2) return rows.map((line, index) => ({ value: String.fromCharCode(65 + index), text: line.text.trim().replace(box, '') }))
  }
  return result
}

function item(chunk, instruction, forcedType, issues = []) {
  const text = chunk.lines.map((l) => l.text).join('\n'), full = `${instruction}\n${text}`
  const options = optionsIn(chunk.lines, choicePrompt(full))
  const distinct = [...new Set(options.map((o) => o.value))]
  const hasJudgement = judgementPrompt(text) || judgementPrompt(instruction)
  const multi = /ou\s+les|la\s*\(les\)|plusieurs|les\s+(?:bonnes|affirmations.*exactes)/iu.test(full)
  const type = forcedType ?? (hasJudgement ? 'judgement' : distinct.length >= 2 ? multi ? 'multi' : 'choice' : openPrompt(full) ? 'open' : 'other')
  return { number: chunk.number, unnumbered: chunk.unnumbered, text, type,
    options: type === 'judgement' ? ['Vrai', 'Faux', ...(/on\s+ne\s+sait\s+pas|\bNSP\b/iu.test(full) ? ['On ne sait pas'] : [])] : ['choice', 'multi'].includes(type) ? distinct : [],
    optionText: ['choice', 'multi'].includes(type) ? options : [],
    uncertain: issues.length > 0 || chunk.lines.some((l) => l.uncertain), lineIds: chunk.lines.map((l) => l.id), issues }
}

export function questionItems(lines, instruction = '') {
  if (!lines.some((line) => line.text.trim())) return []
  const candidates = lines.map((line, index) => ({ ...questionMarker(line.text), line, index })).filter((m) => m.number)
  const firstBullet = candidates.find((m) => m.style === '•')
  const numeric = firstBullet?.number === '1' ? candidates.filter((m) => m.index >= firstBullet.index) : candidates
  const primary = [], nestedIds = new Set()
  let tableParent = null
  for (const marker of numeric) {
    const previous = primary.at(-1)
    const context = previous ? lines.slice(previous.index, marker.index).map((l) => l.text).join('\n') : ''
    const indented = previous && marker.line.pdfPage === previous.line.pdfPage && marker.line.bbox.x > previous.line.bbox.x + previous.line.bbox.height * 0.4
    const tableRow = previous && marker.style === '.' && judgementPrompt(context)
      && (tableParent === previous && (previous.style === '•' || indented) || Number(marker.number) === 1 && (previous.style === '•' || indented))
    if (tableRow) { nestedIds.add(marker.line.id); tableParent = previous }
    else { primary.push(marker); tableParent = null }
  }
  const sequence = increasingMarkers(primary)
  const first = primary[0]?.index ?? lines.length
  const preamble = lines.slice(0, first).map((l) => l.text).filter((t) => choicePrompt(t) || openPrompt(t) || judgementLabel(t)).join('\n')
  const context = [instruction, preamble].filter(Boolean).join('\n')
  if (!primary.length) {
    const letters = letterSubitems(lines, context)
    if (letters?.chunks.length) return letters.chunks.map((c) => item(c, context, letters.table ? 'judgement' : undefined))
    const rows = judgementRows(lines)
    if (rows.length) return rows.map((row, i) => item({ number: String(i + 1), lines: row }, context + '\n' + lines.filter((l) => judgementLabel(l.text)).map((l) => l.text).join(' '), 'judgement'))
    return [item({ number: '1', lines, unnumbered: true }, context, letters?.ambiguous ? 'open' : undefined, letters?.issues)]
  }
  const chunks = chunksFrom(lines, sequence.accepted)
  return chunks.flatMap((chunk) => {
    const text = chunk.lines.map((l) => l.text).join('\n')
    const nested = chunk.lines.slice(1).map((line, i) => ({ ...questionMarker(line.text), line, index: i + 1 })).filter((m) => nestedIds.has(m.line.id))
    if (nested.length) {
      const ordered = increasingMarkers(nested)
      return chunksFrom(chunk.lines, ordered.accepted).map((c) => item({ ...c, number: `${chunk.number}.${c.number}` }, text.split('\n').filter((t) => judgementLabel(t) || judgementPrompt(t)).join('\n'), 'judgement', [...sequence.issues, ...ordered.issues]))
    }
    const localInstruction = [context, questionMarker(chunk.lines[0].text)?.body ?? '', ...chunk.lines.slice(1).filter((l) => judgementLabel(l.text)).map((l) => l.text)].join('\n')
    const subLines = [{ ...chunk.lines[0], text: questionMarker(chunk.lines[0].text)?.body ?? chunk.lines[0].text }, ...chunk.lines.slice(1)]
    const letters = letterSubitems(subLines, localInstruction)
    if (letters?.chunks.length) return letters.chunks.map((c) => item({ ...c, number: `${chunk.number}.${c.number}` }, localInstruction, letters.table ? 'judgement' : openPrompt(localInstruction) && !choicePrompt(localInstruction) ? 'open' : undefined, sequence.issues))
    const rows = judgementRows(chunk.lines)
    if (rows.length) return rows.map((row, i) => item({ number: `${chunk.number}.${i + 1}`, lines: row }, localInstruction, 'judgement', sequence.issues))
    return [item(chunk, context, letters?.ambiguous ? 'open' : undefined, [...sequence.issues, ...(letters?.issues ?? [])])]
  })
}
