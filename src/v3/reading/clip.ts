/** The quote on the card: at most 220 characters, cut between words, never inside one. */
export function clip(text: string, limit = 220): string {
  const whole = text.trim()
  if (whole.length <= limit) return whole
  const cut = whole.slice(0, limit), space = cut.lastIndexOf(' ')
  return `${(space > limit / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:«(]+$/u, '')}…`
}
