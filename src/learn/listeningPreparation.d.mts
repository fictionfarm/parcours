export const LISTENING_PREPARATION_SECONDS: Record<string, number>
export interface ListeningPreparationSample { reasoningEffort: string; materialWords?: number; seconds: number }
export function listeningPreparationSeconds(effort?: string, samples?: ListeningPreparationSample[]): number
