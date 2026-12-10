export const INTERVAL_DAYS = [1, 3, 7, 16, 35]

export function localDate(value) {
  const date = typeof value === 'string' ? new Date(value) : value
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function addDays(day, days) {
  const [year, month, date] = day.split('-').map(Number)
  return localDate(new Date(year, month - 1, date + days))
}

export function itemStates(attempts) {
  const states = new Map()
  for (const attempt of [...attempts].filter((entry) => entry.kind === 'first').sort((a, b) => a.at.localeCompare(b.at))) {
    const itemId = attempt.rotation?.forItemId ?? attempt.itemId
    const previous = states.get(itemId)
    const streak = attempt.correct ? (previous?.streak ?? 0) + 1 : 0
    const day = localDate(attempt.at)
    states.set(itemId, {
      itemId,
      attempts: (previous?.attempts ?? 0) + 1,
      streak,
      lastAt: attempt.at,
      lastCorrect: attempt.correct,
      dueOn: attempt.correct ? addDays(day, INTERVAL_DAYS[Math.min(streak, INTERVAL_DAYS.length) - 1]) : day,
    })
  }
  return states
}

/** Actual question history is distinct from the owner of a spaced interval. */
export function answeredItemStates(attempts) {
  return itemStates(attempts.map((attempt) => ({ ...attempt, rotation: undefined })))
}

