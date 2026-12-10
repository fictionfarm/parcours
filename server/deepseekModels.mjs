// Official compatibility mapping, verified 2026-09-11:
// https://api-docs.deepseek.com/updates/ (2026-09-10 release)
// The old Flash names route to V4.1 Flash; they must not fall back to Pro.
const compatibleNames = new Map([
  ['deepseek-v4-flash', 'deepseek-flash'],
  ['deepseek-v4-flash-vision-exp', 'deepseek-flash'],
])

/** Shared by the settings display and request routing; does not save preferences. */
export function resolveDeepSeekModel(models, requested) {
  if (requested) {
    if (models.includes(requested)) return requested
    const compatible = compatibleNames.get(requested)
    return compatible && models.includes(compatible) ? compatible : undefined
  }
  return ['deepseek-flash', 'deepseek-chat', 'deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-reasoner']
    .find((name) => models.includes(name)) ?? models[0]
}
