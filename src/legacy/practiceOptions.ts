/** Stable presentation order; source questions and their audit bindings stay intact. */
export function displayExerciseOptions(options: readonly string[], setId: string, questionId: string): string[] {
  let seed = 2166136261
  for (const char of `${setId}\0${questionId}`) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0
  const result = [...options]
  for (let index = result.length - 1; index > 0; index--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const target = Math.floor((seed / 4294967296) * (index + 1))
    ;[result[index], result[target]] = [result[target], result[index]]
  }
  return result
}
