// Keep the stored definition intact. Only the pre-answer card hides a target
// expression accidentally repeated in a learner's definition or source note.
export function recallCue(meaning: string, recallPrompt: string | undefined, term: string): string {
  const source = [meaning, recallPrompt].filter(Boolean).join('\n\n').normalize('NFC')
  const target = term.trim().normalize('NFC')
  if (!target) return source

  const escaped = target
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+')
    .replace(/['‘’]/g, "['‘’]")
  const exactExpression = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escaped}(?![\\p{L}\\p{M}\\p{N}])`, 'giu')
  return source.replace(exactExpression, '【待回忆的表达】')
}
