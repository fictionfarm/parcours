export const CODEX_MODEL = 'gpt-6-astra'
export const CODEX_DEFAULT_EFFORT = 'low'
export const CODEX_REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
export const CODEX_EFFORT_LABELS = { low: '低 · Low', medium: '中 · Medium', high: '高 · High', xhigh: '更高 · XHigh', max: '最高 · Max', ultra: '极高 · Ultra' }
export function validateCodexEffort(value = CODEX_DEFAULT_EFFORT) {
  if (!CODEX_REASONING_EFFORTS.includes(value)) throw new Error('推理强度无效，请在设置中重新选择。')
  return value
}
