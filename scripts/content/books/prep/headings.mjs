export function activityHeader(text) {
  const match = /^(?:[•*>→]\s*)?activit[eé](?=\s|\d|$)\s*(?:n[°ºo]?\s*)?(?:(\d+)\b)?\s*[:.\-–]?\s*(.*)$/iu.exec(text.trim())
  return match ? { number: match[1] ? String(Number(match[1])) : null, trailing: match[2] } : null
}
export const lineLocation = (event) => ({ role: event.page.role, pdfPage: event.page.pdfPage, lineId: event.line.id, column: event.line.column ?? 'single', image: event.page.image })

// Only immediate, numbered neighbours in the same uninterrupted section can prove n.
export function resolveActivityNumbers(events) {
  const inferred = [], pending = []
  const groups = new Map()
  for (const event of events.filter((e) => e.header && e.active && !e.override?.resume)) {
    const list = groups.get(event.run) ?? []; list.push(event); groups.set(event.run, list)
  }
  for (const group of groups.values()) {
    const observed = group.map((e) => e.header.number === null ? null : Number(e.header.number))
    for (let i = 0; i < group.length; i++) {
      const e = group[i], n = observed[i], before = observed[i - 1], after = observed[i + 1]
      e.number = e.header.number
      if (!e.override?.activity && before !== null && after !== null && Number.isSafeInteger(before) && after === before + 2 && (n === null || n <= before || n >= after)) {
        e.number = String(before + 1); e.inferred = true
        inferred.push({ ...lineLocation(e), number: e.number, observed: e.header.number, previous: before, next: after, previousLineId: group[i - 1].line.id, nextLineId: group[i + 1].line.id, reason: n === null ? 'missing-number' : 'non-increasing-number' })
      } else if (n === null) pending.push({ ...lineLocation(e), reason: 'ambiguous-missing-number', previous: before ?? null, next: after ?? null })
      if (e.header.trailing && !e.override?.activity) pending.push({ ...lineLocation(e), reason: 'heading-trailing-text', number: e.number })
    }
    for (let i = 1; i < group.length; i++) {
      const before = group[i - 1], e = group[i]
      if (before.number === null || e.number === null) continue
      const delta = Number(e.number) - Number(before.number)
      const missing = delta > 1 ? Array.from({ length: Math.min(delta - 1, 1000) }, (_, n) => Number(before.number) + n + 1) : []
      if (delta > 1 || delta <= 0) pending.push({ ...lineLocation(e), reason: delta > 1 ? missing.length ? 'missing-activity-heading' : 'activity-order-jump' : 'non-increasing-activity', previous: before.number, next: e.number, previousLineId: before.line.id, previousPdfPage: before.page.pdfPage, previousColumn: before.line.column ?? 'single', missing: missing.length ? missing : undefined, observedElsewhere: missing.filter((n) => group.some((other) => Number(other.number) === n)) })
    }
  }
  return { inferred, pending }
}

export function correctPageText(pages, corrections = []) {
  const byId = new Map(pages.flatMap((p) => p.lines.map((l) => [l.id, l])))
  const seen = new Set()
  for (const c of corrections) {
    if (!byId.has(c.lineId) || seen.has(c.lineId) || typeof c.text !== 'string' || !c.text.trim() || typeof c.evidence !== 'string' || !c.evidence.trim()) throw new Error('textCorrections 需要唯一的现有 lineId、非空 text 和 evidence')
    seen.add(c.lineId)
  }
  const changes = new Map(corrections.map((c) => [c.lineId, c]))
  return pages.map((p) => ({ ...p, lines: p.lines.map((l) => {
    const c = changes.get(l.id)
    return c ? { ...l, originalText: l.text, text: c.text, textCorrection: { evidence: c.evidence } } : l
  }) }))
}
