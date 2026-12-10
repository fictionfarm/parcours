import { useContext } from 'react'
import { GENERATION_SERVICE_NAMES, generationServiceOf, type GenerationService } from '../../../server/generationPreferences.mjs'
import { RecordsContext } from './recordsContext'

export type { GenerationService }
export { generationServiceOf }
export const generationServiceName = (service?: string) => GENERATION_SERVICE_NAMES[service as GenerationService] ?? 'AI'

/** The service chosen in 设置 › AI 服务 for drafting questions and redoing explanations (DeepSeek until the learner saves a choice: DEFAULT_GENERATION_SERVICE). */
export function useGenerationService(): GenerationService {
  return generationServiceOf(useContext(RecordsContext)?.records?.settings)
}
export const useGenerationServiceName = () => generationServiceName(useGenerationService())
