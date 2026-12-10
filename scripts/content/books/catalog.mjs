export const BOOKS = {
  'gp-intermediaire': {
    title: 'Grammaire progressive · intermédiaire', edition: '600 exercices',
    questions: 'Grammaire progressive du français · intermédiaire（600 exercices）.pdf',
    answers: 'Grammaire progressive du français · intermédiaire 答案.pdf',
    sample: { pages: '5-24', exercisePages: '6,8,10,12,14,16,18,20,22,24', answerPages: '5-9' },
  },
  'vp-a2b1': {
    title: 'Vocabulaire progressif · A2-B1', edition: '3e éd.',
    questions: 'Vocabulaire progressif du français · A2-B1（3e éd.）.pdf',
    answers: 'Vocabulaire progressif du français · A2-B1（3e éd.）答案.pdf',
    sample: { pages: '6-28', exercisePages: '9,11,13,15,17,19,21,23,25,27', answerPages: '3-7' },
  },
  'vp-b2c1': {
    title: 'Vocabulaire progressif · B2-C1', edition: '2018',
    questions: 'Vocabulaire progressif du français · B2-C1（2018）.pdf',
    answers: 'Vocabulaire progressif du français · B2-C1（2018）答案.pdf',
  },
  // DELF remains outside the phase-3b pipeline.
  'abc-delf-b2': { title: 'ABC DELF B2', edition: '2005' },
  'entrainez-delf-b2': { title: 'Le Nouvel Entraînez-vous DELF B2', edition: '2005' },
}

export function selectPages(value, count) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('PDF 页数无效')
  if (!value) return Array.from({ length: count }, (_, i) => i + 1)
  const selected = new Set()
  for (const part of value.split(',')) {
    const match = /^(\d+)(?:-(\d+))?$/u.exec(part)
    const start = Number(match?.[1]), end = Number(match?.[2] ?? match?.[1])
    if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end) || end < start || end > count) throw new Error(`PDF 页序范围无效：${part}`)
    for (let n = start; n <= end; n++) selected.add(n)
  }
  return [...selected].sort((a, b) => a - b)
}
