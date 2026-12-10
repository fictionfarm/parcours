/** Shared by learner grading and audit coverage; accents remain meaningful. */
export function normalizeFrenchAnswer(value) {
  return value.normalize('NFC').toLocaleLowerCase('fr').replaceAll('’', "'")
    .replace(/[.,!?;:«»"]/g, ' ').replace(/\s+/g, ' ').trim()
}
export function isExactFrenchAnswer(actual, expected) {
  const normalizedActual = normalizeFrenchAnswer(actual)
  return Boolean(normalizedActual) && normalizedActual === normalizeFrenchAnswer(expected)
}
