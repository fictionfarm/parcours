// A footer is evidence; an exercise number or a year in a copyright line is not.
export function footerNumbers(page) {
  return [...new Set(page.lines.filter((l) => l.bbox.y >= page.height * 0.86 && l.bbox.width > 0).flatMap((line) => {
    const text = line.text.trim()
    const number = /^(\d{1,3})$/u.exec(text)?.[1]
      ?? /[•·]\s*(\d{1,3})\s*$/u.exec(text)?.[1]
      ?? /^(\d{1,3})\s*[•·]\s*\p{L}/u.exec(text)?.[1]
    return number && Number(number) > 0 ? [Number(number)] : []
  }))]
}

// A supplied rule may be a list of page ranges: scanned books drop or repeat a page, which shifts the offset.
export function numberPages(input, suppliedRule) {
  const pages = structuredClone(input), issues = []
  for (const page of pages) page.observedPageNumbers = footerNumbers(page)
  let rules = Array.isArray(suppliedRule) ? suppliedRule : suppliedRule ? [suppliedRule] : []
  for (const rule of rules) if (!Number.isSafeInteger(rule.offset) || !Number.isSafeInteger(rule.validFromPdfPage) || rule.validFromPdfPage < 1 || !rule.evidence) throw new Error('页码规则需要 offset、validFromPdfPage 和 evidence')
  let rule = rules[0] ?? null
  if (!rule) {
    const votes = new Map()
    for (const p of pages.filter((p) => p.observedPageNumbers.length === 1)) {
      const offset = p.observedPageNumbers[0] - p.pdfPage
      votes.set(offset, [...(votes.get(offset) ?? []), p.pdfPage])
    }
    const sorted = [...votes].sort((a, b) => b[1].length - a[1].length), observations = [...votes.values()].flat().length
    if (sorted[0]?.[1].length >= 2 && sorted[0][1].length / observations >= 0.8) {
      const [offset, evidencePages] = sorted[0]
      rule = { offset, validFromPdfPage: Math.min(...evidencePages), validToPdfPage: Math.max(...evidencePages), evidence: 'footer-consensus', evidencePages }
      rules = [rule]
    }
  }
  const used = new Map()
  for (const p of pages) {
    const range = rules.find((r) => p.pdfPage >= r.validFromPdfPage && (!r.validToPdfPage || p.pdfPage <= r.validToPdfPage))
    const expected = range ? p.pdfPage + range.offset : null, observed = p.observedPageNumbers
    // A question number printed near the bottom is noise when the rule's page is also in the footer.
    const matches = expected !== null && observed.includes(expected)
    const conflict = !matches && (observed.length > 1 || expected !== null && observed.length === 1)
    p.page = conflict ? null : matches ? expected : observed[0] ?? (expected > 0 ? expected : null)
    p.pageEvidence = conflict ? 'conflict' : matches || observed.length === 1 ? 'footer' : p.page !== null ? 'offset' : 'unresolved'
    if (conflict) issues.push({ type: 'printed-page-conflict', pdfPage: p.pdfPage, observed, expected })
    if (p.page !== null) {
      if (used.has(p.page)) {
        const prior = used.get(p.page)
        issues.push({ type: 'duplicate-printed-page', page: p.page, pdfPages: [prior.pdfPage, p.pdfPage] })
        prior.page = null; prior.pageEvidence = 'duplicate'; p.page = null; p.pageEvidence = 'duplicate'
      } else used.set(p.page, p)
    }
  }
  const describe = (r) => `printed = pdfPage ${r.offset < 0 ? '-' : '+'} ${Math.abs(r.offset)}`
  return { pages, issues, printedPageOffset: rule && (rules.length > 1
    ? { ...rule, ranges: rules, rule: rules.map((r) => `${describe(r)}（PDF ${r.validFromPdfPage}–${r.validToPdfPage ?? '末页'}）`).join('；') }
    : { ...rule, rule: describe(rule) }) }
}
