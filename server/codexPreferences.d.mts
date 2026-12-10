export type CodexReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'
export const CODEX_MODEL: 'gpt-6-astra'
export const CODEX_DEFAULT_EFFORT: 'low'
export const CODEX_REASONING_EFFORTS: readonly CodexReasoningEffort[]
export const CODEX_EFFORT_LABELS: Record<CodexReasoningEffort, string>
export function validateCodexEffort(value?: unknown): CodexReasoningEffort
