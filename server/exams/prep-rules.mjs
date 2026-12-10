// New prep-book answer kinds only; official paper scoring stays unchanged.
export function multiAnswer(value, options) {
  if (typeof value !== 'string') return null
  if (value === '') return ''
  const letters = value.split(',').map((v) => v.trim().toUpperCase())
  if (letters.some((v) => !/^[A-Z]$/u.test(v) || !options.includes(v)) || new Set(letters).size !== letters.length) return null
  return letters.sort().join(',')
}
export function prepAutomatic(item) {
  return !item.requiresJustification && ['choice', 'judgement', 'multi'].includes(item.type) && ['agree', 'reviewed'].includes(item.verification)
    && Boolean(item.answer) && (item.type === 'multi' ? multiAnswer(item.answer, item.options) === item.answer : item.options.includes(item.answer))
}
