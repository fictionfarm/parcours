import { ClaudeError } from './claude.mjs'
import { GenerationProviderError } from './generationProvider.mjs'

/** Errors from the AI services carry their own HTTP status (401 key, 429 rate, 503 no key, 504 timeout…). */
export const SERVICE_ERROR_TYPES = [ClaudeError, GenerationProviderError]

/**
 * The status for an error that reached the server's last catch. An error of one of `types` (plus the AI service
 * errors) answers with its own statusCode; anything else is guessed from the Chinese message, as before.
 */
export function errorStatus(error, types = []) {
  const message = error instanceof Error ? error.message : ''
  if ([...types, ...SERVICE_ERROR_TYPES].some((type) => error instanceof type)) {
    const status = error.statusCode
    return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500
  }
  return message.includes('尚未配置') || message.includes('尚未安装') || message.includes('正在下载')
    ? 409
    : message.includes('没有找到')
      ? 404
      : message.includes('没有可用') || message.includes('无效') || message.includes('未知') || message.includes('超过')
        ? 422
        : 500
}
