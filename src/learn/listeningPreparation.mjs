// Estimates only; they never alter the chosen effort or request timeout.
export const LISTENING_PREPARATION_SECONDS = { low: 60, medium: 120, high: 180, xhigh: 300, max: 420, ultra: 600 }
export function listeningPreparationSeconds(effort = 'low', samples = []) {
  const values = samples.filter((s) => s.reasoningEffort === effort && Number.isFinite(s.seconds) && s.seconds > 0).slice(-7).map((s) => s.seconds).sort((a, b) => a - b)
  if (!values.length) return LISTENING_PREPARATION_SECONDS[effort] ?? LISTENING_PREPARATION_SECONDS.low
  const middle = Math.floor(values.length / 2)
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
}
