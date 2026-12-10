import { validateCodexEffort } from './codexPreferences.mjs'
// Who drafts questions and redoes explanations. The learner chooses in 设置 › AI 服务;
// Parcours never switches service on its own (a Codex failure does not fall back to DeepSeek).
export const GENERATION_SERVICES = ['codex', 'deepseek', 'claude', 'openai', 'gemini']
/** 用户 11-27 定：Codex 已退订，还没存过服务选择的档案（新档案）用 DeepSeek。存过的选择不动，Codex 仍可选。 */
export const DEFAULT_GENERATION_SERVICE = 'deepseek'
export const GENERATION_SERVICE_NAMES = { codex: 'Codex', deepseek: 'DeepSeek', claude: 'Claude', openai: 'OpenAI', gemini: 'Gemini' }

export const isGenerationService = (value) => GENERATION_SERVICES.includes(value)

/** The saved choice; settings that never saved one get DEFAULT_GENERATION_SERVICE (DeepSeek). An invalid value is
    returned as is, so that the drafting step rejects it instead of quietly using another service.
    The UI (Settings.tsx, onboarding) reads the default through this function, so there is one source. */
export function generationServiceOf(settings) {
  return settings?.generationService ?? DEFAULT_GENERATION_SERVICE
}

/** The reasoning effort to send for the saved choice. '' or nothing (设置里的「默认」) is not a level: it returns
    undefined, so each service uses its own default. Codex then runs at its documented default (`low`, applied in
    createCodexConnection); Claude is sent no `effort` at all (the API's own default). */
export function chosenEffort(settings) {
  const value = settings?.reasoningEffort
  return value ? validateCodexEffort(value) : undefined
}
