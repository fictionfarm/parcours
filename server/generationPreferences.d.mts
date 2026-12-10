export type GenerationService = 'codex' | 'deepseek' | 'claude' | 'openai' | 'gemini'
export const GENERATION_SERVICES: readonly GenerationService[]
export const DEFAULT_GENERATION_SERVICE: 'codex'
export const GENERATION_SERVICE_NAMES: Record<GenerationService, string>
export function isGenerationService(value: unknown): value is GenerationService
export function generationServiceOf(settings?: { generationService?: unknown }): GenerationService
export function chosenEffort(settings?: { reasoningEffort?: string }): 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra' | undefined
