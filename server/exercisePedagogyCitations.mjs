// Supply copyable, bounded excerpts so models need not count UTF-16 offsets.
// These are an index of the text, not a claim that a passage proves the answer.
function evidenceSpans(value) {
  const spans = []
  let start = 0
  while (start < value.length) {
    let end = Math.min(start + 100, value.length)
    if (end < value.length) {
      // Keep a surrogate pair together, then prefer a nearby word boundary.
      if (/[\uD800-\uDBFF]/u.test(value[end - 1])) end--
      const boundary = value.slice(start, end).search(/\s+\S*$/u)
      if (boundary >= 50) end = start + boundary
    }
    const quote = value.slice(start, end)
    if (quote.trim()) spans.push({ start, end, quote })
    start = end
  }
  return spans
}

/** Keep answer checking possible, but hide the generator's difficulty labels.
 * The host retains the full immutable candidate and compares demand afterwards.
 * This is not an answer-blind review: reference answers/explanations are visible.
 */
export function prepareExerciseAuditModelInput(candidates, protocolFeedback = []) {
  // One shared authored lesson per batch avoids repeating it five times. The
  // full lesson remains inside each immutable host hash for stale-review checks.
  const sharedLesson = candidates[0]?.unit.lessonContext
  return {
    ...(sharedLesson ? { lessonContext: structuredClone(sharedLesson) } : {}),
    candidates: candidates.map((candidate) => {
      const q = candidate.question
      return {
        questionId: candidate.questionId, candidateHash: candidate.candidateHash,
        unit: structuredClone(Object.fromEntries(Object.entries(candidate.unit).filter(([key]) => key !== 'lessonContext'))), answerUnit: candidate.answerUnit,
        ...(candidate.source ? { source: structuredClone(candidate.source) } : {}),
        question: { id: q.id, type: q.type, prompt: q.prompt, answer: q.answer,
          acceptableAnswers: [...q.acceptableAnswers], options: [...q.options], explanation: q.explanation },
        candidateSurfaces: candidate.candidateSurfaces.map(({ candidateIndex, answer, text }) => ({ candidateIndex, answer, text })),
        evidence: { prompt: evidenceSpans(q.prompt), answer: evidenceSpans(q.answer) },
      }
    }),
    protocolFeedback: protocolFeedback.map(({ id, candidateHash, code, reason }) => ({ id, candidateHash, code, reason })),
  }
}

// Model-provided quotes remain exact. A uniquely occurring quote lets the host
// calculate UTF-16 offsets without asking a language model to count characters.
// Repeated or absent quotes are never guessed; the protocol validator rejects
// an invalid range in those cases.
function bindSpan(span, target) {
  if (!span || typeof span !== 'object' || Array.isArray(span) || Object.keys(span).length !== 3
    || !['start', 'end', 'quote'].every((key) => Object.hasOwn(span, key))
    || typeof span.quote !== 'string' || !span.quote.trim() || typeof target !== 'string') return span
  if (Number.isInteger(span.start) && Number.isInteger(span.end) && span.start >= 0 && span.end > span.start && span.end <= target.length
    && target.slice(span.start, span.end) === span.quote) return span
  const start = target.indexOf(span.quote)
  if (start < 0 || target.indexOf(span.quote, start + 1) >= 0) return span
  return { ...span, start, end: start + span.quote.length }
}

export function bindExerciseAuditCitations(value, candidates) {
  const result = structuredClone(value)
  if (!result || !Array.isArray(result.audits)) return result
  const byId = new Map(candidates.map((candidate) => [candidate.questionId, candidate]))
  for (const audit of result.audits) {
    const candidate = byId.get(audit?.questionId)
    if (!candidate || audit.candidateHash !== candidate.candidateHash) continue
    if (Array.isArray(audit.perspective?.cueSpans)) audit.perspective.cueSpans = audit.perspective.cueSpans.map((span) => bindSpan(span, candidate.question.prompt))
    if (Array.isArray(audit.demand?.operations)) {
      for (const operation of audit.demand.operations) {
        if (!operation || typeof operation !== 'object') continue
        operation.promptSpan = bindSpan(operation.promptSpan, candidate.question.prompt)
        operation.answerSpan = bindSpan(operation.answerSpan, candidate.question.answer)
      }
    }
  }
  return result
}
